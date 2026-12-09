"""The Python port of ``createAnaeCore`` from ``packages/anae-core/src/index.ts``.

Public behaviour follows the accepted M2-R Core:

* ``graph.apply`` is all-or-nothing and advances the revision by exactly one;
* a command ID may replay the same edit and returns the stored snapshot, but the
  same ID with different content is rejected with ``INVALID_GRAPH``;
* a stale ``expectedRevision`` is rejected with ``REVISION_CONFLICT``;
* node and layer locks cover parameters, envelopes, deletion, connections,
  timeline events and the graph output; a lock taken earlier in the same batch
  protects the rest of that batch;
* only a committed batch publishes a ``graph.committed`` event.

One capability is added on top of the TypeScript Core: one-step undo for the
graph slice, adopted from ``SubgraphWorkspace`` (``packages/sdk``). Revisions
stay monotonic across undo, a restored graph is a new revision, and every command
ID that undo discarded is refused if it is submitted again.
"""

from __future__ import annotations

import copy
import re
from threading import RLock
from typing import Any, Dict, List, Optional, Sequence

from .errors import (
    INVALID_GRAPH,
    INVALID_SCHEMA,
    LOCKED_SCOPE,
    NOT_FOUND,
    REVISION_CONFLICT,
    UNSUPPORTED_CAPABILITY,
    UNKNOWN_MODULE,
    failure,
    is_finite_number,
    is_record,
    is_safe_integer,
    normalize_numbers,
    ok,
)
from .jsjson import js_json_dumps
from .validation import validate_graph

COMMAND_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")

OPERATION_KEYS: Dict[str, List[str]] = {
    "node.add": ["type", "node"],
    "node.remove": ["type", "nodeId"],
    "node.lock.set": ["type", "nodeId", "locked"],
    "connection.add": ["type", "connection"],
    "connection.remove": ["type", "connectionId"],
    "output.set": ["type", "output"],
    "parameter.set": ["type", "nodeId", "parameterId", "value"],
    "envelope.set": ["type", "nodeId", "parameterId", "points"],
    "layer.add": ["type", "layer"],
    "layer.lock.set": ["type", "layerId", "locked"],
    "timeline.add": ["type", "event"],
    "timeline.remove": ["type", "eventId"],
}

NODE_KEYS = ["id", "moduleId", "moduleVersion", "layerId", "parameters", "envelopes", "locked"]
LAYER_KEYS = ["id", "name", "locked"]
ENDPOINT_KEYS = ["nodeId", "portId"]
CONNECTION_KEYS = ["id", "from", "to"]
OUTPUT_KEYS = ["nodeId", "portId"]
TIMELINE_TRIGGER_KEYS = ["id", "type", "timeSeconds", "target"]
TIMELINE_PARAMETER_KEYS = ["id", "type", "timeSeconds", "nodeId", "parameterId", "value"]


def _only(value: Any, keys: Sequence[str]) -> bool:
    """``Object.keys(value).every((key) => keys.includes(key))``."""

    if isinstance(value, dict):
        return all(key in keys for key in value)
    if isinstance(value, (list, tuple, str)):
        return all(str(index) in keys for index in range(len(value)))
    return True


def _endpoint(value: Any) -> bool:
    return (isinstance(value, dict)
            and isinstance(value.get("nodeId"), str)
            and isinstance(value.get("portId"), str))


def _number_map_ok(value: Any) -> bool:
    """``record(parameters)`` plus every value being a finite number."""

    return isinstance(value, dict) and all(is_finite_number(item) for item in value.values())


def _envelope_map_ok(value: Any) -> bool:
    if not isinstance(value, dict):
        return False
    for points in value.values():
        if not isinstance(points, (list, tuple)) or len(points) == 0:
            return False
        for point in points:
            if (not is_record(point)
                    or not is_finite_number(point.get("timeSeconds"))
                    or not is_finite_number(point.get("value"))):
                return False
    return True


