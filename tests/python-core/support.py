"""Shared fixtures and helpers for the Python Core tests.

The package under test lives in ``packages/anae-core/python``. The acceptance
command is run from the migration root as::

    python -m unittest discover -s tests/python-core -v

``unittest discover`` puts ``tests/python-core`` on ``sys.path`` but not the
repository root, so this module adds the package directory once, on first import,
and every test module imports it first.

Graph and module fixtures live in ``fixtures.json`` next to this file so the
TypeScript parity driver under ``work/m2-5-core-migration/`` reads the same
definitions and starting graphs instead of keeping its own copy.
"""

from __future__ import annotations

import copy
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[1]
CORE_PYTHON = REPO_ROOT / "packages" / "anae-core" / "python"
if str(CORE_PYTHON) not in sys.path:
    sys.path.insert(0, str(CORE_PYTHON))

from anae_core import create_anae_core, error_code, unwrap  # noqa: E402  (path set above)

FIXTURES = json.loads((HERE / "fixtures.json").read_text(encoding="utf-8"))
# The accepted base module catalog (28 id@version entries), dumped from the
# accepted TypeScript registry. SoundGraph and subgraph tests validate real
# project fixtures against it.
MODULE_CATALOG = json.loads((HERE / "module-catalog.json").read_text(encoding="utf-8"))

GRAPH_ID = FIXTURES["graphId"]
DEFINITIONS = FIXTURES["definitions"]
# M2.5-03a: a module whose parameter IDs are numeric strings, used to check that
# command receipts follow JavaScript object key order.
NUMERIC_DEFINITIONS = FIXTURES["modules"]["numeric"]
# M2.5-03b: a module that accepts values beyond the double safe-integer range.
LARGE_DEFINITIONS = FIXTURES["modules"]["largeNumber"]

OSC = "osc"
AMP = "amp"
PLUCK = "pluck"
FREQUENCY = "frequency"
GAIN = "gain"
DECAY = "decay"
LAYER = "tone"
LOCKED_LAYER = "locked"


def graph(name: str) -> dict:
    """A fresh deep copy of a fixture graph."""

    return copy.deepcopy(FIXTURES["graphs"][name])


def module_catalog() -> list:
    """A fresh deep copy of the accepted 28-entry module catalog."""

    return copy.deepcopy(MODULE_CATALOG)


def project_fixture(relative: str) -> dict:
    """Load an accepted M2-R project fixture from ``tests/fixtures``."""

    path = REPO_ROOT / "tests" / "fixtures" / relative
    return json.loads(path.read_text(encoding="utf-8"))


def initial_graph() -> dict:
    return graph("initial")


def chained_graph() -> dict:
    return graph("chained")


def locked_target_graph() -> dict:
    return graph("lockedTarget")


def trigger_graph() -> dict:
    return graph("trigger")


def numeric_keys_graph() -> dict:
    return graph("numericKeys")


def large_number_graph() -> dict:
    return graph("largeNumber")


def large_node(value, node_id: str = "extra") -> dict:
    return {"id": node_id, "moduleId": "anae.large", "moduleVersion": "0.1.0",
            "layerId": LAYER, "parameters": {"frequency": value}}


def numeric_node(parameters: dict, node_id: str = "extra") -> dict:
    return {"id": node_id, "moduleId": "anae.numeric", "moduleVersion": "0.1.0",
            "layerId": LAYER, "parameters": dict(parameters)}


def gain_node(node_id: str = AMP, gain: float = 0.5, layer_id: str = LAYER) -> dict:
    return {"id": node_id, "moduleId": "anae.gain", "moduleVersion": "0.1.0",
            "layerId": layer_id, "parameters": {GAIN: gain}}


def command(operations, expected_revision: int, command_id: str, graph_id: str = GRAPH_ID,
            schema_version: str = "0.2.0") -> dict:
    return {
        "schemaVersion": schema_version,
        "type": "graph.apply",
        "graphId": graph_id,
        "commandId": command_id,
        "expectedRevision": expected_revision,
        "operations": operations,
    }


def operation(kind: str, **fields) -> dict:
    return {"type": kind, **fields}


def set_parameter(node_id: str, parameter_id: str, value, expected_revision: int,
                  command_id: str, **kwargs) -> dict:
    return command(
        [operation("parameter.set", nodeId=node_id, parameterId=parameter_id, value=value)],
        expected_revision, command_id, **kwargs,
    )


def set_envelope(node_id: str, parameter_id: str, points, expected_revision: int,
                 command_id: str, **kwargs) -> dict:
    return command(
        [operation("envelope.set", nodeId=node_id, parameterId=parameter_id, points=points)],
        expected_revision, command_id, **kwargs,
    )


def add_node(node: dict, expected_revision: int = 0, command_id: str = "add-node", **kwargs) -> dict:
    return command([operation("node.add", node=node)], expected_revision, command_id, **kwargs)


def remove_node(node_id: str, expected_revision: int = 0, command_id: str = "remove-node",
                **kwargs) -> dict:
    return command([operation("node.remove", nodeId=node_id)], expected_revision, command_id, **kwargs)


