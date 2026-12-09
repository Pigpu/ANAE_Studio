"""Subgraph definition validation and expansion for the Python Core.

This is a port of ``packages/soundgraph/src/subgraph.ts`` (the accepted M2-R
implementation). It also depends on two accepted modules that already exist in
this package: :mod:`anae_core.validation` (``validate_graph`` mirrors
``validateGraphWithOrder``) and :mod:`anae_core.input_capabilities`
(``input_accepts_absent_source``).

Public behaviour
----------------

* Subgraph calls are resolved by exact ``id@version``; definitions may nest and
  the nested catalog is flattened bottom-up before the host graph is expanded.
* External ports map onto explicit internal targets; one external input may fan
  out to several internal inputs, and a single internal input may only be bound
  by one external input.
* Public parameters and host envelopes map linearly onto internal parameters
  (``internal = offset + scale * public``). A target of kind ``envelope-start``
  only receives the first value, preserving the definition's designed decay.
* Expansion limits (``maxDepth``, ``maxNodesPerDefinition`` and
  ``maxExpandedNodes``) are checked independently of definition catalog order:
  every cached flattened definition records its height and is re-checked at each
  use site.
* Diagnostics are ``{"code", "message"}`` dicts and their order is part of the
  compared behaviour.

Naming conventions
------------------

* Python function names are the TypeScript names in ``snake_case``.
* ``SubgraphExpansion.sources`` keeps the TypeScript field names verbatim
  (``expandedNodeId``, ``definitionId``, ``definitionVersion``,
  ``instancePath``, ``localNodeId``, ``sample``) so a reviewer can diff the two
  implementations side by side. ``instancePath`` is a list of call ids.
* :data:`DEFAULT_SUBGRAPH_EXPANSION_LIMITS` keeps the TypeScript keys
  ``maxDepth`` / ``maxNodesPerDefinition`` / ``maxExpandedNodes``; the
  lowercase alias :data:`default_subgraph_expansion_limits` exists for callers
  that follow the Python module naming.
* The ``options`` dicts of :func:`expand_subgraphs`,
  :func:`expand_subgraphs_with_sources`, :func:`map_subgraph_parameters` accept
  the TypeScript option names verbatim (``requireInputsConnected``,
  ``requireSamplesBound``, ``limits``, ``sampleHandles``, ``defaults``) because
  options are JSON-shaped data, exactly like the definitions they describe.
  ``sampleHandles`` is a ``dict`` where the TypeScript code uses a ``Map``.
* Optional fields: a TypeScript ``undefined`` means the key is absent from the
  Python dict; an explicit ``null`` stays ``None`` with the key present.

Intentional deviations
----------------------

The TypeScript module trusts its declared types and throws ``TypeError`` when a
document that is not shaped like a subgraph definition is passed in. The Python
port follows the precedent recorded for :mod:`anae_core.validation`: malformed
values are answered with a contract failure (or treated as an empty list/dict)
instead of raising. Valid definitions and graphs behave identically; the
differential driver covers exactly those, including every error path that the
accepted implementation reports through ``Result``.

Two interpreter-level accommodations keep the accepted behaviour reproducible
from Python:

* the nested-catalog walk is recursive exactly like the TypeScript function, so
  the interpreter recursion limit is raised for the duration of the walk
  (proportional to the catalog size) and restored afterwards, because
  JavaScript has no such fixed limit;
* the definition-internal cycle check is written iteratively instead of with the
  TypeScript recursive closure, so a large definition graph cannot exhaust the
  Python call stack where the TypeScript implementation would not.

The differential driver includes a 1200-level nested chain in both catalog
orders, which exercises both accommodations.
"""

from __future__ import annotations

import re
import sys
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from .errors import (
    INVALID_GRAPH,
    INVALID_SCHEMA,
    UNKNOWN_MODULE,
    UNSUPPORTED_CAPABILITY,
    failure,
    is_finite_number,
    is_record,
    ok,
)
from .input_capabilities import input_accepts_absent_source
from .jsjson import number_text
from .validation import channel_incompatibility, effective_input_ports, validate_graph

SUBGRAPH_PREFIX = "anae.subgraph."
PARAMETER_TARGET_KINDS = ("parameter", "envelope-start")
PORT_KINDS = ("audio", "control", "event")
CHANNEL_POLICIES = ("mono", "stereo", "input")

SUBGRAPH_SCHEMA_VERSIONS = ("0.1.0", "0.2.0", "0.3.0")

DEFAULT_SUBGRAPH_EXPANSION_LIMITS: Dict[str, int] = {
    "maxDepth": 8,
    "maxNodesPerDefinition": 400,
    "maxExpandedNodes": 2000,
}

# Alias for callers that use the Python module naming.
default_subgraph_expansion_limits = DEFAULT_SUBGRAPH_EXPANSION_LIMITS

_SAMPLE_ASSET_ID_PATTERN = re.compile(r"(?:[0-9a-f]{64}|local-[0-9a-f]{16,64})")
_ID_SAFE_PATTERN = re.compile(r"[A-Za-z0-9._-]")
_ID_LEADING_UNSAFE_PATTERN = re.compile(r"^[^A-Za-z0-9]+")

_MASK32 = 0xFFFFFFFF
_MISSING = object()


# ---------------------------------------------------------------------------
# JavaScript-compatibility helpers
# ---------------------------------------------------------------------------


def _as_list(value: Any) -> List[Any]:
    if isinstance(value, (list, tuple)):
        return list(value)
    return []


def _as_dict(value: Any) -> Dict[str, Any]:
    if isinstance(value, dict):
        return value
    return {}


def _prop(mapping: Any, key: str) -> Any:
    """Read one field; a missing field is ``undefined``, an explicit null is null."""

    if isinstance(mapping, dict) and key in mapping:
        return mapping[key]
    return _MISSING


def _js_truthy(value: Any) -> bool:
    """JavaScript truthiness: only null/undefined, false, 0, NaN and "" are falsy."""

    if value is None or value is _MISSING or value is False:
        return False
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if value != value:  # NaN
            return False
        return value != 0
    if isinstance(value, str):
        return value != ""
    return True


def _js_string(value: Any) -> str:
    """``String(value)`` for the values that reach the diagnostic messages."""

    if value is _MISSING:
        return "undefined"
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, str):
        return value
    if isinstance(value, (int, float)):
        return number_text(value)
    if isinstance(value, (list, tuple)):
        return ",".join("" if item is None or isinstance(item, dict) else _js_string(item) for item in value)
    if isinstance(value, dict):
        return "[object Object]"
    return str(value)


def _utf16_code_units(text: str) -> List[int]:
    """JavaScript iterates strings by UTF-16 code unit, not by code point."""

    raw = text.encode("utf-16-le", "surrogatepass")
    units: List[int] = []
    for index in range(0, len(raw), 2):
        units.append(raw[index] | (raw[index + 1] << 8))
    return units


def _sanitize_id_part(value: Any, maximum: int) -> str:
    text = _js_string(value)
    characters = [
        chr(unit) if _ID_SAFE_PATTERN.fullmatch(chr(unit)) is not None else "_"
        for unit in _utf16_code_units(text)
    ]
    safe = _ID_LEADING_UNSAFE_PATTERN.sub("", "".join(characters))
    if safe == "":
        safe = "x"
    return safe[:maximum]


def _stable_hash(text: str) -> str:
    first = 2166136261
    second = 2166136261 ^ 0x9E3779B9
    for code in _utf16_code_units(text):
        first ^= code
        first = (first * 16777619) & _MASK32
        second ^= code
        second = (second * 2246822519) & _MASK32
    return f"{first:08x}{second:08x}"


def _definition_key(definition_id: Any, version: Any) -> str:
    return f"{_js_string(definition_id)}@{_js_string(version)}"


def _find(items: Any, predicate: Callable[[Any], bool]) -> Optional[Any]:
    for item in _as_list(items):
        if predicate(item):
            return item
    return None


def _find_port(ports: Any, port_id: Any) -> Optional[dict]:
    return _find(ports, lambda port: is_record(port) and port.get("id") == port_id)


def _find_parameter(parameters: Any, parameter_id: Any) -> Optional[dict]:
    return _find(parameters, lambda parameter: is_record(parameter) and parameter.get("id") == parameter_id)


def _find_index(items: Sequence[Any], node_id: Any) -> int:
    for index, item in enumerate(items):
        if is_record(item) and item.get("id") == node_id:
            return index
    return -1


def _module_definition(definitions: Any, node: Any) -> Optional[dict]:
    if not is_record(node):
        return None
    return _find(
        definitions,
        lambda definition: is_record(definition)
        and definition.get("id") == node.get("moduleId")
        and definition.get("version") == node.get("moduleVersion"),
    )


def _is_channel_policy(value: Any) -> bool:
    return isinstance(value, str) and value in CHANNEL_POLICIES


def _copy_point(point: Any) -> dict:
    result: Dict[str, Any] = {}
    if isinstance(point, dict):
        if "timeSeconds" in point:
            result["timeSeconds"] = point["timeSeconds"]
        if "value" in point:
            result["value"] = point["value"]
    return result


def _in_range(value: Any, minimum: Any, maximum: Any) -> bool:
    if not is_finite_number(value):
        return False
    if is_finite_number(minimum) and value < minimum:
        return False
    if is_finite_number(maximum) and value > maximum:
        return False
    return True


def _limit_value(limits: Any, key: str) -> Any:
    if is_record(limits):
        value = limits.get(key)
        if value is not None:
            return value
    return DEFAULT_SUBGRAPH_EXPANSION_LIMITS[key]


# ---------------------------------------------------------------------------
# Public id and descriptor helpers
# ---------------------------------------------------------------------------


def is_subgraph_module_id(value: Any) -> bool:
    """Whether a module id belongs to the versioned subgraph namespace."""

    return isinstance(value, str) and value.startswith(SUBGRAPH_PREFIX)


def subgraph_input_is_required(port: Any) -> bool:
    """Default requiredness: audio inputs must be driven, control/event inputs need not."""

    if not is_record(port):
        return False
    required = port.get("required", _MISSING)
    if required is not _MISSING:
        return required  # type: ignore[return-value]
    return port.get("kind") == "audio"


def subgraph_node_id(instance_id: Any, local_node_id: Any) -> str:
    """Stable expanded node id for one local node of one call instance."""

    text = f"{_js_string(instance_id)}\u0000{_js_string(local_node_id)}"
    return (
        f"sg-{_sanitize_id_part(instance_id, 40)}-{_sanitize_id_part(local_node_id, 40)}"
        f"-{_stable_hash(text)}"
    )


def subgraph_connection_id(instance_id: Any, local_connection_id: Any) -> str:
    """Stable expanded connection id for one internal connection of one instance."""

    text = f"{_js_string(instance_id)}\u0000{_js_string(local_connection_id)}"
    return (
        f"sgc-{_sanitize_id_part(instance_id, 36)}-{_sanitize_id_part(local_connection_id, 36)}"
        f"-{_stable_hash(text)}"
    )


def subgraph_input_connection_id(instance_id: Any, connection_id: Any, index: Any) -> str:
    """Stable id for one fanned-out copy of a host connection into a call input."""

    text = f"{_js_string(instance_id)}\u0000{_js_string(connection_id)}\u0000{_js_string(index)}"
    return (
        f"sgi-{_sanitize_id_part(instance_id, 30)}-{_sanitize_id_part(connection_id, 30)}"
        f"-{_stable_hash(text)}"
    )


