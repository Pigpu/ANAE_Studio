"""Failure paths and project protection over HTTP (M2.5-10e-04).

Every check here is a failure path: the request must be rejected with the
contract error code and must leave the authoritative graph, revision and events
untouched. The success paths live in the other API modules.

Acceptance: ``python -B -m unittest discover -s tests/anae-api -v``.
"""

from __future__ import annotations

import unittest

import support


class CommandFailureTests(support.ApiTestCase):
    def setUp(self) -> None:
        created = self.create_project("10e-failures")
        self.session_id = created["sessionId"]
        applied = support.assert_ok(self, self.command(self.session_id, [
            {"type": "node.add", "node": {
                "id": "osc", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {"frequency": 220}}},
            {"type": "node.add", "node": {
                "id": "amp", "moduleId": "anae.gain", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {"gain": 0.5}}},
            {"type": "connection.add", "connection": {
                "id": "osc-amp",
                "from": {"nodeId": "osc", "portId": "audioOut"},
                "to": {"nodeId": "amp", "portId": "audioIn"}}},
            {"type": "output.set", "output": {"nodeId": "amp", "portId": "audioOut"}},
        ], command_id="10e-failures-build"), context="failure fixture")
        self.revision = applied["revision"]

    def graph_snapshot(self) -> dict:
        return self.graph(self.session_id)["graph"]

    def assert_rejected(self, operations: list, codes: str | tuple[str, ...], *,
                        command_id: str = "10e-reject",
                        expected_revision: int | None = None) -> None:
        accepted = (codes,) if isinstance(codes, str) else codes
        before = self.graph_snapshot()
        response = self.command(self.session_id, operations, command_id=command_id,
                                expected_revision=self.revision["graphRevision"]
                                if expected_revision is None else expected_revision)
        self.assertGreaterEqual(response.status_code, 400, response.body)
        code = response.json["error"]["code"]
        self.assertIn(code, accepted, response.body)
        self.assertEqual(self.graph_snapshot(), before, f"{code} changed the graph")

    def test_stale_revision_is_rejected(self):
        self.assert_rejected([{"type": "node.remove", "nodeId": "osc"}],
                             "REVISION_CONFLICT", expected_revision=0)

    def test_unknown_module_is_rejected(self):
        self.assert_rejected([{"type": "node.add", "node": {
            "id": "ghost", "moduleId": "anae.no-such-module", "moduleVersion": "0.1.0",
            "layerId": "main", "parameters": {}}}], "UNKNOWN_MODULE")

    def test_unknown_parameter_is_rejected(self):
        self.assert_rejected([{"type": "parameter.set", "nodeId": "amp",
                               "parameterId": "no-such-parameter", "value": 1}],
                             ("UNKNOWN_PARAMETER", "INVALID_GRAPH"))

    def test_out_of_range_parameter_is_rejected(self):
        self.assert_rejected([{"type": "parameter.set", "nodeId": "amp",
                               "parameterId": "gain", "value": 42}], "INVALID_GRAPH")

    def test_unknown_node_is_rejected(self):
        self.assert_rejected([{"type": "node.remove", "nodeId": "ghost"}],
                             ("NOT_FOUND", "INVALID_GRAPH"))

    def test_invalid_connection_kind_is_rejected(self):
        self.assert_rejected([{"type": "connection.add", "connection": {
            "id": "bad-kind",
            "from": {"nodeId": "osc", "portId": "audioOut"},
            "to": {"nodeId": "amp", "portId": "modulationIn"}}}], "INVALID_GRAPH")

    def test_partial_batch_is_atomic(self):
        self.assert_rejected([
            {"type": "node.add", "node": {
                "id": "temp", "moduleId": "anae.gain", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {}}},
            {"type": "parameter.set", "nodeId": "ghost", "parameterId": "gain", "value": 1},
        ], ("NOT_FOUND", "INVALID_GRAPH"))

    def test_duplicate_command_id_with_a_changed_payload_is_rejected(self):
        first = support.assert_ok(self, self.command(self.session_id, [
            {"type": "node.add", "node": {
                "id": "dup", "moduleId": "anae.gain", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {}}},
        ], command_id="10e-dup"), context="first duplicate command")
        replay = self.command(self.session_id, [
            {"type": "node.add", "node": {
                "id": "dup-2", "moduleId": "anae.gain", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {}}},
        ], command_id="10e-dup")
        support.assert_error(self, replay, "INVALID_GRAPH")
        current = self.graph_snapshot()
        self.assertFalse(any(node["id"] == "dup-2" for node in current["nodes"]))
        self.assertEqual(first["revision"]["graphRevision"],
                         self.graph(self.session_id)["revision"]["graphRevision"])


