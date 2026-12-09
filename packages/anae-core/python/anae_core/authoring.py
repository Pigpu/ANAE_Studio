"""Port of ``packages/sdk/src/subgraph-authoring.ts``.

Pure authoring helpers for versioned subgraph definitions and call instances:
wrap a graph selection into a definition, declare definition edits, copy a
definition, plan an explicit call upgrade, and build a call node. Nothing here
mutates its inputs; every function returns an ordinary JSON-shaped value or a
contract ``Result``.

Dependency note (M2.5-04): the definition port functions
(``normalize_subgraph_definition``, ``subgraph_call_definition`` and
``validate_subgraph_definition``) are imported from ``anae_core/subgraph.py``,
the parallel port of ``packages/soundgraph/src/subgraph.ts``. That file is the
single implementation of definition normalization and validation; this module
never duplicates it.

JavaScript compatibility notes:

* ``JSON.stringify`` is mirrored with :func:`anae_core.jsjson.js_json_dumps` for
  the definition material (the deterministic content id), and for exact-edit
  comparisons downstream.
* ``Number`` printing inside messages mirrors ``String(number)`` through the
  shared ``jsjson.number_text`` helper.
* ``Math.imul``/``>>> 0`` hashing works on unsigned 32-bit values here; the low
  32 bits of every product are identical to JavaScript's signed interpretation.
* JS string order (``<``, ``Array.prototype.sort``) compares UTF-16 code units,
  so key sorting uses the UTF-16 big-endian byte image of the string.
"""

from __future__ import annotations

import copy
import re
from typing import Any, Dict, List, Optional, Sequence, Tuple

from .errors import (
    INVALID_GRAPH,
    INVALID_SCHEMA,
    LOCKED_SCOPE,
    NOT_FOUND,
    UNSUPPORTED_CAPABILITY,
    UNKNOWN_MODULE,
    failure,
    is_finite_number,
    is_record,
    ok,
)
from .jsjson import js_json_dumps, number_text
from .subgraph import (
    is_subgraph_module_id,
    normalize_subgraph_definition,
    subgraph_call_definition,
    subgraph_call_definitions,
    validate_subgraph_definition,
)
from .validation import validate_graph

ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
DEFINITION_PREFIX = "anae.subgraph."
CONTENT_ID_PATTERN = re.compile(r"^(?:[0-9a-f]{64}|local-[0-9a-f]{16,64})$")


# ---------------------------------------------------------------------------
# Shared JavaScript-compatibility helpers
# ---------------------------------------------------------------------------


def _utf16_units(text: str) -> List[int]:
    """UTF-16 code units of ``text``, matching ``charCodeAt``."""

    data = text.encode("utf-16-le", "surrogatepass")
    return [data[index] | (data[index + 1] << 8) for index in range(0, len(data), 2)]


def _utf16_key(text: str) -> bytes:
    """Sort key that compares like the JavaScript ``<`` string relation."""

    return text.encode("utf-16-be", "surrogatepass")


def _stable_hash(text: str) -> str:
    """Port of the module-local ``stableHash`` (two FNV-style 32-bit lanes)."""

    first = 2166136261
    second = 2166136261 ^ 0x9E3779B9
    for code in _utf16_units(text):
        first = ((first ^ code) * 16777619) & 0xFFFFFFFF
        second = ((second ^ code) * 2246822519) & 0xFFFFFFFF
    return f"{first:08x}{second:08x}"


def _js_string(value: Any) -> str:
    """``String(value)`` for the scalar values used inside diagnostics."""

    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, (int, float)):
        return number_text(value)
    if isinstance(value, str):
        return value
    return str(value)


def _js_property_string(mapping: dict, key: str) -> str:
    """``String(value[key])`` where an absent key is JavaScript ``undefined``."""

    if key not in mapping:
        return "undefined"
    return _js_string(mapping[key])


def _diagnostic(code: str, message: str, path: Optional[str] = None) -> dict:
    diagnostic: Dict[str, Any] = {"code": code, "message": message}
    if path is not None:
        diagnostic["path"] = path
    return diagnostic


def _is_sample_asset_id(value: Any) -> bool:
    return isinstance(value, str) and CONTENT_ID_PATTERN.fullmatch(value) is not None


# ---------------------------------------------------------------------------
# Module catalog helpers
# ---------------------------------------------------------------------------


def module_key(module_id: Any, version: Any) -> str:
    """``moduleKey``: the exact ``id@version`` key."""

    return f"{module_id}@{version}"


def definition_key(definition: dict) -> str:
    """``definitionKey``: the exact ``id@version`` key of one definition."""

    return module_key(definition.get("id"), definition.get("version"))


def clone(value: Any) -> Any:
    """``JSON.parse(JSON.stringify(value))`` for JSON-shaped values."""

    return copy.deepcopy(value)


def definition_call_modules(definitions: Sequence[dict]) -> List[dict]:
    """All call-site module descriptions for a definition catalog."""

    return subgraph_call_definitions(definitions)


def modules_with_definitions(modules: Sequence[dict], definitions: Sequence[dict]) -> List[dict]:
    """The registered modules plus one call description per exact definition version."""

    by_key: Dict[str, dict] = {}
    for definition in modules:
        by_key[module_key(definition.get("id"), definition.get("version"))] = definition
    for call in definition_call_modules(definitions):
        key = module_key(call.get("id"), call.get("version"))
        if key in by_key:
            continue
        by_key[key] = call
    return list(by_key.values())


def module_for(modules: Sequence[dict], module_id: Any, version: Any) -> Optional[dict]:
    """``moduleFor``: first registered definition with this exact identity."""

    for definition in modules:
        if definition.get("id") == module_id and definition.get("version") == version:
            return definition
    return None


def _endpoint_key(endpoint: dict) -> str:
    return f"{endpoint.get('nodeId')}\u0000{endpoint.get('portId')}"


def _boundary_port_id(direction: str, endpoint: dict) -> str:
    return f"{direction}-{_stable_hash(_endpoint_key(endpoint))}"