def subgraph_timeline_event_id(instance_id: Any, event_id: Any, index: Any) -> str:
    """Stable id for one fanned-out host timeline event mapped into a call."""

    text = f"{_js_string(instance_id)}\u0000{_js_string(event_id)}\u0000{_js_string(index)}"
    return (
        f"sge-{_sanitize_id_part(instance_id, 30)}-{_sanitize_id_part(event_id, 30)}"
        f"-{_stable_hash(text)}"
    )


def normalize_subgraph_definition(definition: Any) -> dict:
    """Adapt a legacy (0.1.0) or sample-bearing (0.3.0) definition to the port model.

    The result is always shaped like a 0.2.0 definition; a 0.3.0 definition keeps
    its optional ``samples`` array. The caller decides whether that array is
    legal for the version it read.
    """

    if not is_record(definition):
        return {}
    schema_version = definition.get("schemaVersion")
    if schema_version == "0.2.0" or schema_version == "0.3.0":
        if schema_version == "0.2.0":
            return definition
        result: Dict[str, Any] = {"schemaVersion": "0.2.0"}
        for key in ("id", "version", "description", "inputs", "outputs", "parameters",
                    "nodes", "connections"):
            if key in definition:
                result[key] = definition[key]
        if "samples" in definition:
            result["samples"] = definition["samples"]
        return result

    source = definition.get("output")
    result = {
        "schemaVersion": "0.2.0",
        "inputs": [
            {
                **({"id": port["id"]} if "id" in port else {}),
                **({"kind": port["kind"]} if "kind" in port else {}),
                **({"channels": port["channels"]} if "channels" in port else {}),
                "targets": [],
            }
            for port in _as_list(definition.get("inputs"))
            if is_record(port)
        ],
        "outputs": [
            {
                **({"id": port["id"]} if "id" in port else {}),
                **({"kind": port["kind"]} if "kind" in port else {}),
                **({"channels": port["channels"]} if "channels" in port else {}),
                "source": source,
            }
            for port in _as_list(definition.get("outputs"))
            if is_record(port)
        ],
    }
    for key in ("id", "version", "description", "parameters", "nodes", "connections"):
        if key in definition:
            result[key] = definition[key]
    return result


def subgraph_sample_bindings(definition: Any) -> List[dict]:
    """Declared internal sample slots; empty for 0.1.0/0.2.0 definitions."""

    if not is_record(definition):
        return []
    samples = definition.get("samples")
    if samples is None:
        return []
    return samples if isinstance(samples, list) else []


def subgraph_sample_handle_key(definition_id: Any, definition_version: Any, local_node_id: Any) -> str:
    """Key of one definition-local sample slot (``id@version\\0localNodeId``)."""

    return (
        f"{_js_string(definition_id)}@{_js_string(definition_version)}"
        f"\u0000{_js_string(local_node_id)}"
    )


def is_subgraph_sample_asset_id(value: Any) -> bool:
    """Whether a value is a content identity accepted in a sample slot."""

    return isinstance(value, str) and _SAMPLE_ASSET_ID_PATTERN.fullmatch(value) is not None


def subgraph_call_definition(definition: Any) -> dict:
    """The call-site module description for one definition."""

    normalized = normalize_subgraph_definition(definition)

    def to_port(port: dict) -> dict:
        result: Dict[str, Any] = {}
        if "id" in port:
            result["id"] = port["id"]
        if "kind" in port:
            result["kind"] = port["kind"]
        if "channels" in port:
            result["channels"] = port["channels"]
        return result

    parameters: List[dict] = []
    for parameter in _as_list(normalized.get("parameters")):
        if not is_record(parameter):
            continue
        mapped: Dict[str, Any] = {}
        for key in ("id", "description", "unit", "minimum", "maximum", "default", "automatable"):
            if key in parameter:
                mapped[key] = parameter[key]
        parameters.append(mapped)

    result = {
        "inputs": [to_port(port) for port in _as_list(normalized.get("inputs")) if is_record(port)],
        "outputs": [to_port(port) for port in _as_list(normalized.get("outputs")) if is_record(port)],
        "parameters": parameters,
    }
    for key in ("id", "version", "description"):
        if key in normalized:
            result[key] = normalized[key]
    return result


def subgraph_call_definitions(catalog: Sequence[Any]) -> List[dict]:
    """Synthesize one call-site module definition per catalog entry, in order."""

    return [subgraph_call_definition(definition) for definition in _as_list(catalog)]


# ---------------------------------------------------------------------------
# Structural validation
# ---------------------------------------------------------------------------


def _has_cycle(node_ids: Sequence[Any], connections: Sequence[Any]) -> bool:
    """Depth-first cycle check over the definition-internal graph (iterative)."""

    outgoing: Dict[Any, List[Any]] = {node_id: [] for node_id in node_ids}
    for connection in connections:
        if not is_record(connection):
            continue
        source = connection.get("from")
        target = connection.get("to")
        if is_record(source) and is_record(target):
            neighbors = outgoing.get(source.get("nodeId"))
            if neighbors is not None:
                neighbors.append(target.get("nodeId"))
    state: Dict[Any, str] = {}
    for start in node_ids:
        if state.get(start) is not None:
            continue
        state[start] = "visiting"
        stack: List[Tuple[Any, int]] = [(start, 0)]
        while len(stack) > 0:
            node_id, index = stack[-1]
            neighbors = outgoing.get(node_id) or []
            if index >= len(neighbors):
                state[node_id] = "done"
                stack.pop()
                continue
            stack[-1] = (node_id, index + 1)
            next_node = neighbors[index]
            current = state.get(next_node)
            if current == "visiting":
                return True
            if current == "done":
                continue
            state[next_node] = "visiting"
            stack.append((next_node, 0))
    return False


def _clone_node(node: dict, node_id: Any, layer_id: Any = _MISSING) -> dict:
    """Copy one node for expansion; envelope points keep only their two fields."""

    result = dict(node)
    result["id"] = node_id
    if layer_id is not _MISSING:
        result["layerId"] = layer_id
    parameters = node.get("parameters")
    if isinstance(parameters, dict):
        result["parameters"] = dict(parameters)
    elif parameters is None:
        result["parameters"] = {}
    envelopes = node.get("envelopes")
    if isinstance(envelopes, dict):
        result["envelopes"] = {
            key: [_copy_point(point) for point in _as_list(points)]
            for key, points in envelopes.items()
        }
    return result