def _timeline_target_node(event: dict) -> Any:
    if event.get("type") == "trigger":
        target = event.get("target")
        return target.get("nodeId") if isinstance(target, dict) else None
    return event.get("nodeId")


def _edit_node(node: dict, edit: dict) -> dict:
    """Apply ``parameter.set`` / ``envelope.set`` to one node, immutably."""

    if edit["type"] == "parameter.set":
        parameters = dict(node.get("parameters") or {})
        parameters[edit["parameterId"]] = edit["value"]
        return {**node, "parameters": parameters}
    envelopes = dict(node.get("envelopes") or {})
    if edit.get("points") is not None:
        envelopes[edit["parameterId"]] = edit["points"]
        return {**node, "envelopes": envelopes}
    envelopes.pop(edit["parameterId"], None)
    return {**node, "envelopes": envelopes}


def _command_signature(schema_version: Any, expected_revision: Any, edits: List[dict]) -> str:
    """A deterministic stand-in for ``JSON.stringify([...])`` in the TypeScript Core.

    Two commands are the same edit when JavaScript would fingerprint them the
    same way. That covers number formatting (``1`` and ``1.0`` are one value) and
    object key order: JavaScript enumerates integer-index keys first in ascending
    numeric order, then the remaining string keys in insertion order. Parameter
    maps with numeric IDs such as ``{"1":220,"2":440}`` therefore keep one
    signature when a caller retries them in a different order.
    """

    return js_json_dumps([schema_version, expected_revision, edits])