def _sorted_object_entries(mapping: dict) -> List[Tuple[Any, Any]]:
    """``Object.entries(map).sort(([left], [right]) => (left < right ? -1 : 1))``."""

    return sorted(mapping.items(), key=lambda item: _utf16_key(item[0]))


def _definition_material(definition: dict) -> str:
    """Canonical material without the id, used for a deterministic content id."""

    normalized = normalize_subgraph_definition(definition)
    material: Dict[str, Any] = {
        "schemaVersion": normalized.get("schemaVersion"),
        "version": normalized.get("version"),
        "description": normalized.get("description"),
        "inputs": [{
            "id": port.get("id"),
            "kind": port.get("kind"),
            "displayName": port.get("displayName") if port.get("displayName") is not None else "",
            "description": port.get("description") if port.get("description") is not None else "",
            "required": port.get("required"),
            "channels": port.get("channels"),
            "targets": [{"nodeId": target.get("nodeId"), "portId": target.get("portId")}
                        for target in port.get("targets") or []],
        } for port in normalized.get("inputs") or []],
        "outputs": [{
            "id": port.get("id"),
            "kind": port.get("kind"),
            "displayName": port.get("displayName") if port.get("displayName") is not None else "",
            "description": port.get("description") if port.get("description") is not None else "",
            "channels": port.get("channels"),
            "source": {"nodeId": (port.get("source") or {}).get("nodeId"),
                       "portId": (port.get("source") or {}).get("portId")},
        } for port in normalized.get("outputs") or []],
        "parameters": [{
            "id": parameter.get("id"),
            "description": parameter.get("description"),
            "unit": parameter.get("unit"),
            "minimum": parameter.get("minimum"),
            "maximum": parameter.get("maximum"),
            "default": parameter.get("default"),
            "automatable": parameter.get("automatable"),
            "targets": [{
                "nodeId": target.get("nodeId"),
                "parameterId": target.get("parameterId"),
                "kind": target.get("kind") if target.get("kind") is not None else "parameter",
                "scale": target.get("scale") if target.get("scale") is not None else 1,
                "offset": target.get("offset") if target.get("offset") is not None else 0,
            } for target in parameter.get("targets") or []],
        } for parameter in normalized.get("parameters") or []],
        "nodes": [{
            "id": node.get("id"),
            "moduleId": node.get("moduleId"),
            "moduleVersion": node.get("moduleVersion"),
            "parameters": {key: value for key, value in _sorted_object_entries(node.get("parameters") or {})},
            "envelopes": None if "envelopes" not in node else {
                key: [{"timeSeconds": point.get("timeSeconds"), "value": point.get("value")}
                      for point in points]
                for key, points in (node.get("envelopes") or {}).items()
            },
            "locked": node.get("locked") if node.get("locked") is not None else False,
        } for node in normalized.get("nodes") or []],
        "connections": [{
            "id": connection.get("id"),
            "from": {"nodeId": (connection.get("from") or {}).get("nodeId"),
                     "portId": (connection.get("from") or {}).get("portId")},
            "to": {"nodeId": (connection.get("to") or {}).get("nodeId"),
                   "portId": (connection.get("to") or {}).get("portId")},
        } for connection in normalized.get("connections") or []],
        "samples": [{
            "localNodeId": sample.get("localNodeId"),
            "assetId": sample.get("assetId"),
            "name": sample.get("name") if sample.get("name") is not None else "",
        } for sample in (normalized.get("samples") or [])],
    }
    return js_json_dumps(material)


def derived_definition_id(definition: dict) -> str:
    """Deterministic definition id for a caller that does not choose one."""

    return f"{DEFINITION_PREFIX}user-{_stable_hash(_definition_material(definition))}"


def derive_public_parameters(nodes: Sequence[dict], modules: Sequence[dict]) -> List[dict]:
    """Auto public controls: the first two automatable finite parameters of the selection."""

    parameters: List[dict] = []
    used: set = set()
    for node in nodes:
        module = module_for(modules, node.get("moduleId"), node.get("moduleVersion"))
        if module is None:
            continue
        node_parameters = node.get("parameters") or {}
        for parameter in module.get("parameters") or []:
            if parameter.get("automatable") is not True:
                continue
            if parameter.get("id") in ("sampleId", "inputs"):
                continue
            minimum = parameter.get("minimum")
            maximum = parameter.get("maximum")
            if not is_finite_number(minimum) or not is_finite_number(maximum):
                continue
            value = node_parameters.get(parameter.get("id"))
            if value is None:
                value = parameter.get("default")
            if not is_finite_number(value) or value < minimum or value > maximum:
                continue
            parameter_id = parameter.get("id")
            if parameter_id in used:
                parameter_id = f"{_sanitize_id_part(node.get('id'), 24)}_{parameter.get('id')}"
            if parameter_id in used:
                continue
            used.add(parameter_id)
            derived: Dict[str, Any] = {
                "id": parameter_id,
                "description": f"{node.get('id')}.{parameter.get('id')}",
            }
            if "unit" in parameter:
                derived["unit"] = parameter["unit"]
            derived.update({
                "minimum": minimum,
                "maximum": maximum,
                "default": value,
                "automatable": True,
                "targets": [{
                    "nodeId": node.get("id"),
                    "parameterId": parameter.get("id"),
                    "kind": "parameter",
                    "offset": 0,
                    "scale": 1,
                }],
            })
            parameters.append(derived)
            if len(parameters) >= 2:
                return parameters
    return parameters


def _sanitize_id_part(value: Any, maximum: int = 40) -> str:
    """``sanitizeIdPart``: keep ``[A-Za-z0-9._-]``, drop leading non-alphanumerics."""

    safe = re.sub(r"[^A-Za-z0-9._-]", "_", value if isinstance(value, str) else str(value))
    safe = re.sub(r"^[^A-Za-z0-9]+", "", safe)
    return ("x" if len(safe) == 0 else safe)[:maximum]