def _check_definition(
    definition: Any,
    definitions: Optional[Sequence[Any]] = None,
    nested_catalog: Optional[Sequence[Any]] = None,
) -> dict:
    """Validate one definition; ``Result[NormalizedSubgraphDefinition]``."""

    if not is_record(definition):
        return failure(INVALID_SCHEMA, "A subgraph definition needs an id and a version.")
    schema_version = definition.get("schemaVersion", _MISSING)
    if schema_version not in SUBGRAPH_SCHEMA_VERSIONS:
        return failure(
            INVALID_SCHEMA,
            f"Subgraph definition schemaVersion {_js_string(schema_version)} is not supported.",
        )
    definition_id = definition.get("id")
    version = definition.get("version")
    if (not isinstance(definition_id, str) or definition_id == ""
            or not isinstance(version, str) or version == ""):
        return failure(INVALID_SCHEMA, "A subgraph definition needs an id and a version.")
    key = _definition_key(definition_id, version)

    if definition.get("schemaVersion") == "0.1.0":
        if len(_as_list(definition.get("inputs"))) != 0:
            return failure(
                UNSUPPORTED_CAPABILITY, f"Subgraph {key} must be a zero-input source."
            )
        outputs = _as_list(definition.get("outputs"))
        if len(outputs) != 1 or not is_record(outputs[0]) or outputs[0].get("kind") != "audio":
            return failure(INVALID_GRAPH, f"Subgraph {key} needs exactly one audio output.")

    normalized = normalize_subgraph_definition(definition)
    if not isinstance(normalized.get("description"), str):
        return failure(INVALID_SCHEMA, f"Subgraph {key} needs a string description.")

    node_by_id: Dict[Any, dict] = {}
    for node in _as_list(normalized.get("nodes")):
        if not is_record(node):
            continue
        node_id = node.get("id")
        if node_id in node_by_id:
            return failure(INVALID_GRAPH, f"Subgraph {key} has duplicate node {node_id}.")
        node_by_id[node_id] = node
        if is_subgraph_module_id(node.get("moduleId")):
            if nested_catalog is None:
                return failure(
                    UNSUPPORTED_CAPABILITY,
                    f"Subgraph {key} node {node_id} is a nested subgraph call; "
                    "pass the definition catalog to validate nested calls.",
                )
            nested_module_id = node.get("moduleId")
            nested_module_version = _prop(node, "moduleVersion")
            nested = _find(
                nested_catalog,
                lambda candidate: is_record(candidate)
                and candidate.get("id") == nested_module_id
                and _prop(candidate, "version") == nested_module_version,
            )
            if nested is None:
                same_id = _find(
                    nested_catalog,
                    lambda candidate: is_record(candidate)
                    and candidate.get("id") == nested_module_id,
                ) is not None
                return failure(
                    UNKNOWN_MODULE,
                    (f"Subgraph {key} node {node_id} needs "
                     f"{nested_module_id}@{_js_string(nested_module_version)}, but that exact "
                     "version is not available.")
                    if same_id
                    else (f"Subgraph {key} node {node_id} references unknown subgraph "
                          f"{nested_module_id}@{_js_string(nested_module_version)}."),
                )

    if nested_catalog is None or definitions is None:
        with_calls = definitions
    else:
        with_calls = list(definitions) + subgraph_call_definitions(nested_catalog)

    def _make_port_catalog(
        definitions_to_use: Sequence[Any],
    ) -> Tuple[Callable[[Any, Any], Optional[dict]], Callable[[Any, Any], Optional[dict]]]:
        modules_by_node = {
            node_id: _module_definition(definitions_to_use, node)
            for node_id, node in node_by_id.items()
        }

        def input_port(node_id: Any, port_id: Any) -> Optional[dict]:
            module = modules_by_node.get(node_id)
            return _find_port(module.get("inputs") if module else None, port_id)

        def output_port(node_id: Any, port_id: Any) -> Optional[dict]:
            module = modules_by_node.get(node_id)
            return _find_port(module.get("outputs") if module else None, port_id)

        return input_port, output_port

    catalog_input: Optional[Callable[[Any, Any], Optional[dict]]] = None
    catalog_output: Optional[Callable[[Any, Any], Optional[dict]]] = None
    if with_calls is not None:
        catalog_input, catalog_output = _make_port_catalog(with_calls)

    # M2-R-13: internal sample slots. The rules keep a definition self-describing:
    # every sample-player node needs exactly one slot entry, every entry points at
    # a sample-player node, and an asset id is the content identity (or absent for
    # an intentionally unbound slot that execution preparation must reject).
    declared_samples = subgraph_sample_bindings(normalized)
    if definition.get("schemaVersion") != "0.3.0":
        for node in _as_list(normalized.get("nodes")):
            if is_record(node) and node.get("moduleId") == "anae.sample-player":
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph {key} local node {node.get('id')} is an anae.sample-player; "
                    f"schemaVersion {definition.get('schemaVersion')} cannot carry internal sample "
                    "bindings. Upgrade the definition to schemaVersion 0.3.0 and declare its samples.",
                )
        if "samples" in definition:
            return failure(
                INVALID_SCHEMA,
                f"Subgraph {key} declares samples but schemaVersion is "
                f"{definition.get('schemaVersion')}; internal samples require schemaVersion 0.3.0.",
            )
    else:
        sample_node_ids: set = set()
        for index, sample in enumerate(declared_samples):
            if not is_record(sample):
                continue
            local_node_id = sample.get("localNodeId")
            if not isinstance(local_node_id, str) or local_node_id == "":
                return failure(
                    INVALID_SCHEMA,
                    f"Subgraph {key} samples[{index}].localNodeId is missing.",
                )
            if "assetId" in sample and not is_subgraph_sample_asset_id(sample.get("assetId")):
                return failure(
                    INVALID_SCHEMA,
                    f"Subgraph {key} samples[{index}].assetId is not a content identity "
                    "(expected a 64-character lowercase SHA-256 or the local- fingerprint).",
                )
            if "name" in sample and not isinstance(sample.get("name"), str):
                return failure(INVALID_SCHEMA, f"Subgraph {key} samples[{index}].name is invalid.")
            if local_node_id in sample_node_ids:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph {key} declares samples for node {local_node_id} twice.",
                )
            sample_node_ids.add(local_node_id)
            node = node_by_id.get(local_node_id)
            if node is None:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph {key} sample entry references missing local node {local_node_id}.",
                )
            if node.get("moduleId") != "anae.sample-player":
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph {key} sample entry points at local node {local_node_id} "
                    f"({node.get('moduleId')}), which is not an anae.sample-player.",
                )
        for node in _as_list(normalized.get("nodes")):
            if (is_record(node) and node.get("moduleId") == "anae.sample-player"
                    and node.get("id") not in sample_node_ids):
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph {key} local sample-player node {node.get('id')} has no samples "
                    "entry; declare the slot even when it is intentionally unbound.",
                )

    # M2-R-07a: an internal input takes one source. Two external inputs must not
    # bind the same internal input; one external input may target several.
    port_ids: set = set()
    input_target_owners: Dict[str, Any] = {}
    normalized_connections = _as_list(normalized.get("connections"))
    for port in _as_list(normalized.get("inputs")):
        if not is_record(port):
            continue
        port_id = port.get("id")
        if not isinstance(port_id, str) or port_id == "":
            return failure(INVALID_SCHEMA, f"Subgraph {key} has an input port without an id.")
        if port.get("kind") not in PORT_KINDS:
            return failure(
                INVALID_SCHEMA, f"Subgraph {key} input {port_id} has an invalid kind."
            )
        if "channels" in port and (
            port.get("kind") != "audio" or not _is_channel_policy(port.get("channels"))
        ):
            return failure(
                INVALID_GRAPH,
                f"Subgraph {key} input {port_id} declares a channel policy that is not "
                "valid for its kind.",
            )
        if port_id in port_ids:
            return failure(INVALID_GRAPH, f"Subgraph {key} has duplicate port {port_id}.")
        port_ids.add(port_id)
        targets = _as_list(port.get("targets"))
        if len(targets) == 0:
            return failure(
                INVALID_GRAPH, f"Subgraph {key} input {port_id} has no internal target."
            )
        seen_targets: set = set()
        optional_audio = port.get("kind") == "audio" and port.get("required") is False
        for target in targets:
            if not is_record(target):
                continue
            target_key = f"{_js_string(target.get('nodeId'))}\u0000{_js_string(target.get('portId'))}"
            if target_key in seen_targets:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph {key} input {port_id} maps target "
                    f"{target.get('nodeId')}.{target.get('portId')} twice.",
                )
            seen_targets.add(target_key)
            previous_owner = input_target_owners.get(target_key)
            if previous_owner is not None:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph {key} input ports {previous_owner} and {port_id} both target "
                    f"{target.get('nodeId')}.{target.get('portId')}, which accepts a single source.",
                )
            input_target_owners[target_key] = port_id
            if target.get("nodeId") not in node_by_id:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph {key} input {port_id} targets missing node {target.get('nodeId')}.",
                )
            if any(
                is_record(connection)
                and is_record(connection.get("to"))
                and connection["to"].get("nodeId") == target.get("nodeId")
                and connection["to"].get("portId") == target.get("portId")
                for connection in normalized_connections
            ):
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph {key} input {port_id} targets {target.get('nodeId')}."
                    f"{target.get('portId')}, which already has an internal connection.",
                )
            internal = catalog_input(target.get("nodeId"), target.get("portId")) if catalog_input else None
            if catalog_input is not None and internal is None:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph {key} input {port_id} targets {target.get('nodeId')}."
                    f"{target.get('portId')}, which is not an input port.",
                )
            if internal is not None and internal.get("kind") != port.get("kind"):
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph {key} input {port_id} is {port.get('kind')} but target "
                    f"{target.get('nodeId')}.{target.get('portId')} is {internal.get('kind')}.",
                )
            if internal is not None:
                external_port: Dict[str, Any] = {"id": port_id, "kind": port.get("kind")}
                if "channels" in port:
                    external_port["channels"] = port["channels"]
                channel_error = channel_incompatibility(external_port, internal)
                if channel_error is not None:
                    return failure(
                        INVALID_GRAPH,
                        f"Subgraph {key} input {port_id} is channel-incompatible with target "
                        f"{target.get('nodeId')}.{target.get('portId')}: {channel_error}.",
                    )
            if optional_audio and internal is not None and definitions is not None:
                internal_node = node_by_id.get(target.get("nodeId"))
                internal_module = _module_definition(definitions, internal_node)
                if (internal_module is not None
                        and not input_accepts_absent_source(
                            internal_module.get("id"), internal_module.get("version"),
                            target.get("portId"),
                        )):
                    return failure(
                        INVALID_GRAPH,
                        f"Subgraph {key} input {port_id} is optional but target "
                        f"{target.get('nodeId')}.{target.get('portId')} requires a source; "
                        "make the input required or target an input that accepts an empty slot.",
                    )

    for port in _as_list(normalized.get("outputs")):
        if not is_record(port):
            continue
        port_id = port.get("id")
        if not isinstance(port_id, str) or port_id == "":
            return failure(INVALID_SCHEMA, f"Subgraph {key} has an output port without an id.")
        if port.get("kind") not in PORT_KINDS:
            return failure(
                INVALID_SCHEMA, f"Subgraph {key} output {port_id} has an invalid kind."
            )
        if "channels" in port and (
            port.get("kind") != "audio" or not _is_channel_policy(port.get("channels"))
        ):
            return failure(
                INVALID_GRAPH,
                f"Subgraph {key} output {port_id} declares a channel policy that is not "
                "valid for its kind.",
            )
        if port_id in port_ids:
            return failure(INVALID_GRAPH, f"Subgraph {key} has duplicate port {port_id}.")
        port_ids.add(port_id)
        source = port.get("source")
        source_node_id = source.get("nodeId") if is_record(source) else None
        source_port_id = source.get("portId") if is_record(source) else None
        if source_node_id not in node_by_id:
            return failure(
                INVALID_GRAPH, f"Subgraph output node {source_node_id} is missing."
            )
        internal = catalog_output(source_node_id, source_port_id) if catalog_output else None
        if catalog_output is not None and internal is None:
            return failure(
                INVALID_GRAPH,
                f"Subgraph {key} output {port_id} sources {source_node_id}.{source_port_id}, "
                "which is not an output port.",
            )
        if internal is not None and internal.get("kind") != port.get("kind"):
            return failure(
                INVALID_GRAPH,
                f"Subgraph {key} output {port_id} is {port.get('kind')} but source "
                f"{source_node_id}.{source_port_id} is {internal.get('kind')}.",
            )
        if internal is not None:
            external_port = {"id": port_id, "kind": port.get("kind")}
            if "channels" in port:
                external_port["channels"] = port["channels"]
            channel_error = channel_incompatibility(internal, external_port)
            if channel_error is not None:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph {key} output {port_id} is channel-incompatible with source "
                    f"{source_node_id}.{source_port_id}: {channel_error}.",
                )

    connection_ids: set = set()
    occupied_inputs: set = set()
    for connection in normalized_connections:
        if not is_record(connection):
            continue
        connection_id = connection.get("id")
        if connection_id in connection_ids:
            return failure(
                INVALID_GRAPH,
                f"Subgraph {key} has duplicate connection {connection_id}.",
            )
        connection_ids.add(connection_id)
        source = connection.get("from")
        target = connection.get("to")
        source_node_id = source.get("nodeId") if is_record(source) else None
        target_node_id = target.get("nodeId") if is_record(target) else None
        if source_node_id not in node_by_id or target_node_id not in node_by_id:
            return failure(
                INVALID_GRAPH,
                f"Subgraph connection {connection_id} references a missing local node.",
            )
        if catalog_output is not None and catalog_input is not None:
            from_port = catalog_output(source_node_id, source.get("portId") if is_record(source) else None)
            to_port = catalog_input(target_node_id, target.get("portId") if is_record(target) else None)
            if (from_port is None or to_port is None
                    or from_port.get("kind") != to_port.get("kind")):
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph {key} connection {connection_id} is not a same-kind port pair.",
                )
            channel_error = channel_incompatibility(from_port, to_port)
            if channel_error is not None:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph {key} connection {connection_id} is channel-incompatible: "
                    f"{channel_error}.",
                )
        input_key = f"{_js_string(target_node_id)}\u0000{_js_string(target.get('portId'))}"
        if input_key in occupied_inputs:
            return failure(
                INVALID_GRAPH,
                f"Input {target_node_id}.{target.get('portId')} already has a source.",
            )
        occupied_inputs.add(input_key)
    if _has_cycle([node.get("id") for node in _as_list(normalized.get("nodes")) if is_record(node)],
                  normalized_connections):
        return failure(INVALID_GRAPH, f"Subgraph {key} contains a cycle.")

    parameter_ids: set = set()
    public_targets: set = set()
    for parameter in _as_list(normalized.get("parameters")):
        if not is_record(parameter):
            continue
        parameter_id = parameter.get("id")
        if parameter_id in parameter_ids:
            return failure(
                INVALID_GRAPH, f"Subgraph parameter {parameter_id} is duplicated."
            )
        parameter_ids.add(parameter_id)
        targets = _as_list(parameter.get("targets"))
        if len(targets) == 0:
            return failure(
                INVALID_GRAPH, f"Subgraph parameter {parameter_id} has no target."
            )
        seen_targets = set()
        for target in targets:
            if not is_record(target):
                continue
            kind = target.get("kind") if target.get("kind") is not None else "parameter"
            if kind not in PARAMETER_TARGET_KINDS:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph target {target.get('nodeId')}.{target.get('parameterId')} "
                    "has an unknown kind.",
                )
            target_key = (
                f"{_js_string(target.get('nodeId'))}\u0000"
                f"{_js_string(target.get('parameterId'))}\u0000{_js_string(kind)}"
            )
            if target_key in seen_targets:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph target {target.get('nodeId')}.{target.get('parameterId')} "
                    "is mapped twice.",
                )
            seen_targets.add(target_key)
            if target_key in public_targets:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph target {target.get('nodeId')}.{target.get('parameterId')} "
                    "is mapped by more than one public parameter.",
                )
            public_targets.add(target_key)
            node = node_by_id.get(target.get("nodeId"))
            if node is None:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph target node {target.get('nodeId')} is missing.",
                )
            module = _module_definition(definitions, node) if catalog_input is not None else None
            if module is not None and _find_parameter(
                module.get("parameters"), target.get("parameterId")
            ) is None:
                return failure(
                    INVALID_GRAPH,
                    f"Target parameter {target.get('nodeId')}.{target.get('parameterId')} "
                    "is not declared.",
                )
    return ok(normalized)


