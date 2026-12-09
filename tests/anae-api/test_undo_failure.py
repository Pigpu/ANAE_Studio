"""Undo and atomic-failure tests over HTTP (M2.5-08).

* a failed commands batch leaves the project revision, graph and event stream
  untouched (all-or-nothing Core semantics through HTTP);
* undo advances both revisions monotonically, restores the audio of the state
  before the undone command (identical WAV digest) and permanently voids the
  undone command id;
* a second undo reports ``NOT_FOUND`` (one-step undo contract).

Acceptance: ``python -B -m unittest discover -s tests/anae-api -v`` from the
migration worktree root (see ``support.py``).
"""

from __future__ import annotations

import unittest

import support


class FailureAtomicityTests(support.ApiTestCase):
    """Failed writes publish nothing and change nothing."""

    def test_failed_command_batch_leaves_revision_events_and_state_unchanged(self):
        project = self.build_plain_project("failure-project")
        session_id = project["sessionId"]
        before_sha = support.sha256_bytes(
            self.render(session_id, durationSeconds=0.1).body)
        before_events = self.events(session_id)
        before_graph = self.graph(session_id)["graph"]
        before_revision = self.graph(session_id)["revision"]

        response = self.command(session_id, [
            {"type": "parameter.set", "nodeId": "amp",
             "parameterId": "gain", "value": 0.45},
            {"type": "node.remove", "nodeId": "missing-node"},
        ], command_id="failed-batch")
        support.assert_error(self, response, ("INVALID_GRAPH", "NOT_FOUND"),
                             context="failed batch")

        after = self.graph(session_id)
        self.assertEqual(after["revision"], before_revision,
                         "a failed batch must not advance the revision")
        self.assertEqual(after["graph"], before_graph,
                         "the valid first operation of a failed batch must roll back")
        after_events = self.events(session_id)
        self.assertEqual(after_events["events"], before_events["events"],
                         "a failed batch publishes no event")
        self.assertEqual(after_events["lastSequence"],
                         before_events["lastSequence"])
        self.assertEqual(support.sha256_bytes(
            self.render(session_id, durationSeconds=0.1).body), before_sha,
            "a failed batch must not change the rendered audio")

    def test_failed_document_edit_leaves_definitions_and_events_unchanged(self):
        project = self.build_plain_project("failure-edit-project")
        session_id = project["sessionId"]
        before_events = self.events(session_id)
        before_info = support.assert_ok(
            self, self.client.get(f"/projects/{session_id}"))
        before_snapshot = before_info["snapshot"]

        response = self.client.post(f"/projects/{session_id}/edits", {
            "operations": [
                {"type": "metadata.set", "layout": {"amp": {"x": 3, "y": 4}}},
                {"type": "definition.put",
                 "definition": {"id": "anae.subgraph.not-registered",
                                "version": "0.1.0",
                                "inputs": [], "outputs": [], "parameters": [],
                                "nodes": [], "connections": []}},
            ],
            "editId": "failed-edit"})
        support.assert_error(self, response,
                             ("INVALID_SCHEMA", "INVALID_GRAPH", "UNKNOWN_MODULE"),
                             context="failed document edit")

        after_info = support.assert_ok(
            self, self.client.get(f"/projects/{session_id}"))
        self.assertEqual(after_info["snapshot"], before_snapshot,
                         "a failed transaction must leave the document untouched")
        self.assertEqual(self.events(session_id)["events"], before_events["events"])


class UndoTests(support.ApiTestCase):
    """One-step undo over HTTP."""

    def test_undo_restores_audio_advances_revision_and_voids_command(self):
        project = self.build_plain_project("undo-project")
        session_id = project["sessionId"]
        baseline_graph = self.graph(session_id)["graph"]
        baseline_revision = self.graph(session_id)["revision"]
        baseline_sha = support.sha256_bytes(
            self.render(session_id, durationSeconds=0.1).body)

        command_body = support.parameter_set(0.4, "undo-change", 2)
        applied = support.assert_ok(self, self.client.post(
            f"/projects/{session_id}/commands", command_body),
            context="change gain")
        self.assertEqual(applied["revision"]["graphRevision"], 3)
        changed_sha = support.sha256_bytes(
            self.render(session_id, durationSeconds=0.1).body)
        self.assertNotEqual(changed_sha, baseline_sha,
                            "the edited parameter must be audible")

        undo_response = self.client.post(f"/projects/{session_id}/undo")
        undone = support.assert_ok(self, undo_response, context="undo")
        support.assert_no_store(self, undo_response)
        revision = undone["revision"]
        self.assertEqual(revision["graphId"], "undo-project")
        self.assertGreater(revision["graphRevision"],
                           applied["revision"]["graphRevision"],
                           "undo advances the graph revision monotonically")
        self.assertGreater(revision["definitionRevision"],
                           applied["revision"]["definitionRevision"],
                           "undo advances the definition revision monotonically")
        support.assert_headers(self, undo_response, revision=revision)
        self.assertIn("receipt", undone)

        restored_graph = self.graph(session_id)["graph"]
        self.assertEqual(support.graph_without_identity(restored_graph),
                         support.graph_without_identity(baseline_graph),
                         "undo restores the content before the last command")
        restored_sha = support.sha256_bytes(
            self.render(session_id, durationSeconds=0.1).body)
        self.assertEqual(restored_sha, baseline_sha,
                         "undo restores the audio of the restored content")
        self.assertNotEqual(restored_sha, changed_sha)

        voided = self.client.post(f"/projects/{session_id}/commands",
                                  command_body)
        support.assert_error(self, voided, "INVALID_GRAPH",
                             context="voided command replay")
        self.assertIn("undone", voided.json["error"]["message"].lower())
        self.assertEqual(self.graph(session_id)["revision"], revision,
                         "a voided command replay publishes nothing")

        second = self.client.post(f"/projects/{session_id}/undo")
        support.assert_error(self, second, "NOT_FOUND",
                             context="second undo (one-step contract)")
        self.assertGreaterEqual(revision["graphRevision"],
                                baseline_revision["graphRevision"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