def _boundary_kind(node: Optional[dict], all_modules: Sequence[dict], endpoint: dict) -> dict:
    """``boundaryKind``: the external port kind of one boundary endpoint."""

    module = None if node is None else module_for(all_modules, node.get("moduleId"), node.get("moduleVersion"))
    port = None
    if module is not None:
        port = next((item for item in module.get("outputs") or []
                     if item.get("id") == endpoint.get("portId")), None)
    if port is None:
        return {"endpoint": endpoint, "targets": [], "kind": "audio"}
    group: Dict[str, Any] = {"endpoint": endpoint, "targets": [], "kind": port.get("kind")}
    if "channels" in port:
        group["channels"] = port["channels"]
    return group


# ---------------------------------------------------------------------------
# Selection wrap
# ---------------------------------------------------------------------------


def _validate_sound_graph(graph: dict, definitions: Sequence[dict]) -> dict:
    """``validateSoundGraph``: same checks as ``validateGraphWithOrder``."""

    result = validate_graph(graph, definitions)
    return ok(None) if result["ok"] else result


def wrap_selection(
    graph: dict,
    selected_ids: Sequence[Any],
    modules: Sequence[dict],
    options: dict,
) -> dict:
    """Wrap a graph selection into reusable exact-version definition and host rewrite."""

    if not isinstance(selected_ids, (list, tuple)) or len(selected_ids) == 0:
        return failure(INVALID_GRAPH, "Wrap needs a non-empty node selection.")
    version = options.get("version")
    if not isinstance(version, str) or len(version) == 0:
        return failure(INVALID_SCHEMA, "Wrap needs a definition version.")
    selected: List[Any] = []
    selected_set: set = set()
    for node_id in selected_ids:
        if not isinstance(node_id, str) or len(node_id) == 0:
            return failure(INVALID_GRAPH, "Selection contains an invalid node id.")
        if node_id in selected_set:
            return failure(INVALID_GRAPH, f"Selection repeats node {node_id}.")
        selected_set.add(node_id)
        selected.append(node_id)

    old_definitions = options.get("definitions")
    if old_definitions is None:
        old_definitions = []
    all_modules = modules_with_definitions(modules, old_definitions)
    node_by_id = {node.get("id"): node for node in graph.get("nodes") or []}
    layer_ids: set = set()
    internal_nodes: List[dict] = []
    sample_nodes: List[dict] = []
    selected_layer_id: Optional[Any] = None
    for node_id in selected:
        node = node_by_id.get(node_id)
        if node is None:
            return failure(INVALID_GRAPH, f"Selected node {node_id} is not in the graph.", f"graph.nodes.{node_id}")
        if node.get("locked") is True:
            return failure(
                LOCKED_SCOPE,
                f"Selected node {node_id} is locked; unlock it before wrapping so the lock scope is "
                "not silently changed.",
                f"graph.nodes.{node_id}.locked",
            )
        module = module_for(all_modules, node.get("moduleId"), node.get("moduleVersion"))
        if module is None:
            return failure(
                UNKNOWN_MODULE,
                f"Selected node {node_id} uses unregistered module "
                f"{node.get('moduleId')}@{node.get('moduleVersion')}.",
                f"graph.nodes.{node_id}",
            )
        if node.get("moduleId") == "anae.sample-player":
            sample_nodes.append(node)
        if node.get("layerId") is not None:
            layer_ids.add(node.get("layerId"))
            if selected_layer_id is None:
                selected_layer_id = node.get("layerId")
        rest = clone(node)
        rest.pop("layerId", None)
        internal_nodes.append(rest)
    if len(layer_ids) > 1:
        return failure(
            INVALID_GRAPH,
            "The selection spans several sound layers; a definition keeps one internal layer set.",
        )

    schema_version = options.get("schemaVersion")
    if schema_version is None:
        schema_version = "0.3.0" if len(sample_nodes) > 0 else "0.2.0"
    if len(sample_nodes) > 0 and schema_version != "0.3.0":
        return failure(INVALID_GRAPH, "A selection with sample players needs definition schemaVersion 0.3.0.")
    samples: List[dict] = []
    sample_bindings = options.get("sampleBindings")
    for node in sample_nodes:
        asset_id = None if sample_bindings is None else sample_bindings.get(node.get("id"))
        if asset_id is None:
            return failure(
                INVALID_GRAPH,
                f"Selected sample player {node.get('id')} has no content asset id; pass "
                f"sampleBindings.{node.get('id')} so the definition can carry its material.",
                f"sampleBindings.{node.get('id')}",
            )
        if not _is_sample_asset_id(asset_id):
            return failure(
                INVALID_SCHEMA,
                f"sampleBindings.{node.get('id')} is not a content identity.",
                f"sampleBindings.{node.get('id')}",
            )
        samples.append({"localNodeId": node.get("id"), "assetId": asset_id})

    incoming_groups: Dict[str, dict] = {}
    outgoing_groups: Dict[str, dict] = {}
    internal_connections: List[dict] = []
    for connection in graph.get("connections") or []:
        source = connection.get("from") or {}
        target = connection.get("to") or {}
        from_selected = source.get("nodeId") in selected_set
        to_selected = target.get("nodeId") in selected_set
        if from_selected and to_selected:
            internal_connections.append(clone(connection))
            continue
        if to_selected:
            key = _endpoint_key(source)
            if key not in incoming_groups:
                incoming_groups[key] = _boundary_kind(
                    node_by_id.get(source.get("nodeId")), all_modules, source)
            incoming_groups[key]["targets"].append(target)
            continue
        if from_selected:
            key = _endpoint_key(source)
            if key not in outgoing_groups:
                outgoing_groups[key] = _boundary_kind(
                    node_by_id.get(source.get("nodeId")), all_modules, source)
            outgoing_groups[key]["targets"].append(target)
    output = graph.get("output")
    if output is not None and output.get("nodeId") in selected_set:
        key = _endpoint_key(output)
        if key not in outgoing_groups:
            outgoing_groups[key] = _boundary_kind(node_by_id.get(output.get("nodeId")), all_modules, output)

    inputs = []
    for group in incoming_groups.values():
        endpoint = group["endpoint"]
        port: Dict[str, Any] = {
            "id": _boundary_port_id("in", endpoint),
            "kind": group["kind"],
            "displayName": f"{endpoint.get('nodeId')}.{endpoint.get('portId')}",
        }
        if group["kind"] != "audio":
            port["required"] = False
        if "channels" in group:
            port["channels"] = group["channels"]
        port["targets"] = [{"nodeId": target.get("nodeId"), "portId": target.get("portId")}
                           for target in group["targets"]]
        inputs.append(port)
    outputs = []
    for group in outgoing_groups.values():
        endpoint = group["endpoint"]
        port = {
            "id": _boundary_port_id("out", endpoint),
            "kind": group["kind"],
            "displayName": f"{endpoint.get('nodeId')}.{endpoint.get('portId')}",
        }
        if "channels" in group:
            port["channels"] = group["channels"]
        port["source"] = {"nodeId": endpoint.get("nodeId"), "portId": endpoint.get("portId")}
        outputs.append(port)

    description_option = options.get("description")
    description = (description_option if description_option is not None else
                   f"Wrapped from {len(internal_nodes)} node{'' if len(internal_nodes) == 1 else 's'}")
    parameters_option = options.get("parameters")
    parameters = (clone(parameters_option) if parameters_option is not None
                  else derive_public_parameters(internal_nodes, all_modules))
    body: Dict[str, Any] = {
        "schemaVersion": schema_version,
        "version": version,
        "description": description,
        "inputs": inputs,
        "outputs": outputs,
        "parameters": parameters,
        "nodes": internal_nodes,
        "connections": internal_connections,
    }
    if len(samples) > 0:
        body["samples"] = samples
    explicit_id = options.get("id")
    explicit_id = explicit_id.strip() if isinstance(explicit_id, str) else ""
    if len(explicit_id) > 0:
        definition_id = explicit_id
    else:
        definition_id = derived_definition_id({**body, "id": ""})
    if ID_PATTERN.fullmatch(definition_id) is None or not is_subgraph_module_id(definition_id):
        return failure(
            INVALID_SCHEMA,
            f"Definition id {definition_id} is not an anae.subgraph.* identifier.",
            "id",
        )
    definition = {**body, "id": definition_id}
    if any(item.get("id") == definition_id and item.get("version") == version
           for item in old_definitions):
        return failure(
            INVALID_GRAPH,
            f"Subgraph definition {definition_id}@{version} already exists; copy it to a new "
            "version instead of replacing it.",
            "subgraphDefinitions",
        )
    for event in graph.get("timeline") or []:
        target = (event.get("target") if event.get("type") == "trigger"
                  else {"nodeId": event.get("nodeId"), "portId": ""})
        if is_record(target) and target.get("nodeId") in selected_set:
            return failure(
                UNSUPPORTED_CAPABILITY,
                f"Timeline event {event.get('id')} targets selected node {target.get('nodeId')}; keep "
                "timeline events in the host graph or remove them before wrapping.",
                f"graph.timeline.{event.get('id')}",
            )
    validation = validate_subgraph_definition(definition, all_modules, [*old_definitions, definition])
    if not validation["ok"]:
        return validation

    call_layer_option = options.get("callLayerId")
    call_layer_id = call_layer_option if call_layer_option is not None else selected_layer_id
    requested_call_id = options.get("callNodeId")
    requested_call_id = requested_call_id.strip() if isinstance(requested_call_id, str) else ""
    call_node_id = (requested_call_id if len(requested_call_id) > 0
                    else f"call-{_stable_hash(f'{definition_id}@{version}')}")
    if ID_PATTERN.fullmatch(call_node_id) is None:
        return failure(
            INVALID_SCHEMA,
            f"Call node id {call_node_id} is not a legal identifier.",
            "callNodeId",
        )
    if call_node_id in node_by_id and call_node_id not in selected_set:
        return failure(
            INVALID_GRAPH,
            f"Call node id {call_node_id} already exists in the graph.",
            f"graph.nodes.{call_node_id}",
        )
    call_node: Dict[str, Any] = {
        "id": call_node_id,
        "moduleId": definition_id,
        "moduleVersion": version,
    }
    if call_layer_id is not None:
        call_node["layerId"] = call_layer_id
    call_node["parameters"] = {parameter.get("id"): parameter.get("default") for parameter in parameters}

    input_port_by_source: Dict[str, Any] = {}
    for index, group in enumerate(incoming_groups.values()):
        input_port_by_source[_endpoint_key(group["endpoint"])] = inputs[index]["id"]
    output_port_by_source: Dict[str, Any] = {}
    for index, group in enumerate(outgoing_groups.values()):
        output_port_by_source[_endpoint_key(group["endpoint"])] = outputs[index]["id"]
    rewritten_connections: List[dict] = []
    connected_input_sources: set = set()
    for connection in graph.get("connections") or []:
        source = connection.get("from") or {}
        target = connection.get("to") or {}
        from_selected = source.get("nodeId") in selected_set
        to_selected = target.get("nodeId") in selected_set
        if from_selected and to_selected:
            continue
        if from_selected:
            port_id = output_port_by_source.get(_endpoint_key(source))
            if port_id is None:
                continue
            rewritten_connections.append({
                "id": connection.get("id"),
                "from": {"nodeId": call_node_id, "portId": port_id},
                "to": clone(target),
            })
            continue
        if to_selected:
            source_key = _endpoint_key(source)
            port_id = input_port_by_source.get(source_key)
            if port_id is None:
                continue
            if source_key in connected_input_sources:
                continue
            connected_input_sources.add(source_key)
            rewritten_connections.append({
                "id": connection.get("id"),
                "from": clone(source),
                "to": {"nodeId": call_node_id, "portId": port_id},
            })
            continue
        rewritten_connections.append(clone(connection))

    rewritten_output = output
    if output is not None and output.get("nodeId") in selected_set:
        port_id = output_port_by_source.get(_endpoint_key(output))
        if port_id is None:
            return failure(
                INVALID_GRAPH,
                "The host output endpoint could not be mapped to a definition output port.",
                "graph.output",
            )
        rewritten_output = {"nodeId": call_node_id, "portId": port_id}

    host_graph = {
        **graph,
        "nodes": [node for node in graph.get("nodes") or [] if node.get("id") not in selected_set] + [call_node],
        "connections": rewritten_connections,
        "output": rewritten_output,
    }
    host_validation = _validate_sound_graph(
        host_graph, modules_with_definitions(modules, [*old_definitions, definition]))
    if not host_validation["ok"]:
        return host_validation

    operations: List[dict] = []
    removed_connection_ids: set = set()
    for connection in graph.get("connections") or []:
        source = connection.get("from") or {}
        target = connection.get("to") or {}
        if source.get("nodeId") not in selected_set and target.get("nodeId") not in selected_set:
            continue
        if connection.get("id") in removed_connection_ids:
            continue
        operations.append({"type": "connection.remove", "connectionId": connection.get("id")})
        removed_connection_ids.add(connection.get("id"))
    for node_id in selected:
        operations.append({"type": "node.remove", "nodeId": node_id})
    operations.append({"type": "node.add", "node": clone(call_node)})
    added_connection_ids: set = set()
    for connection in rewritten_connections:
        if connection.get("id") in added_connection_ids or connection.get("id") not in removed_connection_ids:
            continue
        operations.append({"type": "connection.add", "connection": clone(connection)})
        added_connection_ids.add(connection.get("id"))
    if js_json_dumps(rewritten_output) != js_json_dumps(output):
        operations.append({"type": "output.set", "output": rewritten_output})

    rewrite = options.get("rewriteHost") is not False
    return ok({
        "definition": clone(definition),
        "hostGraph": clone(host_graph) if rewrite else clone(graph),
        "callNodeId": call_node_id,
        "operations": operations if rewrite else [],
    })