def validate_subgraph_definition(
    definition: Any,
    definitions: Optional[Sequence[Any]] = None,
    catalog: Optional[Sequence[Any]] = None,
) -> dict:
    """Validate one subgraph definition.

    ``definitions`` is the plain module catalog; when it is supplied, bindings
    and connections are checked against the real internal ports too. ``catalog``
    is the subgraph definition catalog, needed as soon as a definition contains a
    nested call. Returns the shared ``Result`` shape; success is
    ``{"ok": True, "value": None}``.
    """

    checked = _check_definition(definition, definitions, catalog)
    if checked["ok"]:
        return ok(None)
    return checked


# ---------------------------------------------------------------------------
# Public parameter and envelope mapping
# ---------------------------------------------------------------------------


def map_subgraph_parameters(
    definition: Any,
    instance_id: Any,
    values: Any,
    definitions: Sequence[Any],
    options: Optional[dict] = None,
) -> dict:
    """Map public parameter values onto internal parameters.

    ``internal = offset + scale * public``. A target may set a node parameter or
    the first value of a parameter envelope, so one public control can drive more
    than one internal parameter.
    """

    options = options or {}
    defaults = options.get("defaults")
    values = _as_dict(values)
    normalized = normalize_subgraph_definition(definition)
    parameters = [parameter for parameter in _as_list(normalized.get("parameters"))
                  if is_record(parameter)]
    known = {parameter.get("id") for parameter in parameters}
    for key in values.keys():
        if key not in known:
            return failure(
                INVALID_GRAPH, f"Unknown subgraph parameter {key} on {instance_id}."
            )
    mapped: List[dict] = []
    seen_targets: set = set()
    for parameter in parameters:
        parameter_id = parameter.get("id")
        if defaults is False and parameter_id not in values:
            continue
        value = values.get(parameter_id)
        if value is None:
            value = parameter.get("default")
        minimum = parameter.get("minimum")
        maximum = parameter.get("maximum")
        if (not is_finite_number(value)
                or (is_finite_number(minimum) and value < minimum)
                or (is_finite_number(maximum) and value > maximum)):
            return failure(
                INVALID_GRAPH,
                f"Subgraph parameter {parameter_id} on {instance_id} is outside its range.",
            )
        for target in _as_list(parameter.get("targets")):
            if not is_record(target):
                continue
            kind = target.get("kind") if target.get("kind") is not None else "parameter"
            if kind not in PARAMETER_TARGET_KINDS:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph target {target.get('nodeId')}.{target.get('parameterId')} "
                    "has an unknown kind.",
                )
            target_key = (
                f"{_js_string(target.get('nodeId'))}|"
                f"{_js_string(target.get('parameterId'))}|{_js_string(kind)}"
            )
            if target_key in seen_targets:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph target {target.get('nodeId')}.{target.get('parameterId')} "
                    "is mapped twice.",
                )
            seen_targets.add(target_key)
            node = _find(
                normalized.get("nodes"),
                lambda candidate: is_record(candidate) and candidate.get("id") == target.get("nodeId"),
            )
            if node is None:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph target node {target.get('nodeId')} is missing.",
                )
            module = _module_definition(definitions, node)
            if module is None:
                return failure(
                    UNKNOWN_MODULE,
                    f"Target module {node.get('moduleId')}@{node.get('moduleVersion')} "
                    "is not registered.",
                )
            internal = _find_parameter(module.get("parameters"), target.get("parameterId"))
            if internal is None:
                return failure(
                    INVALID_GRAPH,
                    f"Target parameter {target.get('nodeId')}.{target.get('parameterId')} "
                    "is not declared.",
                )
            offset = target.get("offset")
            if offset is None:
                offset = 0
            scale = target.get("scale")
            if scale is None:
                scale = 1
            mapped_value = offset + scale * value
            internal_minimum = internal.get("minimum")
            internal_maximum = internal.get("maximum")
            if (not is_finite_number(mapped_value)
                    or (is_finite_number(internal_minimum) and mapped_value < internal_minimum)
                    or (is_finite_number(internal_maximum) and mapped_value > internal_maximum)):
                return failure(
                    INVALID_GRAPH,
                    f"Mapped value for {target.get('nodeId')}.{target.get('parameterId')} "
                    "is outside its range.",
                )
            if kind == "envelope-start" and target.get("parameterId") not in _as_dict(
                node.get("envelopes")
            ):
                return failure(
                    INVALID_GRAPH,
                    f"Target envelope {target.get('nodeId')}.{target.get('parameterId')} "
                    "is missing.",
                )
            mapped.append({
                "nodeId": target.get("nodeId"),
                "parameterId": target.get("parameterId"),
                "kind": kind,
                "value": mapped_value,
            })
    return ok(mapped)


def subgraph_parameter_operations(
    definition: Any,
    instance_id: Any,
    values: Any,
    definitions: Sequence[Any],
) -> dict:
    """Graph operations for one instance's public parameter values, for batch apply."""

    allocations = map_subgraph_parameters(
        definition, instance_id, values, definitions, {"defaults": False}
    )
    if not allocations["ok"]:
        return allocations
    normalized = normalize_subgraph_definition(definition)
    operations: List[dict] = []
    for mapping in allocations["value"]:
        node_id = subgraph_node_id(instance_id, mapping["nodeId"])
        if mapping["kind"] == "parameter":
            operations.append({
                "type": "parameter.set",
                "nodeId": node_id,
                "parameterId": mapping["parameterId"],
                "value": mapping["value"],
            })
            continue
        source = _find(
            normalized.get("nodes"),
            lambda candidate: is_record(candidate) and candidate.get("id") == mapping["nodeId"],
        )
        points = _as_dict(source.get("envelopes")).get(mapping["parameterId"]) if source else None
        if points is None:
            return failure(
                INVALID_GRAPH,
                f"Target envelope {mapping['nodeId']}.{mapping['parameterId']} is missing.",
            )
        envelopes = []
        for index, point in enumerate(_as_list(points)):
            mapped_point: Dict[str, Any] = {}
            if is_record(point) and "timeSeconds" in point:
                mapped_point["timeSeconds"] = point["timeSeconds"]
            mapped_point["value"] = mapping["value"] if index == 0 else (
                point.get("value") if is_record(point) else None
            )
            envelopes.append(mapped_point)
        operations.append({
            "type": "envelope.set",
            "nodeId": node_id,
            "parameterId": mapping["parameterId"],
            "points": envelopes,
        })
    return ok(operations)


def map_subgraph_public_envelopes(
    definition: Any,
    instance_id: Any,
    envelopes: Any,
    definitions: Sequence[Any],
) -> dict:
    """Map host automation on public parameters onto the internal targets.

    The mapping is the same direct/linear one used for values. A target declared
    as ``envelope-start`` receives only the first mapped point in
    :func:`_apply_public_envelopes` so a designed decay stays intact.
    """

    normalized = normalize_subgraph_definition(definition)
    mapped: List[dict] = []
    seen_targets: set = set()
    for parameter_id, points in _as_dict(envelopes).items():
        parameter = _find(
            normalized.get("parameters"),
            lambda candidate: is_record(candidate) and candidate.get("id") == parameter_id,
        )
        if parameter is None:
            return failure(
                INVALID_GRAPH,
                f"Unknown subgraph parameter envelope {parameter_id} on {instance_id}.",
            )
        if not _js_truthy(parameter.get("automatable")):
            return failure(
                INVALID_GRAPH,
                f"Subgraph parameter {parameter_id} on {instance_id} is not automatable.",
            )
        point_list = _as_list(points)
        if len(point_list) == 0:
            return failure(
                INVALID_GRAPH,
                f"Subgraph parameter envelope {parameter_id} on {instance_id} is empty.",
            )
        previous_time = -1
        minimum = parameter.get("minimum")
        maximum = parameter.get("maximum")
        for point in point_list:
            if (not is_record(point)
                    or not is_finite_number(point.get("timeSeconds"))
                    or point["timeSeconds"] < 0
                    or point["timeSeconds"] <= previous_time
                    or not _in_range(point.get("value"), minimum, maximum)):
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph parameter envelope {parameter_id} on {instance_id} has an "
                    "invalid point or is outside its range.",
                )
            previous_time = point["timeSeconds"]
        for target in _as_list(parameter.get("targets")):
            if not is_record(target):
                continue
            kind = target.get("kind") if target.get("kind") is not None else "parameter"
            target_key = (
                f"{_js_string(target.get('nodeId'))}\u0000"
                f"{_js_string(target.get('parameterId'))}\u0000{_js_string(kind)}"
            )
            if target_key in seen_targets:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph target {target.get('nodeId')}.{target.get('parameterId')} "
                    "is mapped twice.",
                )
            seen_targets.add(target_key)
            node = _find(
                normalized.get("nodes"),
                lambda candidate: is_record(candidate) and candidate.get("id") == target.get("nodeId"),
            )
            if node is None:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph target node {target.get('nodeId')} is missing.",
                )
            module = _module_definition(definitions, node)
            if module is None:
                return failure(
                    UNKNOWN_MODULE,
                    f"Target module {node.get('moduleId')}@{node.get('moduleVersion')} "
                    "is not registered.",
                )
            internal = _find_parameter(module.get("parameters"), target.get("parameterId"))
            if internal is None:
                return failure(
                    INVALID_GRAPH,
                    f"Target parameter {target.get('nodeId')}.{target.get('parameterId')} "
                    "is not declared.",
                )
            if kind == "envelope-start" and target.get("parameterId") not in _as_dict(
                node.get("envelopes")
            ):
                return failure(
                    INVALID_GRAPH,
                    f"Target envelope {target.get('nodeId')}.{target.get('parameterId')} "
                    "is missing.",
                )
            scale = target.get("scale")
            if scale is None:
                scale = 1
            offset = target.get("offset")
            if offset is None:
                offset = 0
            internal_minimum = internal.get("minimum")
            internal_maximum = internal.get("maximum")
            mapped_points: List[dict] = []
            for point in point_list:
                value = offset + scale * point.get("value")
                if (not is_finite_number(value)
                        or (is_finite_number(internal_minimum) and value < internal_minimum)
                        or (is_finite_number(internal_maximum) and value > internal_maximum)):
                    return failure(
                        INVALID_GRAPH,
                        f"Mapped envelope value for {target.get('nodeId')}."
                        f"{target.get('parameterId')} is outside its range.",
                    )
                mapped_point: Dict[str, Any] = {}
                if "timeSeconds" in point:
                    mapped_point["timeSeconds"] = point["timeSeconds"]
                mapped_point["value"] = value
                mapped_points.append(mapped_point)
            mapped.append({
                "nodeId": target.get("nodeId"),
                "parameterId": target.get("parameterId"),
                "kind": kind,
                "points": mapped_points,
            })
    return ok(mapped)


def _apply_mappings(nodes: List[dict], instance_id: Any, mappings: Sequence[dict]) -> dict:
    for mapping in mappings:
        index = _find_index(nodes, subgraph_node_id(instance_id, mapping["nodeId"]))
        if index < 0:
            return failure(
                INVALID_GRAPH,
                f"Expanded target node {mapping['nodeId']} is missing.",
            )
        node = nodes[index]
        if mapping["kind"] == "parameter":
            parameters = _as_dict(node.get("parameters"))
            nodes[index] = {
                **node,
                "parameters": {**parameters, mapping["parameterId"]: mapping["value"]},
            }
            continue
        points = _as_dict(node.get("envelopes")).get(mapping["parameterId"])
        if points is None:
            return failure(
                INVALID_GRAPH,
                f"Expanded target envelope {mapping['parameterId']} is missing.",
            )
        envelopes = {
            **_as_dict(node.get("envelopes")),
            mapping["parameterId"]: [
                _point_value(index2, point, mapping["value"])
                for index2, point in enumerate(_as_list(points))
            ],
        }
        nodes[index] = {**node, "envelopes": envelopes}
    return ok(None)