class Core:
    """Mutable Core state for one SoundGraph."""

    def __init__(
        self,
        graph: dict,
        definitions: List[dict],
        legacy_writes: bool,
        allow_node_lock: bool,
        allow_layer_lock: bool,
    ) -> None:
        self._graph = graph
        self._definitions = definitions
        self._legacy_writes = legacy_writes
        self._allow_node_lock = allow_node_lock
        self._allow_layer_lock = allow_layer_lock
        self._receipts: Dict[str, dict] = {}
        self._voided_command_ids: set = set()
        self._committed: Optional[dict] = None
        self._previous: Optional[dict] = None
        self._lock = RLock()

    # -- queries ---------------------------------------------------------

    @property
    def graph_id(self) -> Any:
        return self._graph.get("graphId")

    def revision(self) -> Any:
        with self._lock:
            return self._graph.get("revision")

    def read_graph(self, graph_id: Any) -> dict:
        with self._lock:
            if self._graph.get("graphId") != graph_id:
                return failure(NOT_FOUND, f"Graph {graph_id} was not found.")
            return ok(copy.deepcopy(self._graph))

    def list_modules(self) -> dict:
        with self._lock:
            return ok(copy.deepcopy(self._definitions))

    def describe_module(self, module_id: Any, version: Any) -> dict:
        with self._lock:
            for definition in self._definitions:
                if definition.get("id") == module_id and definition.get("version") == version:
                    return ok(copy.deepcopy(definition))
            return failure(UNKNOWN_MODULE, f"Unknown module {module_id}@{version}.")

    def last_commit(self) -> Optional[dict]:
        with self._lock:
            return copy.deepcopy(self._committed)

    # -- commands --------------------------------------------------------

    def apply(self, command: Any) -> dict:
        with self._lock:
            return self._apply_locked(command)

    def _apply_locked(self, command: Any) -> dict:
        if not isinstance(command, dict):
            return failure(INVALID_SCHEMA, "Malformed graph.apply command.")
        # Detach the caller's object and read numbers the way JavaScript does, so
        # an integral float from JSON behaves like the same integer.
        command = normalize_numbers(command)

        # Undo discards command IDs permanently. The check runs before the shape
        # checks, as in SubgraphWorkspace.applyGraph.
        command_id = command.get("commandId")
        if isinstance(command_id, str) and command_id in self._voided_command_ids:
            return failure(
                INVALID_GRAPH,
                "This command ID was undone and cannot be replayed; submit a new command.",
            )

        if (command.get("type") != "graph.apply"
                or command.get("schemaVersion") not in ("0.1.0", "0.2.0")
                or not isinstance(command_id, str)
                or COMMAND_ID_PATTERN.match(command_id) is None
                or not is_safe_integer(command.get("expectedRevision"))
                or command["expectedRevision"] < 0
                or not isinstance(command.get("operations"), (list, tuple))
                or len(command["operations"]) == 0):
            return failure(INVALID_SCHEMA, "Malformed graph.apply command.")

        legacy_command = command.get("schemaVersion") == "0.1.0"
        if legacy_command and not self._legacy_writes:
            return failure(INVALID_SCHEMA, "This graph accepts only schemaVersion 0.2.0 commands.")
        if command.get("graphId") != self._graph.get("graphId"):
            return failure(NOT_FOUND, "The graph was not found.")

        collected = self._collect_edits(command["operations"], legacy_command)
        if not collected["ok"]:
            return collected
        edits: List[dict] = collected["value"]

        signature = _command_signature(command["schemaVersion"], command["expectedRevision"], edits)
        previous_receipt = self._receipts.get(command_id)
        if previous_receipt is not None:
            if previous_receipt["signature"] == signature:
                return ok(copy.deepcopy(previous_receipt["snapshot"]))
            return failure(INVALID_GRAPH, "The command ID was already used for a different edit.")
        if command["expectedRevision"] != self._graph.get("revision"):
            return failure(REVISION_CONFLICT, f"The current graph revision is {self._graph.get('revision')}.")

        applied = self._apply_edits(edits)
        if not applied["ok"]:
            return applied
        next_graph = applied["value"]

        validation = validate_graph(next_graph, self._definitions)
        if not validation["ok"]:
            return validation

        self._previous = copy.deepcopy(self._graph)
        self._graph = copy.deepcopy(next_graph)
        snapshot = copy.deepcopy(self._graph)
        self._receipts[command_id] = {"signature": signature, "snapshot": snapshot}
        self._committed = {
            "schemaVersion": "0.2.0",
            "taskId": command_id,
            "sequence": 1,
            "type": "graph.committed",
            "payload": {
                "graphId": self._graph.get("graphId"),
                "revision": self._graph.get("revision"),
                "commandId": command_id,
                "operations": copy.deepcopy(edits),
            },
        }
        return ok(copy.deepcopy(self._graph))

    def _collect_edits(self, operations: Any, legacy_command: bool) -> dict:
        if not isinstance(operations, (list, tuple)):
            return failure(INVALID_SCHEMA, "Malformed graph.apply command.")
        edits: List[dict] = []
        for operation in operations:
            if not isinstance(operation, (dict, list)):
                return failure(INVALID_GRAPH, "Invalid operation.")
            obj: dict = operation if isinstance(operation, dict) else {}
            operation_type = obj.get("type")
            if legacy_command and operation_type == "node.lock.set":
                return failure(INVALID_SCHEMA, "node.lock.set requires schemaVersion 0.2.0.")
            if (isinstance(operation_type, str) and operation_type in OPERATION_KEYS
                    and not _only(obj, OPERATION_KEYS[operation_type])):
                return failure(INVALID_GRAPH, "Unexpected operation field.")
            layer = obj.get("layer")
            if layer and not _only(layer, LAYER_KEYS):
                return failure(INVALID_GRAPH, "Unexpected layer field.")
            node = obj.get("node")
            if node and not _only(node, NODE_KEYS):
                return failure(INVALID_GRAPH, "Unexpected node field.")
            connection = obj.get("connection")
            if connection and (
                not _only(connection, CONNECTION_KEYS)
                or (is_record(connection.get("from")) and not _only(connection["from"], ENDPOINT_KEYS))
                or (is_record(connection.get("to")) and not _only(connection["to"], ENDPOINT_KEYS))
            ):
                return failure(INVALID_GRAPH, "Unexpected connection field.")
            output = obj.get("output")
            if is_record(output) and not _only(output, OUTPUT_KEYS):
                return failure(INVALID_GRAPH, "Unexpected output field.")

            if operation_type == "node.add":
                candidate = obj.get("node")
                if (not is_record(candidate) or not isinstance(candidate.get("id"), str)
                        or not isinstance(candidate.get("moduleId"), str)
                        or not isinstance(candidate.get("moduleVersion"), str)
                        or ("layerId" in candidate and not isinstance(candidate.get("layerId"), str))
                        or ("locked" in candidate and not isinstance(candidate.get("locked"), bool))
                        or not _number_map_ok(candidate.get("parameters"))
                        or ("envelopes" in candidate and not _envelope_map_ok(candidate.get("envelopes")))):
                    return failure(INVALID_GRAPH, "Invalid node.")
                if legacy_command and "locked" in candidate:
                    return failure(INVALID_SCHEMA, "Node locks require schemaVersion 0.2.0.")
                if candidate.get("locked") is True and not self._allow_node_lock:
                    return failure(LOCKED_SCOPE, "Node locking is not allowed for this host.")
            elif operation_type == "connection.add":
                candidate = obj.get("connection")
                if (not is_record(candidate) or not isinstance(candidate.get("id"), str)
                        or not _endpoint(candidate.get("from")) or not _endpoint(candidate.get("to"))):
                    return failure(INVALID_GRAPH, "Invalid connection.")
            elif operation_type == "node.remove":
                if not isinstance(obj.get("nodeId"), str) or obj["nodeId"] == "":
                    return failure(INVALID_GRAPH, "Invalid node ID.")
            elif operation_type == "node.lock.set":
                if (not isinstance(obj.get("nodeId"), str) or obj["nodeId"] == ""
                        or not isinstance(obj.get("locked"), bool)):
                    return failure(INVALID_GRAPH, "Invalid node lock.")
            elif operation_type == "connection.remove":
                if not isinstance(obj.get("connectionId"), str):
                    return failure(INVALID_GRAPH, "Invalid connection ID.")
            elif operation_type == "output.set":
                if obj.get("output") is not None and not _endpoint(obj.get("output")):
                    return failure(INVALID_GRAPH, "Invalid output.")
            elif operation_type == "parameter.set":
                if (not isinstance(obj.get("nodeId"), str) or not isinstance(obj.get("parameterId"), str)
                        or not is_finite_number(obj.get("value"))):
                    return failure(INVALID_GRAPH, "Invalid parameter.")
            elif operation_type == "envelope.set":
                points = obj.get("points")
                if (not isinstance(obj.get("nodeId"), str) or not isinstance(obj.get("parameterId"), str)
                        or (points is not None and (
                            not isinstance(points, (list, tuple)) or len(points) == 0
                            or any(not is_record(point)
                                   or not is_finite_number(point.get("timeSeconds"))
                                   or not is_finite_number(point.get("value"))
                                   for point in points)))):
                    return failure(INVALID_GRAPH, "Invalid envelope.")
            elif operation_type == "timeline.add":
                event = obj.get("event")
                if (not is_record(event) or not isinstance(event.get("id"), str)
                        or not is_finite_number(event.get("timeSeconds")) or event["timeSeconds"] < 0):
                    return failure(INVALID_GRAPH, "Invalid timeline event.")
                if event.get("type") == "trigger":
                    if not _endpoint(event.get("target")) or not _only(event, TIMELINE_TRIGGER_KEYS):
                        return failure(INVALID_GRAPH, "Invalid timeline trigger.")
                elif event.get("type") == "parameter.set":
                    if (not isinstance(event.get("nodeId"), str) or not isinstance(event.get("parameterId"), str)
                            or not is_finite_number(event.get("value"))
                            or not _only(event, TIMELINE_PARAMETER_KEYS)):
                        return failure(INVALID_GRAPH, "Invalid timeline parameter event.")
                else:
                    return failure(UNSUPPORTED_CAPABILITY, "Unsupported timeline event.")
            elif operation_type == "timeline.remove":
                if not isinstance(obj.get("eventId"), str):
                    return failure(INVALID_GRAPH, "Invalid timeline event ID.")
            elif operation_type == "layer.add":
                candidate = obj.get("layer")
                if (not is_record(candidate) or not isinstance(candidate.get("id"), str)
                        or candidate["id"] == "" or not isinstance(candidate.get("name"), str)
                        or not isinstance(candidate.get("locked"), bool)):
                    return failure(INVALID_GRAPH, "Invalid layer.")
                if legacy_command:
                    return failure(INVALID_SCHEMA, "Layers require schemaVersion 0.2.0.")
                if candidate.get("locked") is True and not self._allow_layer_lock:
                    return failure(LOCKED_SCOPE, "Layer locking is not allowed for this host.")
            elif operation_type == "layer.lock.set":
                if (not isinstance(obj.get("layerId"), str) or obj["layerId"] == ""
                        or not isinstance(obj.get("locked"), bool)):
                    return failure(INVALID_GRAPH, "Invalid layer lock.")
                if legacy_command:
                    return failure(INVALID_SCHEMA, "Layer locks require schemaVersion 0.2.0.")
                if not self._allow_layer_lock:
                    return failure(LOCKED_SCOPE, "Layer locking is not allowed for this host.")
            else:
                return failure(UNSUPPORTED_CAPABILITY, "Unsupported graph operation.")

            if operation_type == "node.lock.set" and not self._allow_node_lock:
                return failure(LOCKED_SCOPE, "Node locking is not allowed for this host.")
            edits.append(obj)
        return ok(edits)

    def _apply_edits(self, edits: List[dict]) -> dict:
        graph = self._graph
        nodes = list(graph.get("nodes") or [])
        connections = list(graph.get("connections") or [])
        output = graph.get("output")
        timeline = list(graph.get("timeline") or [])
        layers = list(graph.get("layers") or [])

        locked_at_start = {layer.get("id") for layer in layers
                           if isinstance(layer, dict) and layer.get("locked") is True}
        locked_during_command = set(locked_at_start)

        def layer_locked(node_id: Any) -> bool:
            node = next((item for item in nodes if item.get("id") == node_id), None)
            if node is None:
                return False
            layer_id = node.get("layerId")
            if (layer_id if layer_id is not None else "") in locked_during_command:
                return True
            return any(layer.get("id") == layer_id and layer.get("locked") is True for layer in layers)

        def node_locked(node_id: Any) -> bool:
            return any(item.get("id") == node_id and item.get("locked") is True for item in nodes)

        def blocked(node_id: Any) -> bool:
            return layer_locked(node_id) or node_locked(node_id)

        def lock_message(node_id: Any) -> str:
            if layer_locked(node_id):
                return f"The layer containing {node_id} is locked."
            return f"The node {node_id} is locked."

        for edit in edits:
            edit_type = edit.get("type")
            if edit_type == "node.add":
                candidate = edit["node"]
                layer_id = candidate.get("layerId")
                if ((layer_id if layer_id is not None else "") in locked_during_command
                        or any(layer.get("id") == layer_id and layer.get("locked") is True for layer in layers)):
                    return failure(LOCKED_SCOPE, "The node layer is locked.")
                nodes.append(candidate)
            elif edit_type == "layer.add":
                candidate = edit["layer"]
                if any(layer.get("id") == candidate.get("id") for layer in layers):
                    return failure(INVALID_GRAPH, f"Layer {candidate.get('id')} already exists.")
                if candidate.get("locked") is True and not self._allow_layer_lock:
                    return failure(LOCKED_SCOPE, "Layer locking is not allowed for this host.")
                if candidate.get("locked") is True:
                    locked_during_command.add(candidate.get("id"))
                layers.append(candidate)
            elif edit_type == "layer.lock.set":
                if not self._allow_layer_lock:
                    return failure(LOCKED_SCOPE, "Layer locking is not allowed for this host.")
                index = next((position for position, layer in enumerate(layers)
                              if layer.get("id") == edit.get("layerId")), -1)
                if index < 0:
                    return failure(NOT_FOUND, f"Layer {edit.get('layerId')} was not found.")
                if edit.get("locked") is True:
                    locked_during_command.add(edit.get("layerId"))
                layers[index] = {**layers[index], "locked": edit.get("locked")}
            elif edit_type == "node.lock.set":
                index = next((position for position, node in enumerate(nodes)
                              if node.get("id") == edit.get("nodeId")), -1)
                if index < 0:
                    return failure(NOT_FOUND, f"Node {edit.get('nodeId')} was not found.")
                node = nodes[index]
                if layer_locked(node.get("id")):
                    return failure(LOCKED_SCOPE, f"The layer containing {node.get('id')} is locked.")
                if not self._allow_node_lock:
                    return failure(LOCKED_SCOPE, "Node locking is not allowed for this host.")
                nodes[index] = {**node, "locked": edit.get("locked")}
            elif edit_type == "node.remove":
                index = next((position for position, node in enumerate(nodes)
                              if node.get("id") == edit.get("nodeId")), -1)
                if index < 0:
                    return failure(NOT_FOUND, f"Node {edit.get('nodeId')} was not found.")
                node = nodes[index]
                if blocked(node.get("id")):
                    return failure(LOCKED_SCOPE, lock_message(node.get("id")))
                for connection in connections:
                    source = connection.get("from") or {}
                    target = connection.get("to") or {}
                    if (source.get("nodeId") != edit.get("nodeId")
                            and target.get("nodeId") != edit.get("nodeId")):
                        continue
                    if blocked(source.get("nodeId")) or blocked(target.get("nodeId")):
                        return failure(LOCKED_SCOPE, "A connection endpoint is locked.")
                nodes.pop(index)
                connections = [connection for connection in connections
                               if (connection.get("from") or {}).get("nodeId") != edit.get("nodeId")
                               and (connection.get("to") or {}).get("nodeId") != edit.get("nodeId")]
                timeline = [event for event in timeline
                            if _timeline_target_node(event) != edit.get("nodeId")]
                if isinstance(output, dict) and output.get("nodeId") == edit.get("nodeId"):
                    output = None
            elif edit_type == "connection.add":
                connection = edit["connection"]
                if (blocked((connection.get("from") or {}).get("nodeId"))
                        or blocked((connection.get("to") or {}).get("nodeId"))):
                    return failure(LOCKED_SCOPE, "A connection endpoint is locked.")
                connections.append(connection)
            elif edit_type == "connection.remove":
                connection = next((item for item in connections
                                   if item.get("id") == edit.get("connectionId")), None)
                if connection is None:
                    return failure(NOT_FOUND, "Connection not found.")
                if (blocked((connection.get("from") or {}).get("nodeId"))
                        or blocked((connection.get("to") or {}).get("nodeId"))):
                    return failure(LOCKED_SCOPE, "A connection endpoint is locked.")
                connections = [item for item in connections if item.get("id") != edit.get("connectionId")]
            elif edit_type == "output.set":
                current_node = output.get("nodeId") if isinstance(output, dict) else None
                next_output = edit.get("output")
                next_node = next_output.get("nodeId") if isinstance(next_output, dict) else None
                if blocked(current_node) or blocked(next_node):
                    return failure(LOCKED_SCOPE, "An output endpoint is locked.")
                output = next_output
            elif edit_type in ("parameter.set", "envelope.set"):
                index = next((position for position, node in enumerate(nodes)
                              if node.get("id") == edit.get("nodeId")), -1)
                if index < 0:
                    return failure(NOT_FOUND, f"Node {edit.get('nodeId')} was not found.")
                node = nodes[index]
                if blocked(node.get("id")):
                    return failure(LOCKED_SCOPE, lock_message(node.get("id")))
                definition = self._definition_for(node)
                if (definition is None
                        or not any(parameter.get("id") == edit.get("parameterId")
                                   for parameter in definition.get("parameters") or [])):
                    return failure(INVALID_GRAPH, f"Unknown parameter {edit.get('parameterId')}.")
                nodes[index] = _edit_node(node, edit)
            elif edit_type == "timeline.add":
                target_node_id = _timeline_target_node(edit["event"])
                if blocked(target_node_id):
                    return failure(LOCKED_SCOPE, lock_message(target_node_id))
                timeline.append(edit["event"])
            elif edit_type == "timeline.remove":
                event = next((item for item in timeline if item.get("id") == edit.get("eventId")), None)
                if event is None:
                    return failure(NOT_FOUND, "Timeline event not found.")
                target_node_id = _timeline_target_node(event)
                if blocked(target_node_id):
                    return failure(LOCKED_SCOPE, lock_message(target_node_id))
                timeline = [item for item in timeline if item.get("id") != edit.get("eventId")]

        return ok({
            **graph,
            "nodes": nodes,
            "connections": connections,
            "output": output,
            "timeline": timeline,
            "layers": layers,
            "revision": graph.get("revision") + 1,
        })

    def _definition_for(self, node: dict) -> Optional[dict]:
        for definition in self._definitions:
            if (definition.get("id") == node.get("moduleId")
                    and definition.get("version") == node.get("moduleVersion")):
                return definition
        return None

    # -- undo ------------------------------------------------------------

    def undo(self) -> dict:
        """Restore the state before the last committed batch as a new revision.

        Mirrors ``SubgraphWorkspace.undo`` for the graph slice: revisions keep
        increasing, the restored content is a fresh revision, the previous state
        is consumed, and every command ID from before the undo is refused from
        now on.
        """

        with self._lock:
            if self._previous is None:
                return failure(NOT_FOUND, "There is no earlier workspace state to undo.")
            undone_from = self._graph.get("revision")
            restored = copy.deepcopy(self._previous)
            self._graph = {**restored, "revision": max(undone_from, restored.get("revision")) + 1}
            self._previous = None
            self._voided_command_ids.update(self._receipts.keys())
            self._receipts.clear()
            self._committed = None
            return ok(copy.deepcopy(self._graph))