# ---------------------------------------------------------------------------
# Definition edits
# ---------------------------------------------------------------------------


def is_metadata_definition_edit(edit: dict) -> bool:
    """Whether one edit only changes presentation metadata and may keep a version."""

    return edit.get("type") in ("description.set", "port.displayName.set", "port.description.set")


def definition_edits_are_structural(edits: Sequence[dict]) -> bool:
    """True when the edits change execution-relevant definition content."""

    return any(not is_metadata_definition_edit(edit) for edit in edits)


def _require_port(draft: dict, direction: str, port_id: Any) -> Optional[dict]:
    ports = draft.get("inputs") if direction == "input" else draft.get("outputs")
    return next((port for port in ports or [] if port.get("id") == port_id), None)


def edit_subgraph_definition(
    definition: dict,
    edits: Sequence[dict],
    modules: Optional[Sequence[dict]] = None,
    catalog: Optional[Sequence[dict]] = None,
) -> dict:
    """Apply declaration edits to one definition and validate the result."""

    source = definition
    if definition.get("schemaVersion") == "0.1.0":
        if not all(edit.get("type") == "description.set" for edit in edits):
            return failure(
                UNSUPPORTED_CAPABILITY,
                f"Subgraph definition {definition_key(definition)} is the frozen 0.1.0 shape; only "
                "description text may be edited in place (port display text or structure need an "
                "explicit 0.2.0 version).",
            )
        source = normalize_subgraph_definition(definition)
    if len(edits) == 0:
        return failure(INVALID_GRAPH, "A definition edit needs at least one operation.")
    draft = clone(source)
    for edit in edits:
        edit_type = edit.get("type")
        if edit_type == "description.set":
            draft["description"] = edit.get("description")
            continue
        if edit_type in ("port.displayName.set", "port.description.set"):
            direction = edit.get("direction")
            port = _require_port(draft, direction, edit.get("portId"))
            if port is None:
                return failure(
                    NOT_FOUND,
                    f"Definition {definition_key(definition)} has no {direction} port {edit.get('portId')}.",
                )
            key = "displayName" if edit_type == "port.displayName.set" else "description"
            field = "inputs" if direction == "input" else "outputs"
            updated_ports = []
            for item in draft[field]:
                if item.get("id") != edit.get("portId"):
                    updated_ports.append(item)
                    continue
                updated = dict(item)
                if key in edit:
                    updated[key] = edit[key]
                else:
                    updated.pop(key, None)
                updated_ports.append(updated)
            draft[field] = updated_ports
            continue
        if edit_type == "port.required.set":
            port = next((item for item in draft.get("inputs") or []
                         if item.get("id") == edit.get("portId")), None)
            if port is None:
                return failure(
                    NOT_FOUND,
                    f"Definition {definition_key(definition)} has no input port {edit.get('portId')}.",
                )
            if port.get("kind") != "audio" and edit.get("required"):
                return failure(
                    INVALID_GRAPH,
                    f"Definition {definition_key(definition)} input {edit.get('portId')} is "
                    f"{port.get('kind')}; only audio inputs can be required.",
                )
            draft["inputs"] = [
                ({**item, "required": edit.get("required")} if item.get("id") == edit.get("portId") else item)
                for item in draft["inputs"]
            ]
            continue
        if edit_type == "input.targets.set":
            port = next((item for item in draft.get("inputs") or []
                         if item.get("id") == edit.get("portId")), None)
            if port is None:
                return failure(
                    NOT_FOUND,
                    f"Definition {definition_key(definition)} has no input port {edit.get('portId')}.",
                )
            targets = [{"nodeId": target.get("nodeId"), "portId": target.get("portId")}
                       for target in edit.get("targets") or []]
            draft["inputs"] = [
                ({**item, "targets": clone(targets)} if item.get("id") == edit.get("portId") else item)
                for item in draft["inputs"]
            ]
            continue
        if edit_type == "output.source.set":
            port = next((item for item in draft.get("outputs") or []
                         if item.get("id") == edit.get("portId")), None)
            if port is None:
                return failure(
                    NOT_FOUND,
                    f"Definition {definition_key(definition)} has no output port {edit.get('portId')}.",
                )
            source_endpoint = edit.get("source") or {}
            draft["outputs"] = [
                ({**item, "source": {"nodeId": source_endpoint.get("nodeId"),
                                     "portId": source_endpoint.get("portId")}}
                 if item.get("id") == edit.get("portId") else item)
                for item in draft["outputs"]
            ]
            continue
        if edit_type == "port.add":
            port = edit.get("port") or {}
            if (any(item.get("id") == port.get("id") for item in draft.get("inputs") or [])
                    or any(item.get("id") == port.get("id") for item in draft.get("outputs") or [])):
                return failure(
                    INVALID_GRAPH,
                    f"Port {port.get('id')} already exists in {definition_key(definition)}.",
                )
            if edit.get("direction") == "input":
                draft["inputs"] = [*(draft.get("inputs") or []), clone(port)]
            else:
                draft["outputs"] = [*(draft.get("outputs") or []), clone(port)]
            continue
        if edit_type == "port.remove":
            direction = edit.get("direction")
            field = "inputs" if direction == "input" else "outputs"
            exists = any(item.get("id") == edit.get("portId") for item in draft.get(field) or [])
            if not exists:
                return failure(
                    NOT_FOUND,
                    f"Definition {definition_key(definition)} has no {direction} port {edit.get('portId')}.",
                    f"subgraphDefinitions.{definition_key(definition)}.{direction}s.{edit.get('portId')}",
                )
            draft[field] = [item for item in draft[field] if item.get("id") != edit.get("portId")]
            continue
        if edit_type == "parameter.add":
            parameter = edit.get("parameter") or {}
            if any(item.get("id") == parameter.get("id") for item in draft.get("parameters") or []):
                return failure(
                    INVALID_GRAPH,
                    f"Public parameter {parameter.get('id')} already exists in {definition_key(definition)}.",
                )
            draft["parameters"] = [*(draft.get("parameters") or []), clone(parameter)]
            continue
        if edit_type == "parameter.update":
            parameter = edit.get("parameter") or {}
            if not any(item.get("id") == parameter.get("id") for item in draft.get("parameters") or []):
                return failure(
                    NOT_FOUND,
                    f"Definition {definition_key(definition)} has no public parameter {parameter.get('id')}.",
                )
            draft["parameters"] = [
                (clone(parameter) if item.get("id") == parameter.get("id") else item)
                for item in draft["parameters"]
            ]
            continue
        if edit_type == "parameter.remove":
            if not any(item.get("id") == edit.get("parameterId")
                       for item in draft.get("parameters") or []):
                return failure(
                    NOT_FOUND,
                    f"Definition {definition_key(definition)} has no public parameter "
                    f"{edit.get('parameterId')}.",
                )
            draft["parameters"] = [item for item in draft["parameters"]
                                   if item.get("id") != edit.get("parameterId")]
            continue
        if edit_type == "sample.set":
            if draft.get("schemaVersion") != "0.3.0":
                return failure(
                    INVALID_SCHEMA,
                    f"Definition {definition_key(definition)} needs schemaVersion 0.3.0 for internal samples.",
                )
            sample = edit.get("sample") or {}
            existing = draft.get("samples")
            existing = existing if existing is not None else []
            if any(item.get("localNodeId") == sample.get("localNodeId") for item in existing):
                draft["samples"] = [
                    (clone(sample) if item.get("localNodeId") == sample.get("localNodeId") else item)
                    for item in existing
                ]
            else:
                draft["samples"] = [*existing, clone(sample)]
            continue
        if edit_type == "sample.remove":
            remaining = [item for item in draft.get("samples") or []
                         if item.get("localNodeId") != edit.get("localNodeId")]
            if len(remaining) == 0:
                draft.pop("samples", None)
            else:
                draft["samples"] = remaining
            continue
        return failure(
            UNSUPPORTED_CAPABILITY,
            f"Unsupported definition edit {_js_property_string(edit, 'type')}.",
        )
    edited = draft
    all_modules = (None if modules is None
                   else modules_with_definitions(modules, catalog if catalog is not None else []))
    validation = validate_subgraph_definition(
        edited, all_modules, None if catalog is None else [*catalog])
    return ok(clone(edited)) if validation["ok"] else validation