def _point_value(index: int, point: Any, value: Any) -> dict:
    result: Dict[str, Any] = {}
    if is_record(point) and "timeSeconds" in point:
        result["timeSeconds"] = point["timeSeconds"]
    result["value"] = value if index == 0 else (point.get("value") if is_record(point) else None)
    return result


def _apply_public_envelopes(
    nodes: List[dict], instance_id: Any, mappings: Sequence[dict],
) -> dict:
    for mapping in mappings:
        index = _find_index(nodes, subgraph_node_id(instance_id, mapping["nodeId"]))
        if index < 0:
            return failure(
                INVALID_GRAPH,
                f"Expanded target node {mapping['nodeId']} is missing.",
            )
        node = nodes[index]
        if mapping["kind"] == "envelope-start":
            existing = _as_dict(node.get("envelopes")).get(mapping["parameterId"])
            if existing is None:
                return failure(
                    INVALID_GRAPH,
                    f"Expanded target envelope {mapping['parameterId']} is missing.",
                )
            first = mapping["points"][0]
            updated = []
            for point_index, point in enumerate(_as_list(existing)):
                if point_index == 0:
                    first_point: Dict[str, Any] = {}
                    if is_record(point) and "timeSeconds" in point:
                        first_point["timeSeconds"] = point["timeSeconds"]
                    first_point["value"] = first["value"]
                    updated.append(first_point)
                else:
                    updated.append(point)
            nodes[index] = {
                **node,
                "envelopes": {
                    **_as_dict(node.get("envelopes")),
                    mapping["parameterId"]: updated,
                },
            }
            continue
        # Instance automation replaces a designed definition envelope for the
        # same internal parameter: the instance value is the more specific
        # instruction.
        nodes[index] = {
            **node,
            "envelopes": {
                **_as_dict(node.get("envelopes")),
                mapping["parameterId"]: mapping["points"],
            },
        }
    return ok(None)


# ---------------------------------------------------------------------------
# Nested catalog flattening
# ---------------------------------------------------------------------------


def _embed_child(parent_key: str, call: dict, child: dict, definitions: Sequence[Any]) -> dict:
    """Embed one flattened child definition at a nested call site."""

    nodes: List[dict] = []
    connections: List[dict] = []
    origins: List[Tuple[Any, dict]] = []
    samples: List[dict] = []
    inputs: Dict[Any, List[dict]] = {}
    outputs: Dict[Any, dict] = {}

    def prefixed(value: Any) -> str:
        return f"{_js_string(call.get('id'))}/{_js_string(value)}"

    child_definition = child["definition"]
    child_origins = child["origins"]
    for child_node in _as_list(child_definition.get("nodes")):
        if not is_record(child_node):
            continue
        flat_id = prefixed(child_node.get("id"))
        origin = child_origins.get(child_node.get("id"))
        if origin is None:
            return failure(
                INVALID_GRAPH,
                f"Nested definition {parent_key} lost origin for node {child_node.get('id')}.",
            )
        nodes.append(_clone_node(child_node, flat_id))
        origins.append((flat_id, {
            "definitionId": origin["definitionId"],
            "definitionVersion": origin["definitionVersion"],
            "localNodeId": origin["localNodeId"],
            "instancePath": [call.get("id"), *origin["instancePath"]],
        }))
    for sample in subgraph_sample_bindings(child_definition):
        if not is_record(sample):
            continue
        samples.append({**sample, "localNodeId": prefixed(sample.get("localNodeId"))})
    node_index = {node.get("id"): index for index, node in enumerate(nodes)}
    for connection in _as_list(child_definition.get("connections")):
        if not is_record(connection):
            continue
        source = connection.get("from")
        target = connection.get("to")
        connections.append({
            "id": prefixed(connection.get("id")),
            "from": {
                "nodeId": prefixed(source.get("nodeId") if is_record(source) else None),
                "portId": source.get("portId") if is_record(source) else None,
            },
            "to": {
                "nodeId": prefixed(target.get("nodeId") if is_record(target) else None),
                "portId": target.get("portId") if is_record(target) else None,
            },
        })
    for port in _as_list(child_definition.get("inputs")):
        if not is_record(port):
            continue
        inputs[port.get("id")] = [
            {
                "nodeId": prefixed(target.get("nodeId") if is_record(target) else None),
                "portId": target.get("portId") if is_record(target) else None,
            }
            for target in _as_list(port.get("targets"))
        ]
    for port in _as_list(child_definition.get("outputs")):
        if not is_record(port):
            continue
        source = port.get("source")
        outputs[port.get("id")] = {
            "nodeId": prefixed(source.get("nodeId") if is_record(source) else None),
            "portId": source.get("portId") if is_record(source) else None,
        }

    # Apply the values written on the nested call node (or each public
    # parameter's default) to the flattened child targets.
    call_parameters = _as_dict(call.get("parameters"))
    for parameter in _as_list(child_definition.get("parameters")):
        if not is_record(parameter):
            continue
        parameter_id = parameter.get("id")
        value = call_parameters.get(parameter_id)
        if value is None:
            value = parameter.get("default")
        if not is_finite_number(value):
            return failure(
                INVALID_GRAPH,
                f"Subgraph {parent_key} node {call.get('id')} parameter {parameter_id} "
                "is not finite.",
            )
        for target in _as_list(parameter.get("targets")):
            if not is_record(target):
                continue
            flat_id = prefixed(target.get("nodeId"))
            index = node_index.get(flat_id)
            if index is None:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph {parent_key} parameter {parameter_id} targets missing node "
                    f"{flat_id}.",
                )
            flat_node = nodes[index]
            module = _module_definition(definitions, flat_node)
            if module is None:
                return failure(
                    UNKNOWN_MODULE,
                    f"Target module {flat_node.get('moduleId')}@"
                    f"{flat_node.get('moduleVersion')} is not registered.",
                )
            target_parameter = _find_parameter(module.get("parameters"), target.get("parameterId"))
            if target_parameter is None:
                return failure(
                    INVALID_GRAPH,
                    f"Target parameter {flat_id}.{target.get('parameterId')} is not declared.",
                )
            kind = target.get("kind") if target.get("kind") is not None else "parameter"
            scale = target.get("scale")
            if scale is None:
                scale = 1
            offset = target.get("offset")
            if offset is None:
                offset = 0
            internal = offset + scale * value
            internal_minimum = target_parameter.get("minimum")
            internal_maximum = target_parameter.get("maximum")
            if (not is_finite_number(internal)
                    or (is_finite_number(internal_minimum) and internal < internal_minimum)
                    or (is_finite_number(internal_maximum) and internal > internal_maximum)):
                return failure(
                    INVALID_GRAPH,
                    f"Mapped value for {flat_id}.{target.get('parameterId')} is outside "
                    "its range.",
                )
            if kind == "envelope-start":
                existing = _as_dict(flat_node.get("envelopes")).get(target.get("parameterId"))
                if existing is None:
                    return failure(
                        INVALID_GRAPH,
                        f"Target envelope {flat_id}.{target.get('parameterId')} is missing.",
                    )
                updated = []
                for point_index, point in enumerate(_as_list(existing)):
                    if point_index == 0:
                        first_point: Dict[str, Any] = {}
                        if is_record(point) and "timeSeconds" in point:
                            first_point["timeSeconds"] = point["timeSeconds"]
                        first_point["value"] = internal
                        updated.append(first_point)
                    else:
                        updated.append(point)
                nodes[index] = {
                    **flat_node,
                    "envelopes": {
                        **_as_dict(flat_node.get("envelopes")),
                        target.get("parameterId"): updated,
                    },
                }
            else:
                nodes[index] = {
                    **flat_node,
                    "parameters": {
                        **_as_dict(flat_node.get("parameters")),
                        target.get("parameterId"): internal,
                    },
                }

    # Automation written on the nested call node overrides the child's value
    # mapping for the same public parameter.
    for parameter_id, points in _as_dict(call.get("envelopes")).items():
        parameter = _find(
            child_definition.get("parameters"),
            lambda candidate: is_record(candidate) and candidate.get("id") == parameter_id,
        )
        if parameter is None:
            return failure(
                INVALID_GRAPH,
                f"Subgraph {parent_key} node {call.get('id')} has an envelope for unknown "
                f"parameter {parameter_id}.",
            )
        previous_time = -1
        point_list = _as_list(points)
        minimum = parameter.get("minimum")
        maximum = parameter.get("maximum")
        for point in point_list:
            if (not is_record(point)
                    or not is_finite_number(point.get("timeSeconds"))
                    or point["timeSeconds"] < 0
                    or point["timeSeconds"] <= previous_time
                    or not _in_range(point.get("value"), minimum, maximum)):
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph {parent_key} node {call.get('id')} envelope {parameter_id} "
                    "has an invalid point.",
                )
            previous_time = point["timeSeconds"]
        for target in _as_list(parameter.get("targets")):
            if not is_record(target):
                continue
            flat_id = prefixed(target.get("nodeId"))
            index = node_index.get(flat_id)
            if index is None:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph {parent_key} envelope {parameter_id} targets missing node "
                    f"{flat_id}.",
                )
            flat_node = nodes[index]
            module = _module_definition(definitions, flat_node)
            target_parameter = (
                _find_parameter(module.get("parameters"), target.get("parameterId"))
                if module is not None else None
            )
            if target_parameter is None:
                return failure(
                    INVALID_GRAPH,
                    f"Target parameter {flat_id}.{target.get('parameterId')} is not declared.",
                )
            kind = target.get("kind") if target.get("kind") is not None else "parameter"
            scale = target.get("scale")
            if scale is None:
                scale = 1
            offset = target.get("offset")
            if offset is None:
                offset = 0
            mapped_points = []
            for point in point_list:
                point_value = offset + scale * point.get("value")
                mapped_point: Dict[str, Any] = {}
                if "timeSeconds" in point:
                    mapped_point["timeSeconds"] = point["timeSeconds"]
                mapped_point["value"] = point_value
                mapped_points.append(mapped_point)
            internal_minimum = target_parameter.get("minimum")
            internal_maximum = target_parameter.get("maximum")
            for point in mapped_points:
                if (not is_finite_number(point["value"])
                        or (is_finite_number(internal_minimum) and point["value"] < internal_minimum)
                        or (is_finite_number(internal_maximum) and point["value"] > internal_maximum)):
                    return failure(
                        INVALID_GRAPH,
                        f"Mapped envelope value for {flat_id}.{target.get('parameterId')} "
                        "is outside its range.",
                    )
            if kind == "envelope-start":
                existing = _as_dict(flat_node.get("envelopes")).get(target.get("parameterId"))
                if existing is None:
                    return failure(
                        INVALID_GRAPH,
                        f"Target envelope {flat_id}.{target.get('parameterId')} is missing.",
                    )
                first = mapped_points[0]
                updated = []
                for point_index, point in enumerate(_as_list(existing)):
                    if point_index == 0:
                        first_point: Dict[str, Any] = {}
                        if is_record(point) and "timeSeconds" in point:
                            first_point["timeSeconds"] = point["timeSeconds"]
                        first_point["value"] = first["value"]
                        updated.append(first_point)
                    else:
                        updated.append(point)
                nodes[index] = {
                    **flat_node,
                    "envelopes": {
                        **_as_dict(flat_node.get("envelopes")),
                        target.get("parameterId"): updated,
                    },
                }
            else:
                nodes[index] = {
                    **flat_node,
                    "envelopes": {
                        **_as_dict(flat_node.get("envelopes")),
                        target.get("parameterId"): mapped_points,
                    },
                }
    return ok({
        "nodes": nodes,
        "connections": connections,
        "origins": origins,
        "samples": samples,
        "inputs": inputs,
        "outputs": outputs,
    })


