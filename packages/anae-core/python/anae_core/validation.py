"""SoundGraph validation for the Python Core.

This is a line-by-line port of ``packages/soundgraph/src/validation.ts``. The
TypeScript validator is the accepted M2-R behaviour, so the Python Core must
produce the same accept/reject decision and the same contract error code for the
same graph. Messages are kept identical where practical; callers must treat the
code as the stable part.

Porting notes:

* TypeScript uses one number type. ``Number.isFinite``, ``Number.isSafeInteger``
  and ``Object.entries`` therefore have Python equivalents in
  :mod:`anae_core.errors` and in the private helpers below.
* The JavaScript validator would throw a ``TypeError`` on a node that is not an
  object. The Python port reports ``INVALID_SCHEMA`` instead, because a Python
  caller can hand in arbitrary dicts. This is the only intentional deviation and
  it is recorded in the package README.
"""

from __future__ import annotations

from typing import Any, Optional, Sequence

from .errors import (
    INVALID_GRAPH,
    INVALID_SCHEMA,
    UNKNOWN_MODULE,
    failure,
    is_finite_number,
    is_record,
    is_safe_integer,
    ok,
)

MIXER_DEFAULT_INPUTS = 2
MIXER_MAX_INPUTS = 8


def _invalid(message: str, code: str = INVALID_GRAPH) -> dict:
    return failure(code, message)


def _entries(value: Any) -> list:
    """``Object.entries``: dict items, or index/key pairs for array-like values."""

    if isinstance(value, dict):
        return list(value.items())
    if isinstance(value, (list, tuple, str)):
        return [(str(index), item) for index, item in enumerate(value)]
    return []


def _values(value: Any) -> list:
    return [item for _, item in _entries(value)]


def _keys(value: Any) -> list:
    return [key for key, _ in _entries(value)]


def _as_sequence(value: Any) -> list:
    if isinstance(value, (list, tuple)):
        return list(value)
    return []


def _as_string(value: Any) -> Optional[str]:
    return value if isinstance(value, str) else None


def _in_range(value: Any, definition: dict) -> bool:
    if not is_finite_number(value):
        return False
    minimum = definition.get("minimum")
    maximum = definition.get("maximum")
    if not is_finite_number(minimum) or not is_finite_number(maximum):
        return False
    return minimum <= value <= maximum


def effective_input_ports(node: dict, definition: dict) -> dict:
    """Ports a mixer instance actually exposes; other modules keep their static ports."""

    if node.get("moduleId") != "anae.mixer" or node.get("moduleVersion") != "0.1.0":
        return ok(_as_sequence(definition.get("inputs")))

    parameters = node.get("parameters")
    raw = parameters.get("inputs") if isinstance(parameters, dict) else None
    count = MIXER_DEFAULT_INPUTS if raw is None else raw
    if (isinstance(count, bool) or not isinstance(count, int)
            or count < 1 or count > MIXER_MAX_INPUTS):
        return _invalid(
            f"Mixer {node.get('id')}.inputs must be an integer from 1 to {MIXER_MAX_INPUTS}."
        )
    return ok(_as_sequence(definition.get("inputs"))[:count])


def _find_parameter(definition: dict, parameter_id: Any) -> Optional[dict]:
    for parameter in _as_sequence(definition.get("parameters")):
        if isinstance(parameter, dict) and parameter.get("id") == parameter_id:
            return parameter
    return None


def _find_port(ports: Any, port_id: Any) -> Optional[dict]:
    for port in _as_sequence(ports):
        if isinstance(port, dict) and port.get("id") == port_id:
            return port
    return None