def copy_subgraph_definition(definition: dict, options: dict) -> dict:
    """Copy a definition under a new identity; the body (and samples) is preserved."""

    version = options.get("version")
    if not isinstance(version, str) or len(version) == 0:
        return failure(INVALID_SCHEMA, "A copied definition needs a version.")
    copy_id = options.get("id")
    copy_id = copy_id.strip() if isinstance(copy_id, str) else None
    if copy_id is None:
        copy_id = definition.get("id")
    if ID_PATTERN.fullmatch(copy_id) is None or not is_subgraph_module_id(copy_id):
        return failure(
            INVALID_SCHEMA,
            f"Copied definition id {copy_id} is not an anae.subgraph.* identifier.",
        )
    if copy_id == definition.get("id") and version == definition.get("version"):
        return failure(
            INVALID_GRAPH,
            f"Copying {definition_key(definition)} would keep the same exact identity.",
        )
    copy_value = clone(definition)
    copy_value["id"] = copy_id
    copy_value["version"] = version
    if options.get("description") is not None:
        copy_value["description"] = options.get("description")
    validation = validate_subgraph_definition(copy_value)
    return ok(copy_value) if validation["ok"] else validation


# ---------------------------------------------------------------------------
# Explicit definition upgrade
# ---------------------------------------------------------------------------