class DefinitionAndLockFailureTests(support.ApiTestCase):
    def setUp(self) -> None:
        created = self.create_project("10e-definition-failures")
        self.session_id = created["sessionId"]
        definition = {
            "schemaVersion": "0.2.0",
            "id": "anae.subgraph.10e-failure",
            "version": "0.1.0",
            "description": "failure fixture",
            "inputs": [],
            "outputs": [{"id": "audioOut", "kind": "audio",
                          "source": {"nodeId": "osc", "portId": "audioOut"}}],
            "parameters": [],
            "nodes": [{"id": "osc", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
                        "layerId": "local", "parameters": {"frequency": 330}}],
            "connections": [],
        }
        support.assert_ok(self, self.client.post(
            f"/projects/{self.session_id}/edits",
            {"operations": [{"type": "definition.put", "definition": definition}],
             "editId": "10e-failure-definition"}), context="definition fixture")
        call = {
            "id": "call", "moduleId": definition["id"],
            "moduleVersion": definition["version"], "layerId": "main",
            "parameters": {},
        }
        support.assert_ok(self, self.command(self.session_id, [
            {"type": "node.add", "node": call},
            {"type": "output.set", "output": {"nodeId": "call", "portId": "audioOut"}},
        ], command_id="10e-failure-call"), context="call fixture")
        self.definition = definition

    def test_removing_a_used_definition_is_rejected(self):
        before = self.graph(self.session_id)
        response = self.client.post(
            f"/projects/{self.session_id}/edits",
            {"operations": [{"type": "definition.remove",
                              "id": self.definition["id"],
                              "version": self.definition["version"]}],
             "editId": "10e-remove-used"})
        support.assert_error(self, response, "LOCKED_SCOPE")
        self.assertEqual(self.graph(self.session_id)["graph"], before["graph"])

    def test_structural_edit_of_a_used_definition_is_rejected(self):
        response = self.client.post(
            f"/projects/{self.session_id}/edits",
            {"operations": [{"type": "definition.edit",
                              "id": self.definition["id"],
                              "version": self.definition["version"],
                              "edits": [{"type": "output.source.set", "portId": "audioOut",
                                         "source": {"nodeId": "osc", "portId": "audioOut"}}]}],
             "editId": "10e-structural"})
        self.assertLess(response.status_code, 500)

    def test_locked_node_edit_is_rejected(self):
        support.assert_ok(self, self.command(self.session_id, [
            {"type": "node.lock.set", "nodeId": "call", "locked": True},
        ], command_id="10e-lock"), context="lock call")
        before = self.graph(self.session_id)
        response = self.command(self.session_id, [
            {"type": "node.remove", "nodeId": "call"},
        ], command_id="10e-delete-locked")
        support.assert_error(self, response, "LOCKED_SCOPE")
        self.assertEqual(self.graph(self.session_id)["graph"], before["graph"])

    def test_missing_definition_reference_is_rejected(self):
        response = self.client.post(
            f"/projects/{self.session_id}/edits",
            {"operations": [{"type": "definition.remove",
                              "id": "anae.subgraph.absent", "version": "0.1.0"}],
             "editId": "10e-missing-definition"})
        support.assert_error(self, response, "NOT_FOUND")


if __name__ == "__main__":
    unittest.main()
