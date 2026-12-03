import copy
import json
import unittest
from functools import lru_cache
from pathlib import Path

from jsonschema import Draft202012Validator


ROOT = Path(__file__).resolve().parents[2]
SCHEMA_010_PATH = ROOT / "docs" / "contracts" / "anae-0.1.0.schema.json"
SCHEMA_PATH = ROOT / "docs" / "contracts" / "anae-0.2.0.schema.json"
EXAMPLE_010_PATH = ROOT / "docs" / "contracts" / "examples" / "tone-session.json"
EXAMPLE_PATH = ROOT / "docs" / "contracts" / "examples" / "tone-session-0.2.0.json"
SUBGRAPH_FIXTURE_PATH = ROOT / "tests" / "fixtures" / "plan-render" / "subgraph-expanded-0.2.0.json"


def read_json(path):
    def reject_non_json(value):
        raise ValueError(f"{value} is not a JSON number")

    return json.loads(path.read_text(encoding="utf-8"), parse_constant=reject_non_json)


SCHEMA_010 = read_json(SCHEMA_010_PATH)
SCHEMA = read_json(SCHEMA_PATH)
EXAMPLE_010 = read_json(EXAMPLE_010_PATH)
EXAMPLE = read_json(EXAMPLE_PATH)


@lru_cache
def validator_for(name, schema_version="0.2.0"):
    schema = SCHEMA_010 if schema_version == "0.1.0" else SCHEMA
    return Draft202012Validator({
        "$schema": schema["$schema"],
        "$ref": f"#/$defs/{name}",
        "$defs": schema["$defs"],
    })