def _port_delta(source: dict, target: dict) -> List[str]:
    """Breaking port differences from ``source`` to ``target``."""

    problems: List[str] = []
    for port in source.get("inputs") or []:
        next_port = next((item for item in target.get("inputs") or []
                          if item.get("id") == port.get("id")), None)
        if next_port is None:
            problems.append(f"input port {port.get('id')} was removed")
        elif next_port.get("kind") != port.get("kind"):
            problems.append(
                f"input port {port.get('id')} changed kind {port.get('kind')} -> {next_port.get('kind')}")
    for port in source.get("outputs") or []:
        next_port = next((item for item in target.get("outputs") or []
                          if item.get("id") == port.get("id")), None)
        if next_port is None:
            problems.append(f"output port {port.get('id')} was removed")
        elif next_port.get("kind") != port.get("kind"):
            problems.append(
                f"output port {port.get('id')} changed kind {port.get('kind')} -> {next_port.get('kind')}")
    return problems


def _upgrade_call_operations(
    graph: dict,
    next_definition: dict,
    affected: Sequence[dict],
    options: dict,
) -> dict:
    """Graph operations that rewrite the affected calls onto the new version."""

    affected_ids = {call.get("id") for call in affected}
    operations: List[dict] = []
    removed_connections: set = set()
    for connection in graph.get("connections") or []:
        source = connection.get("from") or {}
        target = connection.get("to") or {}
        if source.get("nodeId") not in affected_ids and target.get("nodeId") not in affected_ids:
            continue
        if connection.get("id") in removed_connections:
            continue
        operations.append({"type": "connection.remove", "connectionId": connection.get("id")})
        removed_connections.add(connection.get("id"))
    removed_events: set = set()
    for event in graph.get("timeline") or []:
        target = (event.get("target") or {}).get("nodeId") if event.get("type") == "trigger" else event.get("nodeId")
        if target not in affected_ids or event.get("id") in removed_events:
            continue
        operations.append({"type": "timeline.remove", "eventId": event.get("id")})
        removed_events.add(event.get("id"))
    for call in affected:
        operations.append({"type": "node.remove", "nodeId": call.get("id")})
    parameter_values = options.get("parameterValues")
    next_parameters = next_definition.get("parameters") or []
    for call in affected:
        overrides = None if parameter_values is None else parameter_values.get(call.get("id"))
        parameters: Dict[Any, Any] = {}
        call_parameters = call.get("parameters") or {}
        for parameter in next_parameters:
            parameter_id = parameter.get("id")
            if overrides is not None and overrides.get(parameter_id) is not None:
                value = overrides.get(parameter_id)
            elif call_parameters.get(parameter_id) is not None:
                value = call_parameters.get(parameter_id)
            else:
                value = parameter.get("default")
            parameters[parameter_id] = value
        envelopes: Optional[Dict[Any, Any]] = None
        if "envelopes" in call:
            envelopes = {
                key: points for key, points in (call.get("envelopes") or {}).items()
                if any(parameter.get("id") == key for parameter in next_parameters)
            }
        node: Dict[str, Any] = {
            "id": call.get("id"),
            "moduleId": next_definition.get("id"),
            "moduleVersion": next_definition.get("version"),
        }
        if call.get("layerId") is not None:
            node["layerId"] = call.get("layerId")
        node["parameters"] = parameters
        if envelopes is not None and len(envelopes) > 0:
            node["envelopes"] = envelopes
        if call.get("locked") is True:
            node["locked"] = True
        operations.append({"type": "node.add", "node": node})
    for connection in graph.get("connections") or []:
        if connection.get("id") not in removed_connections:
            continue
        source = connection.get("from") or {}
        target = connection.get("to") or {}
        if source.get("nodeId") in affected_ids and not any(
            port.get("id") == source.get("portId") for port in next_definition.get("outputs") or []
        ):
            continue
        if target.get("nodeId") in affected_ids and not any(
            port.get("id") == target.get("portId") for port in next_definition.get("inputs") or []
        ):
            continue
        operations.append({"type": "connection.add", "connection": clone(connection)})
    for event in graph.get("timeline") or []:
        if event.get("id") not in removed_events:
            continue
        operations.append({"type": "timeline.add", "event": clone(event)})
    output = graph.get("output")
    if output is not None and output.get("nodeId") in affected_ids:
        operations.append({"type": "output.set", "output": clone(output)})
    return ok(operations)