def validate_node(node: dict, definition: dict) -> dict:
    ports = effective_input_ports(node, definition)
    if not ports["ok"]:
        return ports

    node_id = node.get("id")
    parameters = node.get("parameters")
    for parameter_id, value in _entries(parameters):
        parameter = _find_parameter(definition, parameter_id)
        if parameter is None or not _in_range(value, parameter):
            return _invalid(f"Parameter {node_id}.{parameter_id} is invalid or outside its range.")

    for parameter_id, points in _entries(node.get("envelopes")):
        parameter = _find_parameter(definition, parameter_id)
        if (parameter is None or parameter.get("automatable") is not True
                or not isinstance(points, (list, tuple)) or len(points) == 0):
            return _invalid(f"Envelope {node_id}.{parameter_id} is not supported or is empty.")
        previous_time = -1
        for point in points:
            if (not is_record(point)
                    or not is_finite_number(point.get("timeSeconds"))
                    or point["timeSeconds"] < 0
                    or point["timeSeconds"] <= previous_time
                    or not _in_range(point.get("value"), parameter)):
                return _invalid(f"Envelope {node_id}.{parameter_id} has an invalid point or time order.")
            previous_time = point["timeSeconds"]
    return ok(None)


def channel_incompatibility(source: dict, target: dict) -> Optional[str]:
    """Compare two declared audio channel policies; ``None`` when compatible."""

    if source.get("kind") != "audio" or target.get("kind") != "audio":
        return None
    source_channels = source.get("channels")
    target_channels = target.get("channels")
    if (source_channels is None or source_channels == "input"
            or target_channels is None or target_channels == "input"):
        return None
    if target_channels == "mono" and source_channels == "stereo":
        return "a stereo output cannot feed a mono input without an explicit down-mix"
    return None