def create_anae_core(
    initial_graph: Any,
    modules: Sequence[Any],
    options: Optional[dict] = None,
) -> dict:
    """Create a Core for ``initial_graph`` and the given module definitions.

    Returns a ``Result``: ``{"ok": True, "value": Core}`` or a contract failure
    when the starting graph is invalid, matching ``createAnaeCore``.
    """

    options = options or {}
    if not isinstance(initial_graph, dict):
        return failure(INVALID_SCHEMA, "Unsupported SoundGraph version or revision.")
    if not isinstance(modules, (list, tuple)):
        return failure(INVALID_SCHEMA, "Module definitions must be a list.")

    graph = normalize_numbers(copy.deepcopy(initial_graph))
    definitions = normalize_numbers(copy.deepcopy(list(modules)))
    legacy_writes = graph.get("schemaVersion") == "0.1.0"
    if graph.get("schemaVersion") == "0.1.0":
        graph["schemaVersion"] = "0.2.0"

    initial = validate_graph(graph, definitions)
    if not initial["ok"]:
        return initial

    core = Core(
        graph=graph,
        definitions=definitions,
        legacy_writes=legacy_writes,
        allow_node_lock=options.get("allowNodeLock") is True,
        allow_layer_lock=options.get("allowLayerLock") is True,
    )
    return ok(core)