def connect(source: str, target: str, connection_id: str = "osc-amp",
            expected_revision: int = 0, command_id: str = "connect",
            target_port: str = "audioIn", source_port: str = "audioOut", **kwargs) -> dict:
    return command(
        [operation("connection.add", connection={
            "id": connection_id,
            "from": {"nodeId": source, "portId": source_port},
            "to": {"nodeId": target, "portId": target_port},
        })],
        expected_revision, command_id, **kwargs,
    )


def remove_connection(connection_id: str, expected_revision: int = 0,
                      command_id: str = "disconnect", **kwargs) -> dict:
    return command([operation("connection.remove", connectionId=connection_id)],
                   expected_revision, command_id, **kwargs)


def set_output(node_id: str | None, port_id: str = "audioOut", expected_revision: int = 0,
               command_id: str = "set-output", **kwargs) -> dict:
    output = None if node_id is None else {"nodeId": node_id, "portId": port_id}
    return command([operation("output.set", output=output)], expected_revision, command_id, **kwargs)


def add_layer(layer_id: str, name: str, locked: bool = False, expected_revision: int = 0,
              command_id: str = "add-layer", **kwargs) -> dict:
    return command([operation("layer.add", layer={"id": layer_id, "name": name, "locked": locked})],
                   expected_revision, command_id, **kwargs)


def lock_layer(layer_id: str, locked: bool, expected_revision: int = 0,
               command_id: str = "lock-layer", **kwargs) -> dict:
    return command([operation("layer.lock.set", layerId=layer_id, locked=locked)],
                   expected_revision, command_id, **kwargs)


def lock_node(node_id: str, locked: bool, expected_revision: int = 0,
              command_id: str = "lock-node", **kwargs) -> dict:
    return command([operation("node.lock.set", nodeId=node_id, locked=locked)],
                   expected_revision, command_id, **kwargs)


def add_trigger(event_id: str, node_id: str = PLUCK, port_id: str = "triggerIn",
                time_seconds: float = 0.0, expected_revision: int = 0,
                command_id: str = "add-trigger", **kwargs) -> dict:
    return command(
        [operation("timeline.add", event={
            "id": event_id, "type": "trigger", "timeSeconds": time_seconds,
            "target": {"nodeId": node_id, "portId": port_id},
        })],
        expected_revision, command_id, **kwargs,
    )


def remove_timeline_event(event_id: str, expected_revision: int = 0,
                          command_id: str = "remove-event", **kwargs) -> dict:
    return command([operation("timeline.remove", eventId=event_id)],
                   expected_revision, command_id, **kwargs)


def node_of(source: dict, node_id: str):
    for node in source["nodes"]:
        if node["id"] == node_id:
            return node
    return None


def parameter_of(source: dict, node_id: str, parameter_id: str):
    node = node_of(source, node_id)
    return None if node is None else node["parameters"].get(parameter_id)


def frequency_of(source: dict, node_id: str = OSC):
    return parameter_of(source, node_id, FREQUENCY)


def gain_of(source: dict, node_id: str = AMP):
    return parameter_of(source, node_id, GAIN)


def create(source: dict | None = None, options: dict | None = None):
    """A Core for a fixture graph, or the fixture error if it cannot be created."""

    return unwrap(create_anae_core(copy.deepcopy(source if source is not None else initial_graph()),
                                   copy.deepcopy(DEFINITIONS), options))


def create_result(source: dict | None = None, options: dict | None = None) -> dict:
    return create_anae_core(copy.deepcopy(source if source is not None else initial_graph()),
                            copy.deepcopy(DEFINITIONS), options)


def create_numeric(source: dict | None = None, options: dict | None = None):
    """A Core for the numeric-parameter-ID fixture (M2.5-03a)."""

    return unwrap(create_anae_core(
        copy.deepcopy(source if source is not None else numeric_keys_graph()),
        copy.deepcopy(NUMERIC_DEFINITIONS), options,
    ))


def create_large(source: dict | None = None, options: dict | None = None):
    """A Core for the large-number fixture (M2.5-03b)."""

    return unwrap(create_anae_core(
        copy.deepcopy(source if source is not None else large_number_graph()),
        copy.deepcopy(LARGE_DEFINITIONS), options,
    ))


__all__ = [
    "AMP", "CORE_PYTHON", "DECAY", "DEFINITIONS", "FIXTURES", "FREQUENCY", "GAIN",
    "GRAPH_ID", "HERE", "LARGE_DEFINITIONS", "LAYER", "LOCKED_LAYER",
    "MODULE_CATALOG", "NUMERIC_DEFINITIONS", "OSC", "PLUCK", "REPO_ROOT", "add_layer",
    "add_node", "add_trigger", "chained_graph", "command", "connect", "create",
    "create_large", "create_numeric", "create_result", "error_code", "frequency_of",
    "gain_node", "gain_of", "graph", "initial_graph", "large_node",
    "large_number_graph", "lock_layer", "lock_node", "locked_target_graph",
    "module_catalog", "node_of", "numeric_keys_graph", "numeric_node", "operation",
    "parameter_of", "project_fixture", "remove_connection", "remove_node",
    "remove_timeline_event", "set_envelope", "set_output", "set_parameter",
    "trigger_graph", "unwrap",
]