def plan_definition_upgrade(
    graph: dict,
    definitions: Sequence[dict],
    modules: Sequence[dict],
    to_definition: dict,
    options: Optional[dict] = None,
) -> dict:
    """Answer "what would changing this definition version do to existing calls?"."""

    options = options or {}
    next_definition = normalize_subgraph_definition(to_definition)
    from_version = options.get("fromVersion")
    if from_version is None:
        candidates = {
            definition.get("version") for definition in definitions
            if definition.get("id") == next_definition.get("id")
            and definition.get("version") != next_definition.get("version")
        }
        ordered_versions = sorted(candidates, key=_utf16_key)
        from_version = ordered_versions[-1] if len(ordered_versions) > 0 else None
    if from_version is None:
        return failure(
            NOT_FOUND,
            f"No earlier definition version of {next_definition.get('id')} exists; "
            "there is no instance to upgrade.",
            "subgraphDefinitions",
        )
    from_definition = next(
        (definition for definition in definitions
         if definition.get("id") == next_definition.get("id")
         and definition.get("version") == from_version), None)
    if from_definition is None:
        return failure(
            NOT_FOUND,
            f"Definition {next_definition.get('id')}@{from_version} is not in the catalog.",
            "subgraphDefinitions",
        )
    from_normalized = normalize_subgraph_definition(from_definition)
    call_node_ids = options.get("callNodeIds")
    affected = [
        node for node in graph.get("nodes") or []
        if node.get("moduleId") == next_definition.get("id")
        and node.get("moduleVersion") == from_version
        and (call_node_ids is None or node.get("id") in call_node_ids)
    ]
    breaking: List[dict] = []
    warnings: List[dict] = []
    for problem in _port_delta(from_normalized, next_definition):
        message = (f"Definition {next_definition.get('id')}@{next_definition.get('version')} is not "
                   f"connection-compatible with @{from_version}: {problem}.")
        diagnostic = _diagnostic(
            INVALID_GRAPH, message,
            f"subgraphDefinitions.{next_definition.get('id')}@{next_definition.get('version')}")
        if len(affected) == 0:
            warnings.append(diagnostic)
        else:
            breaking.append(diagnostic)
    next_parameter_ids = {parameter.get("id") for parameter in next_definition.get("parameters") or []}
    parameter_values = options.get("parameterValues")
    for call in affected:
        call_id = call.get("id")
        if call.get("locked") is True:
            breaking.append(_diagnostic(
                LOCKED_SCOPE,
                f"Call {call_id} is locked; unlock it before switching its definition version.",
                f"graph.nodes.{call_id}.locked",
            ))
        for key in (call.get("parameters") or {}).keys():
            if key not in next_parameter_ids:
                breaking.append(_diagnostic(
                    INVALID_GRAPH,
                    f"Call {call_id} stores public parameter {key}, which "
                    f"{next_definition.get('id')}@{next_definition.get('version')} no longer declares.",
                    f"graph.nodes.{call_id}.parameters.{key}",
                ))
        for key in (call.get("envelopes") or {}).keys():
            if key not in next_parameter_ids:
                breaking.append(_diagnostic(
                    INVALID_GRAPH,
                    f"Call {call_id} automates public parameter {key}, which "
                    f"{next_definition.get('id')}@{next_definition.get('version')} no longer declares.",
                    f"graph.nodes.{call_id}.envelopes.{key}",
                ))
        overrides = None if parameter_values is None else parameter_values.get(call_id)
        call_parameters = call.get("parameters") or {}
        for parameter in next_definition.get("parameters") or []:
            parameter_id = parameter.get("id")
            if overrides is not None and overrides.get(parameter_id) is not None:
                value = overrides.get(parameter_id)
            elif call_parameters.get(parameter_id) is not None:
                value = call_parameters.get(parameter_id)
            else:
                value = parameter.get("default")
            minimum = parameter.get("minimum")
            maximum = parameter.get("maximum")
            if (not is_finite_number(value) or not is_finite_number(minimum)
                    or not is_finite_number(maximum) or value < minimum or value > maximum):
                breaking.append(_diagnostic(
                    INVALID_GRAPH,
                    f"Call {call_id} public parameter {parameter_id} value {_js_string(value)} is "
                    f"outside the new range {_js_string(minimum)}\u2013{_js_string(maximum)}.",
                    f"graph.nodes.{call_id}.parameters.{parameter_id}",
                ))
        previous_inputs = {port.get("id") for port in from_normalized.get("inputs") or []}
        for port in next_definition.get("inputs") or []:
            if port.get("required") is False or port.get("id") in previous_inputs:
                continue
            connected = any(
                (connection.get("to") or {}).get("nodeId") == call_id
                and (connection.get("to") or {}).get("portId") == port.get("id")
                for connection in graph.get("connections") or []
            )
            if not connected:
                warnings.append(_diagnostic(
                    INVALID_GRAPH,
                    f"Call {call_id} has no connection to the newly required input {port.get('id')}; "
                    "execution preparation will reject it.",
                    f"graph.nodes.{call_id}",
                ))
    to_ref = {"id": next_definition.get("id"), "version": next_definition.get("version")}
    from_ref = {"id": next_definition.get("id"), "version": from_version}
    if len(breaking) > 0:
        return ok({
            "impact": {
                "from": from_ref,
                "to": to_ref,
                "affectedCallNodeIds": [node.get("id") for node in affected],
                "breaking": breaking,
                "warnings": warnings,
                "operations": [],
            },
            "operations": [],
        })
    operations = _upgrade_call_operations(graph, next_definition, affected, options)
    if not operations["ok"]:
        return operations
    return ok({
        "impact": {
            "from": from_ref,
            "to": to_ref,
            "affectedCallNodeIds": [node.get("id") for node in affected],
            "breaking": [],
            "warnings": warnings,
            "operations": operations["value"],
        },
        "operations": operations["value"],
    })