def _flatten_nested_catalog(
    catalog: Sequence[Any],
    definitions: Sequence[Any],
    limits: dict,
) -> dict:
    """Replace every nested call with its own flattened content, bottom-up.

    The result is a dict keyed by ``id@version``. Each value is a
    ``FlatDefinition``: ``{"definition", "origins", "height"}`` where ``origins``
    maps each flattened node id to ``{definitionId, definitionVersion,
    localNodeId, instancePath}`` and ``height`` is the maximum nested depth below
    that definition (0 for a leaf). The height is re-checked at every use site so
    a cached subtree cannot bypass the depth limit.
    """

    max_depth = _limit_value(limits, "maxDepth")
    max_nodes_per_definition = _limit_value(limits, "maxNodesPerDefinition")

    by_key: Dict[str, Any] = {}
    for raw in _as_list(catalog):
        if not is_record(raw):
            continue
        key = _definition_key(raw.get("id"), raw.get("version"))
        if key in by_key:
            return failure(INVALID_GRAPH, f"Subgraph definition {key} is duplicated.")
        by_key[key] = raw
    flattened: Dict[str, dict] = {}
    visiting: List[str] = []

    def resolve_output(
        endpoint: Any,
        key: str,
        node_id: Any,
        nested_outputs: Dict[Any, Dict[Any, dict]],
    ) -> dict:
        if not is_record(endpoint):
            return ok(endpoint)
        child = nested_outputs.get(endpoint.get("nodeId"))
        if child is None:
            return ok(endpoint)
        mapped = child.get(endpoint.get("portId"))
        if mapped is None:
            return failure(
                INVALID_GRAPH,
                f"Subgraph {key} node {node_id} uses missing nested output "
                f"{endpoint.get('nodeId')}.{endpoint.get('portId')}.",
            )
        return ok(mapped)

    def visit(raw: Any, depth: int) -> dict:
        key = _definition_key(raw.get("id"), raw.get("version"))
        cycle_start = visiting.index(key) if key in visiting else -1
        if cycle_start >= 0:
            chain = " -> ".join([*visiting[cycle_start:], key])
            return failure(
                INVALID_GRAPH, f"Recursive subgraph dependency: {chain}."
            )
        depth_text = _js_string(max_depth)
        if is_finite_number(max_depth) and depth > max_depth:
            chain = " -> ".join([*visiting, key])
            return failure(
                UNSUPPORTED_CAPABILITY,
                f"Subgraph nesting depth exceeds {depth_text}: {chain}.",
            )
        cached = flattened.get(key)
        if cached is not None:
            # Recheck the whole cached subtree against the depth at this use site.
            if is_finite_number(max_depth) and depth + cached["height"] > max_depth:
                chain = " -> ".join([*visiting, key])
                return failure(
                    UNSUPPORTED_CAPABILITY,
                    f"Subgraph nesting depth exceeds {depth_text}: {chain} reaches "
                    f"{_js_string(depth + cached['height'])} levels.",
                )
            return ok(cached)
        checked = _check_definition(raw, definitions, catalog)
        if not checked["ok"]:
            return checked
        normalized = checked["value"]
        visiting.append(key)
        children: Dict[Any, dict] = {}
        for node in _as_list(normalized.get("nodes")):
            if not is_record(node) or not is_subgraph_module_id(node.get("moduleId")):
                continue
            child_raw = by_key.get(_definition_key(node.get("moduleId"), node.get("moduleVersion")))
            if child_raw is None:
                visiting.pop()
                same_id = any(
                    is_record(candidate) and candidate.get("id") == node.get("moduleId")
                    for candidate in _as_list(catalog)
                )
                return failure(
                    UNKNOWN_MODULE,
                    (f"Subgraph {key} node {node.get('id')} needs "
                     f"{node.get('moduleId')}@{node.get('moduleVersion')}, but that exact "
                     "version is not available.")
                    if same_id
                    else (f"Subgraph {key} node {node.get('id')} references unknown subgraph "
                          f"{node.get('moduleId')}@{node.get('moduleVersion')}."),
                )
            child = visit(child_raw, depth + 1)
            if not child["ok"]:
                visiting.pop()
                return child
            children[node.get("id")] = child["value"]

        nodes: List[dict] = []
        connections: List[dict] = []
        origins: Dict[Any, dict] = {}
        samples: List[dict] = []
        nested_inputs: Dict[Any, Dict[Any, List[dict]]] = {}
        nested_outputs: Dict[Any, Dict[Any, dict]] = {}
        for node in _as_list(normalized.get("nodes")):
            if not is_record(node):
                continue
            child = children.get(node.get("id"))
            if child is None:
                nodes.append(node)
                origins[node.get("id")] = {
                    "definitionId": normalized.get("id"),
                    "definitionVersion": normalized.get("version"),
                    "localNodeId": node.get("id"),
                    "instancePath": [],
                }
                local_sample = _find(
                    subgraph_sample_bindings(normalized),
                    lambda candidate: is_record(candidate)
                    and candidate.get("localNodeId") == node.get("id"),
                )
                if local_sample is not None:
                    samples.append({**local_sample})
                continue
            embedded = _embed_child(key, node, child, definitions)
            if not embedded["ok"]:
                visiting.pop()
                return embedded
            value = embedded["value"]
            nodes.extend(value["nodes"])
            connections.extend(value["connections"])
            samples.extend(value["samples"])
            for origin_id, origin in value["origins"]:
                origins[origin_id] = origin
            nested_inputs[node.get("id")] = value["inputs"]
            nested_outputs[node.get("id")] = value["outputs"]

        for connection in _as_list(normalized.get("connections")):
            if not is_record(connection):
                continue
            target = connection.get("to")
            target_node_id = target.get("nodeId") if is_record(target) else None
            from_result = resolve_output(
                connection.get("from"), key, target_node_id, nested_outputs,
            )
            if not from_result["ok"]:
                visiting.pop()
                return from_result
            targets = nested_inputs.get(target_node_id, {}).get(
                target.get("portId") if is_record(target) else None
            ) if target_node_id is not None else None
            if targets is None:
                connections.append({**connection, "from": from_result["value"]})
                continue
            for index, to in enumerate(targets):
                connections.append({
                    "id": (
                        connection.get("id")
                        if len(targets) == 1
                        else f"{_js_string(connection.get('id'))}~{_js_string(index)}"
                    ),
                    "from": from_result["value"],
                    "to": to,
                })

        inputs = []
        for port in _as_list(normalized.get("inputs")):
            if not is_record(port):
                continue
            flat_targets = []
            for target in _as_list(port.get("targets")):
                if not is_record(target):
                    continue
                nested = nested_inputs.get(target.get("nodeId"), {}).get(target.get("portId"))
                if nested is None:
                    flat_targets.append(target)
                else:
                    flat_targets.extend(nested)
            inputs.append({**port, "targets": flat_targets})

        outputs: List[dict] = []
        for port in _as_list(normalized.get("outputs")):
            if not is_record(port):
                continue
            source = port.get("source")
            mapped = resolve_output(
                source, key, source.get("nodeId") if is_record(source) else None,
                nested_outputs,
            )
            if not mapped["ok"]:
                visiting.pop()
                return mapped
            outputs.append({**port, "source": mapped["value"]})

        parameters: List[dict] = []
        for parameter in _as_list(normalized.get("parameters")):
            if not is_record(parameter):
                continue
            targets: List[dict] = []
            for target in _as_list(parameter.get("targets")):
                if not is_record(target):
                    continue
                child = children.get(target.get("nodeId"))
                if child is None:
                    targets.append(target)
                    continue
                child_parameter = _find(
                    child["definition"].get("parameters"),
                    lambda candidate: is_record(candidate)
                    and candidate.get("id") == target.get("parameterId"),
                )
                if child_parameter is None:
                    visiting.pop()
                    return failure(
                        INVALID_GRAPH,
                        f"Subgraph {key} parameter {parameter.get('id')} targets missing public "
                        f"parameter {target.get('nodeId')}.{target.get('parameterId')}.",
                    )
                outer_scale = target.get("scale")
                if outer_scale is None:
                    outer_scale = 1
                outer_offset = target.get("offset")
                if outer_offset is None:
                    outer_offset = 0
                outer_kind = target.get("kind") if target.get("kind") is not None else "parameter"
                for inner in _as_list(child_parameter.get("targets")):
                    if not is_record(inner):
                        continue
                    inner_scale = inner.get("scale")
                    if inner_scale is None:
                        inner_scale = 1
                    inner_offset = inner.get("offset")
                    if inner_offset is None:
                        inner_offset = 0
                    inner_kind = inner.get("kind") if inner.get("kind") is not None else "parameter"
                    kind = (
                        "parameter"
                        if outer_kind == "parameter" and inner_kind == "parameter"
                        else "envelope-start"
                    )
                    targets.append({
                        "nodeId": f"{_js_string(target.get('nodeId'))}/{_js_string(inner.get('nodeId'))}",
                        "parameterId": inner.get("parameterId"),
                        "kind": kind,
                        "scale": outer_scale * inner_scale,
                        "offset": inner_offset + inner_scale * outer_offset,
                    })
            parameters.append({**parameter, "targets": targets})

        if len(nodes) > max_nodes_per_definition:
            visiting.pop()
            return failure(
                UNSUPPORTED_CAPABILITY,
                f"Subgraph {key} expands to {_js_string(len(nodes))} nodes, above the "
                f"{_js_string(max_nodes_per_definition)} node limit.",
            )

        if len(samples) == 0:
            flat_definition: Dict[str, Any] = {
                "schemaVersion": "0.2.0",
                "id": normalized.get("id"),
                "version": normalized.get("version"),
                "description": normalized.get("description"),
                "inputs": inputs,
                "outputs": outputs,
                "parameters": parameters,
                "nodes": nodes,
                "connections": connections,
            }
        else:
            flat_definition = {
                "schemaVersion": "0.3.0",
                "id": normalized.get("id"),
                "version": normalized.get("version"),
                "description": normalized.get("description"),
                "inputs": inputs,
                "outputs": outputs,
                "parameters": parameters,
                "nodes": nodes,
                "connections": connections,
                "samples": samples,
            }
        height = (
            0
            if len(children) == 0
            else 1 + max(child["height"] for child in children.values())
        )
        if is_finite_number(max_depth) and depth + height > max_depth:
            visiting.pop()
            chain = " -> ".join([*visiting, key])
            return failure(
                UNSUPPORTED_CAPABILITY,
                f"Subgraph nesting depth exceeds {depth_text}: {chain} reaches "
                f"{_js_string(depth + height)} levels.",
            )
        flat_checked = _check_definition(flat_definition, definitions)
        if not flat_checked["ok"]:
            visiting.pop()
            return flat_checked
        result = {
            "definition": flat_checked["value"],
            "origins": origins,
            "height": height,
        }
        flattened[key] = result
        visiting.pop()
        return ok(result)

    for raw in _as_list(catalog):
        result = visit(raw, 0)
        if not result["ok"]:
            return result
    return ok(flattened)


# ---------------------------------------------------------------------------
# Expansion
# ---------------------------------------------------------------------------