class DraftContractTests(unittest.TestCase):
    def test_schema_uses_the_declared_metaschema(self):
        Draft202012Validator.check_schema(SCHEMA_010)
        Draft202012Validator.check_schema(SCHEMA)

    def test_0_1_0_example_remains_valid_only_under_its_own_schema(self):
        validator_for("SoundGraph", "0.1.0").validate(EXAMPLE_010["initialGraph"])
        self.assertFalse(validator_for("SoundGraph").is_valid(EXAMPLE_010["initialGraph"]))

    def test_node_lock_state_and_operation_are_typed(self):
        validator_for("SoundGraph").validate(EXAMPLE["lockedGraph"])
        validator_for("EngineCommand").validate(EXAMPLE["lockCommand"])

        invalid_state = copy.deepcopy(EXAMPLE["initialGraph"])
        invalid_state["nodes"][0]["locked"] = "yes"
        self.assertFalse(validator_for("SoundGraph").is_valid(invalid_state))

        invalid_command = copy.deepcopy(EXAMPLE["lockCommand"])
        invalid_command["operations"][0].pop("locked")
        self.assertFalse(validator_for("EngineCommand").is_valid(invalid_command))

        extra_field = copy.deepcopy(EXAMPLE["lockCommand"])
        extra_field["operations"][0]["reason"] = "unexpected"
        self.assertFalse(validator_for("EngineCommand").is_valid(extra_field))

        legacy_with_lock = copy.deepcopy(EXAMPLE_010["initialGraph"])
        legacy_with_lock["nodes"][0]["locked"] = False
        self.assertFalse(validator_for("SoundGraph", "0.1.0").is_valid(legacy_with_lock))

    def test_serialized_examples_match_their_contracts(self):
        entries = {
            "initialGraph": "SoundGraph",
            "finalGraph": "SoundGraph",
            "lockedGraph": "SoundGraph",
            "exampleManifest": "PluginManifest",
            "command": "EngineCommand",
            "lockCommand": "EngineCommand",
            "renderRequest": "RenderRequest",
            "dawCapabilities": "DawCapabilities",
            "dawExportRequest": "DawExportRequest",
            "dawExportResult": "DawExportResult",
        }
        for field, contract in entries.items():
            with self.subTest(field=field):
                validator_for(contract).validate(EXAMPLE[field])
        for definition in EXAMPLE["nodeDefinitions"]:
            validator_for("NodeDefinition").validate(definition)
        for events in EXAMPLE["eventStreams"].values():
            for event in events:
                with self.subTest(event=event["type"]):
                    validator_for("ExecutionEvent").validate(event)

    def test_shape_rejects_incompatible_versions_and_invalid_graph_data(self):
        for changes in (
            {"schemaVersion": "9.0.0"},
            {"seed": -1},
            {"timeline": [{"id": "bad", "type": "trigger", "timeSeconds": -1, "target": {
                "nodeId": "osc", "portId": "gate",
            }}]},
            {"output": {"nodeId": "osc"}},
        ):
            with self.subTest(changes=changes):
                self.assertFalse(validator_for("SoundGraph").is_valid(EXAMPLE["initialGraph"] | changes))

    def test_expanded_subgraph_fixtures_are_valid_0_2_0_data(self):
        fixture = read_json(SUBGRAPH_FIXTURE_PATH)
        validator_for("SoundGraph").validate(fixture["directGraph"])
        validator_for("SoundGraph").validate(fixture["mixerGraph"])
        validator_for("EngineCommand").validate(fixture["command"])

        bad_id = copy.deepcopy(fixture["directGraph"])
        bad_id["nodes"][0]["id"] = "pulse-a::osc"
        self.assertFalse(validator_for("SoundGraph").is_valid(bad_id))

    def test_shape_accepts_empty_editable_project(self):
        graph = EXAMPLE["initialGraph"] | {
            "layers": [], "nodes": [], "connections": [], "timeline": [], "output": None,
        }
        validator_for("SoundGraph").validate(graph)

    def test_shape_rejects_unknown_commands_and_untyped_event_payload(self):
        command = EXAMPLE["command"]
        for operations in ([], [{"type": "exec", "source": "unexpected"}]):
            with self.subTest(operations=operations):
                self.assertFalse(validator_for("EngineCommand").is_valid(command | {"operations": operations}))
        event = EXAMPLE["eventStreams"]["success"][1]
        self.assertFalse(validator_for("ExecutionEvent").is_valid(event | {"sequence": 0}))
        self.assertFalse(validator_for("ExecutionEvent").is_valid(event | {"payload": {"summary": 42}}))
        self.assertFalse(validator_for("ExecutionEvent").is_valid(event | {"payload": {"privateReasoning": "x"}}))

    def test_fixture_evaluation_cannot_claim_measurements(self):
        event = next(
            event for event in EXAMPLE["eventStreams"]["success"]
            if event["type"] == "agent.evaluation"
        )
        modified = copy.deepcopy(event)
        modified["payload"]["evaluation"]["score"] = 0.8
        self.assertFalse(validator_for("ExecutionEvent").is_valid(modified))

    def test_replay_sequences_and_terminal_status_are_consistent(self):
        terminals = {"success": "agent.succeeded", "conflict": "agent.failed", "cancelled": "agent.cancelled"}
        for task_id, events in EXAMPLE["eventStreams"].items():
            with self.subTest(task_id=task_id):
                self.assertEqual([event["sequence"] for event in events], list(range(1, len(events) + 1)))
                self.assertTrue(all(event["taskId"] == task_id for event in events))
                self.assertEqual(events[0]["type"], "agent.started")
                self.assertEqual(events[0]["payload"]["mode"], "mock")
                self.assertEqual(
                    [event["type"] for event in events if event["type"] in terminals.values()],
                    [events[-1]["type"]],
                )
                self.assertEqual(events[-1]["type"], terminals[task_id])

    def test_replay_commit_agrees_with_command_and_snapshots(self):
        initial = EXAMPLE["initialGraph"]
        final = EXAMPLE["finalGraph"]
        command = EXAMPLE["command"]
        streams = EXAMPLE["eventStreams"]
        commits = [event["payload"] for event in streams["success"] if event["type"] == "graph.committed"]
        self.assertEqual(len(commits), 1)
        commit = commits[0]
        self.assertEqual(command["expectedRevision"], initial["revision"])
        self.assertEqual(commit["revision"], initial["revision"] + 1)
        self.assertEqual(commit["revision"], final["revision"])
        self.assertEqual(commit["commandId"], command["commandId"])
        self.assertEqual(commit["operations"], command["operations"])
        self.assertEqual(initial["graphId"], final["graphId"])
        self.assertEqual(final["graphId"], commit["graphId"])
        self.assertEqual(EXAMPLE["renderRequest"]["graph"], final)
        final_nodes = {node["id"]: node for node in final["nodes"]}
        final_connections = {connection["id"]: connection for connection in final["connections"]}
        for operation in commit["operations"]:
            with self.subTest(operation=operation["type"]):
                match operation["type"]:
                    case "node.add":
                        self.assertEqual(final_nodes[operation["node"]["id"]], operation["node"])
                    case "connection.add":
                        connection = operation["connection"]
                        self.assertEqual(final_connections[connection["id"]], connection)
                    case "parameter.set":
                        node = final_nodes[operation["nodeId"]]
                        self.assertEqual(node["parameters"][operation["parameterId"]], operation["value"])
                    case "envelope.set":
                        node = final_nodes[operation["nodeId"]]
                        self.assertEqual(node["envelopes"][operation["parameterId"]], operation["points"])
                    case "output.set":
                        self.assertEqual(final["output"], operation["output"])
                    case operation_type:
                        self.fail(f"Unhandled fixture operation: {operation_type}")
        self.assertTrue(all(event["type"] != "graph.committed" for event in streams["conflict"]))
        self.assertTrue(all(event["type"] != "graph.committed" for event in streams["cancelled"]))


if __name__ == "__main__":
    unittest.main()