# ---------------------------------------------------------------------------
# Call nodes
# ---------------------------------------------------------------------------


def subgraph_call_node(definition: dict, options: dict) -> dict:
    """One call node for a definition, with its public parameter defaults."""

    call_id = options.get("id")
    if not isinstance(call_id, str) or ID_PATTERN.fullmatch(call_id) is None:
        return failure(INVALID_SCHEMA, f"Call node id {call_id} is not a legal identifier.")
    normalized = normalize_subgraph_definition(definition)
    parameters: Dict[Any, Any] = {}
    raw_parameters = options.get("parameters")
    declared = {parameter.get("id") for parameter in normalized.get("parameters") or []}
    if raw_parameters is not None:
        for key in raw_parameters.keys():
            if key not in declared:
                return failure(
                    INVALID_GRAPH,
                    f"Call {call_id} sets unknown public parameter {key}.",
                    f"call.parameters.{key}",
                )
    for parameter in normalized.get("parameters") or []:
        raw = None if raw_parameters is None else raw_parameters.get(parameter.get("id"))
        value = parameter.get("default") if raw is None else raw
        minimum = parameter.get("minimum")
        maximum = parameter.get("maximum")
        if (not is_finite_number(value) or not is_finite_number(minimum)
                or not is_finite_number(maximum) or value < minimum or value > maximum):
            return failure(
                INVALID_GRAPH,
                f"Call {call_id} public parameter {parameter.get('id')} value {_js_string(value)} "
                "is outside its range.",
                f"call.parameters.{parameter.get('id')}",
            )
        parameters[parameter.get("id")] = value
    node: Dict[str, Any] = {
        "id": call_id,
        "moduleId": normalized.get("id"),
        "moduleVersion": normalized.get("version"),
    }
    if options.get("layerId") is not None:
        node["layerId"] = options.get("layerId")
    node["parameters"] = parameters
    if "envelopes" in options:
        node["envelopes"] = clone(options.get("envelopes"))
    if options.get("locked") is True:
        node["locked"] = True
    return ok(node)


def call_definition(definition: dict) -> dict:
    """A definition call module description for one exact version."""

    return subgraph_call_definition(definition)