def _expand_subgraphs_core(
    graph: Any,
    catalog: Sequence[Any],
    definitions: Sequence[Any],
    options: Optional[dict] = None,
) -> dict:
    """Expand every versioned subgraph call into plain nodes and connections."""

    options = options or {}
    require_connected = options.get("requireInputsConnected") is not False
    graph = graph if is_record(graph) else {}
    catalog = _as_list(catalog)
    definitions = _as_list(definitions)

    raw_by_key: Dict[str, Any] = {}
    for raw in catalog:
        if not is_record(raw):
            continue
        key = _definition_key(_prop(raw, "id"), _prop(raw, "version"))
        if key in raw_by_key:
            return failure(INVALID_GRAPH, f"Subgraph definition {key} is duplicated.")
        raw_by_key[key] = raw

    # Sample-bearing definitions are validated by the flattening pass: their
    # 0.3.0 samples array is checked against the local nodes and lifted into the
    # flattened definition, so expansion can inject session handles below.
    # Legacy definitions (0.1.0/0.2.0) cannot describe the asset dependency, so a
    # call that uses one is rejected with the call and local node named here
    # before the deeper per-definition diagnostic.
    for node in _as_list(graph.get("nodes")):
        if not is_record(node) or not is_subgraph_module_id(node.get("moduleId")):
            continue
        raw = raw_by_key.get(_definition_key(_prop(node, "moduleId"), _prop(node, "moduleVersion")))
        if raw is None or raw.get("schemaVersion") == "0.3.0":
            continue
        sample_node = _find(
            raw.get("nodes"),
            lambda local_node: is_record(local_node)
            and local_node.get("moduleId") == "anae.sample-player",
        )
        if sample_node is not None:
            return failure(
                INVALID_GRAPH,
                f"Subgraph definition {raw.get('id')}@{raw.get('version')} local node "
                f"{sample_node.get('id')} is an anae.sample-player; call {node.get('id')} uses "
                "a definition version that cannot carry internal sample bindings. Upgrade the "
                "definition to schemaVersion 0.3.0 and declare its samples.",
            )

    limits = options.get("limits")
    if limits is None:
        limits = DEFAULT_SUBGRAPH_EXPANSION_LIMITS
    augmented_definitions = [*definitions, *subgraph_call_definitions(catalog)]
    # The nesting walk is recursive, exactly like the accepted implementation. A
    # caller may raise `maxDepth`, so give the walk one frame budget per catalog
    # entry and restore the interpreter limit afterwards.
    previous_recursion_limit = sys.getrecursionlimit()
    required_recursion_limit = len(catalog) * 4 + 1000
    if required_recursion_limit > previous_recursion_limit:
        sys.setrecursionlimit(required_recursion_limit)
    try:
        flattened_result = _flatten_nested_catalog(catalog, definitions, limits)
    finally:
        sys.setrecursionlimit(previous_recursion_limit)
    if not flattened_result["ok"]:
        return flattened_result
    flattened = flattened_result["value"]

    # Unknown calls are reported before the deeper definition validation, so the
    # diagnostic names the call that uses the definition.
    call_cache: List[dict] = []
    for node in _as_list(graph.get("nodes")):
        if not is_record(node) or not is_subgraph_module_id(node.get("moduleId")):
            continue
        module_id = _prop(node, "moduleId")
        module_version = _prop(node, "moduleVersion")
        key = _definition_key(module_id, module_version)
        raw = raw_by_key.get(key)
        if raw is None:
            same_id = any(
                is_record(candidate) and candidate.get("id") == module_id
                for candidate in catalog
            )
            return failure(
                UNKNOWN_MODULE,
                (f"Subgraph {_js_string(module_id)}@{_js_string(module_version)} is not "
                 "available.")
                if same_id
                else f"Unknown subgraph {_js_string(module_id)}.",
            )
        call_cache.append({"node": node, "key": key})

    definitions_by_key = {key: flat["definition"] for key, flat in flattened.items()}
    calls = [
        {"node": call["node"], "definition": definitions_by_key.get(call["key"])}
        for call in call_cache
    ]
    if len(calls) == 0:
        return ok({"graph": graph, "sources": []})

    call_by_node_id = {call["node"].get("id"): call for call in calls}
    graph_nodes = [node for node in _as_list(graph.get("nodes")) if is_record(node)]
    graph_connections = [connection for connection in _as_list(graph.get("connections"))
                         if is_record(connection)]

    def output_kind_of(endpoint: Any) -> dict:
        called = call_by_node_id.get(endpoint.get("nodeId")) if is_record(endpoint) else None
        if called is not None:
            definition = called["definition"]
            port = _find_port(definition.get("outputs"), endpoint.get("portId"))
            if port is None:
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph call {endpoint.get('nodeId')} has no output port "
                    f"{endpoint.get('portId')}.",
                )
            return ok(port.get("kind"))
        node = _find(graph_nodes, lambda candidate: candidate.get("id") == (
            endpoint.get("nodeId") if is_record(endpoint) else None
        ))
        module = _module_definition(definitions, node) if node is not None else None
        port = _find_port(module.get("outputs") if module else None,
                          endpoint.get("portId") if is_record(endpoint) else None)
        if port is None:
            return failure(
                INVALID_GRAPH,
                f"Connection endpoint {endpoint.get('nodeId')}.{endpoint.get('portId')} "
                "is not an output port.",
            )
        return ok(port.get("kind"))

    host_incoming: Dict[str, list] = {}
    for connection in graph_connections:
        target = connection.get("to")
        target_node_id = target.get("nodeId") if is_record(target) else None
        called = call_by_node_id.get(target_node_id)
        if called is None:
            continue
        port = _find_port(called["definition"].get("inputs"),
                          target.get("portId") if is_record(target) else None)
        if port is None:
            return failure(
                INVALID_GRAPH,
                f"Subgraph call {target_node_id} has no input port "
                f"{target.get('portId') if is_record(target) else None}.",
            )
        kind = output_kind_of(connection.get("from"))
        if not kind["ok"]:
            return kind
        if kind["value"] != port.get("kind"):
            source = connection.get("from")
            return failure(
                INVALID_GRAPH,
                f"Invalid connection {connection.get('id')}: "
                f"{source.get('nodeId') if is_record(source) else None}."
                f"{source.get('portId') if is_record(source) else None} is {kind['value']} but "
                f"subgraph input {target_node_id}.{target.get('portId')} is {port.get('kind')}.",
            )
        key = f"{_js_string(target_node_id)}\u0000{_js_string(target.get('portId'))}"
        if key in host_incoming:
            return failure(
                INVALID_GRAPH,
                f"Input {target_node_id}.{target.get('portId')} already has a source.",
            )
        host_incoming[key] = [connection]

    if require_connected:
        for call in calls:
            for port in _as_list(call["definition"].get("inputs")):
                if not is_record(port) or not subgraph_input_is_required(port):
                    continue
                key = f"{_js_string(call['node'].get('id'))}\u0000{_js_string(port.get('id'))}"
                if key in host_incoming:
                    continue
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph call {call['node'].get('id')} input port {port.get('id')} "
                    f"({port.get('kind')}) is required but has no source.",
                )

    call_ids = {call["node"].get("id") for call in calls}
    used_node_ids = {
        node.get("id") for node in graph_nodes if node.get("id") not in call_ids
    }
    used_connection_ids = {connection.get("id") for connection in graph_connections}
    expanded_nodes: List[dict] = [
        _clone_node(node, node.get("id"), node.get("layerId", _MISSING))
        for node in graph_nodes
        if node.get("id") not in call_ids
    ]
    expanded_connections: List[dict] = []
    call_outputs: Dict[Any, Dict[Any, dict]] = {}
    local_maps: Dict[Any, Dict[Any, Any]] = {}
    expanded_origins: Dict[Any, dict] = {}
    require_samples_bound = options.get("requireSamplesBound") is not False
    sample_handles = options.get("sampleHandles")

    for call in calls:
        host_call = call["node"]
        definition = call["definition"]
        flat = flattened.get(_definition_key(definition.get("id"), definition.get("version")))
        if flat is None:
            return failure(
                INVALID_GRAPH,
                f"Subgraph definition {definition.get('id')}@{definition.get('version')} "
                "was not flattened.",
            )
        public_values = _as_dict(host_call.get("parameters"))
        mappings = map_subgraph_parameters(
            definition, host_call.get("id"), public_values, augmented_definitions,
        )
        if not mappings["ok"]:
            return mappings

        local_to_expanded: Dict[Any, Any] = {}
        host_layer = host_call.get("layerId", _MISSING)
        for local_node in _as_list(definition.get("nodes")):
            if not is_record(local_node):
                continue
            expanded_id = subgraph_node_id(host_call.get("id"), local_node.get("id"))
            if expanded_id in used_node_ids:
                return failure(
                    INVALID_GRAPH, f"Expanded node {expanded_id} collides with another node."
                )
            used_node_ids.add(expanded_id)
            local_to_expanded[local_node.get("id")] = expanded_id
            expanded_origins[expanded_id] = {"call": call, "localNode": local_node}
            layer_id = host_layer
            if layer_id is _MISSING or layer_id is None:
                layer_id = local_node.get("layerId", _MISSING)
            expanded_node = _clone_node(local_node, expanded_id, layer_id)
            if local_node.get("moduleId") == "anae.sample-player":
                origin = flat["origins"].get(local_node.get("id"))
                binding = _find(
                    subgraph_sample_bindings(flat["definition"]),
                    lambda candidate: is_record(candidate)
                    and candidate.get("localNodeId") == local_node.get("id"),
                )
                if origin is None or binding is None:
                    return failure(
                        INVALID_GRAPH,
                        f"Subgraph call {host_call.get('id')} internal sample node "
                        f"{local_node.get('id')} has no declared sample slot; definition "
                        f"{definition.get('id')}@{definition.get('version')}.",
                    )
                instance_path = "/".join([
                    _js_string(host_call.get("id")),
                    *[_js_string(part) for part in origin["instancePath"]],
                ])
                located = (
                    f"Subgraph call {host_call.get('id')} internal sample node "
                    f"{local_node.get('id')} (definition {origin['definitionId']}@"
                    f"{origin['definitionVersion']}, instance path {instance_path})"
                )
                if "assetId" not in binding:
                    if require_samples_bound:
                        return failure(
                            INVALID_GRAPH,
                            f"{located} has no asset binding; declare a samples[].assetId "
                            "before rendering.",
                        )
                else:
                    handle = (
                        sample_handles.get(subgraph_sample_handle_key(
                            origin["definitionId"], origin["definitionVersion"],
                            origin["localNodeId"],
                        ))
                        if isinstance(sample_handles, dict)
                        else None
                    )
                    if handle is None:
                        if require_samples_bound:
                            return failure(
                                INVALID_GRAPH,
                                f"{located} needs content {binding.get('assetId')}, which is not "
                                "available in this session; embed the asset in the project or "
                                "import the same bytes first.",
                            )
                    else:
                        expanded_node = {
                            **expanded_node,
                            "parameters": {
                                **_as_dict(expanded_node.get("parameters")),
                                "sampleId": handle,
                            },
                        }
            expanded_nodes.append(expanded_node)
        local_maps[host_call.get("id")] = local_to_expanded
        applied = _apply_mappings(expanded_nodes, host_call.get("id"), mappings["value"])
        if not applied["ok"]:
            return applied
        host_envelopes = _as_dict(host_call.get("envelopes"))
        if len(host_envelopes) > 0:
            mapped_envelopes = map_subgraph_public_envelopes(
                definition, host_call.get("id"), host_envelopes, augmented_definitions,
            )
            if not mapped_envelopes["ok"]:
                return mapped_envelopes
            applied_envelopes = _apply_public_envelopes(
                expanded_nodes, host_call.get("id"), mapped_envelopes["value"],
            )
            if not applied_envelopes["ok"]:
                return applied_envelopes

        for local_connection in _as_list(definition.get("connections")):
            if not is_record(local_connection):
                continue
            connection_id = subgraph_connection_id(
                host_call.get("id"), local_connection.get("id"),
            )
            if connection_id in used_connection_ids:
                return failure(
                    INVALID_GRAPH,
                    f"Expanded connection {connection_id} collides with another connection.",
                )
            used_connection_ids.add(connection_id)
            source = local_connection.get("from")
            target = local_connection.get("to")
            expanded_connections.append({
                "id": connection_id,
                "from": {
                    "nodeId": local_to_expanded.get(
                        source.get("nodeId") if is_record(source) else None
                    ),
                    "portId": source.get("portId") if is_record(source) else None,
                },
                "to": {
                    "nodeId": local_to_expanded.get(
                        target.get("nodeId") if is_record(target) else None
                    ),
                    "portId": target.get("portId") if is_record(target) else None,
                },
            })

        outputs: Dict[Any, dict] = {}
        for port in _as_list(definition.get("outputs")):
            if not is_record(port):
                continue
            source = port.get("source")
            source_node_id = source.get("nodeId") if is_record(source) else None
            node_id = local_to_expanded.get(source_node_id)
            if node_id is None:
                return failure(
                    INVALID_GRAPH, f"Subgraph output node {source_node_id} is missing."
                )
            outputs[port.get("id")] = {
                "nodeId": node_id,
                "portId": source.get("portId") if is_record(source) else None,
            }
        call_outputs[host_call.get("id")] = outputs

    # M2-R-11: timeline events that target a subgraph event input become plain
    # timeline events on the mapped internal event inputs.
    expanded_timeline: List[dict] = []
    for event in _as_list(graph.get("timeline")):
        if not is_record(event):
            continue
        if event.get("type") == "trigger":
            target = event.get("target")
            target_node_id = target.get("nodeId") if is_record(target) else None
        else:
            target_node_id = event.get("nodeId")
        called = call_by_node_id.get(target_node_id)
        if called is None:
            expanded_timeline.append(event)
            continue
        if event.get("type") != "trigger":
            return failure(
                UNSUPPORTED_CAPABILITY,
                f"Timeline event {event.get('id')} targets subgraph call {target_node_id}; "
                "subgraph parameter automation is not executable until M2-R-12.",
            )
        event_target = event.get("target")
        port = _find_port(
            called["definition"].get("inputs"),
            event_target.get("portId") if is_record(event_target) else None,
        )
        if port is None:
            return failure(
                INVALID_GRAPH,
                f"Timeline event {event.get('id')} targets subgraph call {target_node_id}, "
                f"which has no input port "
                f"{event_target.get('portId') if is_record(event_target) else None}.",
            )
        if port.get("kind") != "event":
            return failure(
                UNSUPPORTED_CAPABILITY,
                f"Timeline event {event.get('id')} targets subgraph call {target_node_id} "
                f"input {event_target.get('portId') if is_record(event_target) else None} of "
                f"kind {port.get('kind')}; timeline triggers can only target event inputs.",
            )
        local_to_expanded = local_maps[called["node"].get("id")]
        targets = _as_list(port.get("targets"))
        for index, target in enumerate(targets):
            if not is_record(target):
                continue
            mapped_target = {
                "nodeId": local_to_expanded.get(target.get("nodeId")),
                "portId": target.get("portId"),
            }
            event_id = (
                event.get("id")
                if len(targets) == 1
                else subgraph_timeline_event_id(called["node"].get("id"), event.get("id"), index)
            )
            expanded_timeline.append({**event, "id": event_id, "target": mapped_target})

    def mapped_output(call: dict, port_id: Any) -> dict:
        endpoint = _as_dict(call_outputs.get(call["node"].get("id"))).get(port_id)
        if endpoint is None:
            return failure(
                INVALID_GRAPH,
                f"Subgraph call {call['node'].get('id')} has no output port {port_id}.",
            )
        return ok(endpoint)

    for connection in graph_connections:
        source = connection.get("from")
        from_call = call_by_node_id.get(
            source.get("nodeId") if is_record(source) else None
        )
        forwarded = connection.get("from")
        if from_call is not None:
            mapped = mapped_output(
                from_call, source.get("portId") if is_record(source) else None,
            )
            if not mapped["ok"]:
                return mapped
            forwarded = mapped["value"]
        target = connection.get("to")
        to_call = call_by_node_id.get(target.get("nodeId") if is_record(target) else None)
        if to_call is None:
            expanded_connections.append(
                connection if forwarded is connection.get("from")
                else {**connection, "from": forwarded}
            )
            continue
        port = _find_port(
            to_call["definition"].get("inputs"),
            target.get("portId") if is_record(target) else None,
        )
        local_to_expanded = local_maps[to_call["node"].get("id")]
        targets = _as_list(port.get("targets")) if port else []
        for index, port_target in enumerate(targets):
            if not is_record(port_target):
                continue
            mapped_target = {
                "nodeId": local_to_expanded.get(port_target.get("nodeId")),
                "portId": port_target.get("portId"),
            }
            connection_id = (
                connection.get("id")
                if len(targets) == 1
                else subgraph_input_connection_id(
                    to_call["node"].get("id"), connection.get("id"), index,
                )
            )
            if len(targets) > 1 and connection_id in used_connection_ids:
                return failure(
                    INVALID_GRAPH,
                    f"Expanded connection {connection_id} collides with another connection.",
                )
            expanded_connections.append({
                "id": connection_id,
                "from": forwarded,
                "to": mapped_target,
            })

    expanded_output = graph.get("output")
    if expanded_output is not None and is_record(expanded_output):
        called = call_by_node_id.get(expanded_output.get("nodeId"))
        if called is not None:
            mapped = mapped_output(called, expanded_output.get("portId"))
            if not mapped["ok"]:
                return mapped
            expanded_output = mapped["value"]

    # M2-R-07b: execution preparation requires every mixer to have at least one
    # real source among its active lanes. Authoring keeps working (this block is
    # skipped when requireInputsConnected is false).
    if require_connected:
        reachable: set = set()
        if expanded_output is not None:
            incoming_by_node: Dict[Any, list] = {}
            for connection in expanded_connections:
                target = connection.get("to")
                target_node_id = target.get("nodeId") if is_record(target) else None
                incoming_by_node.setdefault(target_node_id, []).append(connection)
            pending = [expanded_output.get("nodeId")]
            while len(pending) > 0:
                current = pending.pop()
                if current in reachable:
                    continue
                reachable.add(current)
                for connection in incoming_by_node.get(current, []):
                    source = connection.get("from")
                    pending.append(source.get("nodeId") if is_record(source) else None)
        for expanded_node in expanded_nodes:
            if expanded_node.get("id") not in reachable:
                continue
            if (expanded_node.get("moduleId") != "anae.mixer"
                    or expanded_node.get("moduleVersion") != "0.1.0"):
                continue
            module = _module_definition(definitions, expanded_node)
            if module is None:
                continue
            active_ports = effective_input_ports(expanded_node, module)
            if not active_ports["ok"]:
                continue  # the graph validation below reports the bad input count
            active_port_ids = {port.get("id") for port in active_ports["value"]}
            has_source = any(
                is_record(connection.get("to"))
                and connection["to"].get("nodeId") == expanded_node.get("id")
                and connection["to"].get("portId") in active_port_ids
                for connection in expanded_connections
            )
            if has_source:
                continue
            origin = expanded_origins.get(expanded_node.get("id"))
            if origin is not None:
                related_inputs = [
                    port for port in _as_list(origin["call"]["definition"].get("inputs"))
                    if is_record(port) and any(
                        is_record(target)
                        and target.get("nodeId") == origin["localNode"].get("id")
                        and target.get("portId") in active_port_ids
                        for target in _as_list(port.get("targets"))
                    )
                ]
                related = (
                    "no external input reaches this mixer"
                    if len(related_inputs) == 0
                    else "input port(s) "
                    + ", ".join(_js_string(port.get("id")) for port in related_inputs)
                    + " are unconnected"
                )
                return failure(
                    INVALID_GRAPH,
                    f"Subgraph call {origin['call']['node'].get('id')} internal mixer "
                    f"{origin['localNode'].get('id')} has no connected audio source; "
                    f"{related} and the definition has no fixed internal source.",
                )
            return failure(
                INVALID_GRAPH,
                f"Mixer {expanded_node.get('id')} has no connected audio source in the "
                "prepared graph.",
            )

    expanded = {
        **graph,
        "nodes": expanded_nodes,
        "connections": expanded_connections,
        "timeline": expanded_timeline,
        "output": expanded_output,
    }
    validation = validate_graph(expanded, definitions)
    if not validation["ok"]:
        return validation

    sources: List[dict] = []
    sample_handles_map = sample_handles if isinstance(sample_handles, dict) else None
    for call in calls:
        flat = flattened.get(
            _definition_key(call["definition"].get("id"), call["definition"].get("version"))
        )
        if flat is None:
            continue
        for node in _as_list(call["definition"].get("nodes")):
            if not is_record(node):
                continue
            origin = flat["origins"].get(node.get("id"))
            if origin is None:
                continue
            sample_binding = (
                _find(
                    subgraph_sample_bindings(flat["definition"]),
                    lambda candidate: is_record(candidate)
                    and candidate.get("localNodeId") == node.get("id"),
                )
                if node.get("moduleId") == "anae.sample-player"
                else None
            )
            handle = None
            if sample_binding is not None and "assetId" in sample_binding:
                handle = (
                    sample_handles_map.get(subgraph_sample_handle_key(
                        origin["definitionId"], origin["definitionVersion"],
                        origin["localNodeId"],
                    ))
                    if sample_handles_map is not None else None
                )
            source = {
                "expandedNodeId": subgraph_node_id(call["node"].get("id"), node.get("id")),
                "definitionId": origin["definitionId"],
                "definitionVersion": origin["definitionVersion"],
                "instancePath": [call["node"].get("id"), *origin["instancePath"]],
                "localNodeId": origin["localNodeId"],
            }
            if sample_binding is not None:
                sample: Dict[str, Any] = {}
                if "assetId" in sample_binding:
                    sample["assetId"] = sample_binding["assetId"]
                if "name" in sample_binding:
                    sample["name"] = sample_binding["name"]
                if handle is not None:
                    sample["handle"] = handle
                source["sample"] = sample
            sources.append(source)
    max_expanded_nodes = _limit_value(limits, "maxExpandedNodes")
    if is_finite_number(max_expanded_nodes) and len(sources) > max_expanded_nodes:
        return failure(
            UNSUPPORTED_CAPABILITY,
            f"Expanded graph has {_js_string(len(sources))} nodes, above the "
            f"{_js_string(max_expanded_nodes)} node limit.",
        )
    return ok({"graph": expanded, "sources": sources})


def expand_subgraphs(
    graph: Any,
    catalog: Sequence[Any],
    definitions: Sequence[Any],
    options: Optional[dict] = None,
) -> dict:
    """Expand every subgraph call and return the expanded graph only.

    Kept as the compatibility entry point for callers that do not need instance
    sources. Returns ``Result[SoundGraph]``.
    """

    expanded = _expand_subgraphs_core(graph, catalog, definitions, options)
    if not expanded["ok"]:
        return expanded
    return ok(expanded["value"]["graph"])


def expand_subgraphs_with_sources(
    graph: Any,
    catalog: Sequence[Any],
    definitions: Sequence[Any],
    options: Optional[dict] = None,
) -> dict:
    """Same expansion plus a reverse lookup from expanded nodes to their origin.

    Returns ``Result[{"graph": SoundGraph, "sources": [...]}]``.
    """

    return _expand_subgraphs_core(graph, catalog, definitions, options)