def validate_graph(graph: Any, definitions: Sequence[Any]) -> dict:
    """Validate a whole SoundGraph against the registered module definitions."""

    if not is_record(graph):
        return _invalid("Unsupported SoundGraph version or revision.", INVALID_SCHEMA)
    if graph.get("schemaVersion") not in ("0.1.0", "0.2.0") or not is_safe_integer(graph.get("revision")):
        return _invalid("Unsupported SoundGraph version or revision.", INVALID_SCHEMA)
    if graph["revision"] < 0:
        return _invalid("Unsupported SoundGraph version or revision.", INVALID_SCHEMA)

    layers_raw = _as_sequence(graph.get("layers"))
    layer_ids = set()
    for layer in layers_raw:
        layer_ids.add(layer.get("id") if is_record(layer) else None)
    if len(layer_ids) != len(layers_raw):
        return _invalid("Layer identifiers must be unique.")

    modules_by_node: dict = {}
    nodes_by_id: dict = {}
    for node in _as_sequence(graph.get("nodes")):
        if not is_record(node):
            return _invalid("Unsupported SoundGraph version or revision.", INVALID_SCHEMA)
        node_id = node.get("id")
        if node_id in modules_by_node:
            return _invalid(f"Duplicate node {node_id}.")
        layer_id = node.get("layerId")
        if layer_id is not None and layer_id not in layer_ids:
            return _invalid(f"Unknown layer {layer_id}.")
        if "locked" in node and not isinstance(node.get("locked"), bool):
            return _invalid(f"Node {node_id} has a non-boolean lock state.")
        if graph.get("schemaVersion") == "0.1.0" and "locked" in node:
            return _invalid(
                f"Node {node_id} cannot carry a lock in schema 0.1.0.", INVALID_SCHEMA
            )
        definition = None
        for candidate in definitions:
            if not isinstance(candidate, dict):
                continue
            if candidate.get("id") == node.get("moduleId") and candidate.get("version") == node.get("moduleVersion"):
                definition = candidate
                break
        if definition is None:
            return _invalid(
                f"Unknown module {node.get('moduleId')}@{node.get('moduleVersion')}.", UNKNOWN_MODULE
            )
        validation = validate_node(node, definition)
        if not validation["ok"]:
            return validation
        modules_by_node[node_id] = definition
        nodes_by_id[node_id] = node

    connection_ids: set = set()
    occupied: dict = {}
    outgoing: dict = {}
    incoming = {node_id: 0 for node_id in nodes_by_id}
    for connection in _as_sequence(graph.get("connections")):
        if not is_record(connection):
            return _invalid("Invalid connection None.")
        connection_id = connection.get("id")
        source = connection.get("from")
        target = connection.get("to")
        if not is_record(source) or not is_record(target):
            return _invalid(f"Invalid connection {connection_id} at .")
        source_definition = modules_by_node.get(source.get("nodeId"))
        output = _find_port(source_definition.get("outputs") if source_definition else None, source.get("portId"))
        target_node = nodes_by_id.get(target.get("nodeId"))
        target_definition = modules_by_node.get(target.get("nodeId"))
        if target_node is None or target_definition is None:
            return _invalid(
                f"Connection {connection_id} targets unknown node {target.get('nodeId')}.{target.get('portId')}."
            )
        target_ports = effective_input_ports(target_node, target_definition)
        if not target_ports["ok"]:
            return target_ports
        input_port = _find_port(target_ports["value"], target.get("portId"))
        if (connection_id in connection_ids or output is None or input_port is None
                or output.get("kind") != input_port.get("kind")):
            return _invalid(
                f"Invalid connection {connection_id} at {target.get('nodeId')}.{target.get('portId')}."
            )
        channel_error = channel_incompatibility(output, input_port)
        if channel_error is not None:
            return _invalid(
                f"Connection {connection_id} at {target.get('nodeId')}.{target.get('portId')} "
                f"is channel-incompatible: {channel_error}."
            )
        occupied_ports = occupied.get(target.get("nodeId"))
        if occupied_ports is not None and target.get("portId") in occupied_ports:
            return _invalid(f"Input {target.get('nodeId')}.{target.get('portId')} already has a source.")
        if occupied_ports is None:
            occupied[target.get("nodeId")] = {target.get("portId")}
        else:
            occupied_ports.add(target.get("portId"))
        connection_ids.add(connection_id)
        neighbors = outgoing.setdefault(source.get("nodeId"), [])
        neighbors.append(target.get("nodeId"))
        incoming[target.get("nodeId")] = incoming.get(target.get("nodeId"), 0) + 1

    ready = [node_id for node_id in nodes_by_id if incoming.get(node_id) == 0]
    visited = 0
    cursor = 0
    while cursor < len(ready):
        node_id = ready[cursor]
        cursor += 1
        visited += 1
        for next_node in outgoing.get(node_id, []):
            remaining = incoming.get(next_node, 0) - 1
            incoming[next_node] = remaining
            if remaining == 0:
                ready.append(next_node)
    if visited != len(nodes_by_id):
        return _invalid("The graph contains a cycle.")

    output = graph.get("output")
    if output is not None:
        if not is_record(output):
            return _invalid("The graph output must reference an audio output port.")
        definition = modules_by_node.get(output.get("nodeId"))
        port = _find_port(definition.get("outputs") if definition else None, output.get("portId"))
        if port is None or port.get("kind") != "audio":
            return _invalid("The graph output must reference an audio output port.")

    timeline = _as_sequence(graph.get("timeline"))
    if len(timeline) > 0:
        event_ids: set = set()
        for event in timeline:
            if not is_record(event):
                return _invalid("Unsupported timeline event.", "UNSUPPORTED_CAPABILITY")
            event_id = event.get("id")
            if event_id in event_ids:
                return _invalid(f"Duplicate timeline event {event_id}.")
            event_ids.add(event_id)
            if not is_finite_number(event.get("timeSeconds")) or event["timeSeconds"] < 0:
                return _invalid(f"Timeline event {event_id} needs a finite time at or after zero.")
            if event.get("type") != "trigger":
                if event.get("type") == "parameter.set":
                    return _invalid(
                        "Timeline parameter.set is not executable in this version; "
                        "use an envelope or trigger events.",
                        "UNSUPPORTED_CAPABILITY",
                    )
                return _invalid(
                    f"Timeline event {event_id} has an unsupported type.", "UNSUPPORTED_CAPABILITY"
                )
            if event.get("payload") is not None or event.get("data") is not None:
                return _invalid(
                    f"Timeline event {event_id} carries event data; event payloads are not "
                    "executable in this version.",
                    "UNSUPPORTED_CAPABILITY",
                )
            target = event.get("target")
            definition = modules_by_node.get(target.get("nodeId")) if is_record(target) else None
            port = _find_port(definition.get("inputs") if definition else None,
                              target.get("portId") if is_record(target) else None)
            if port is None or port.get("kind") != "event":
                return _invalid(f"Timeline event {event_id} must target an event input.")
    return ok(ready)
