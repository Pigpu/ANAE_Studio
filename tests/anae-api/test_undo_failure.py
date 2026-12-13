"""Undo and atomic-failure tests over HTTP (M2.5-08).

* a failed commands batch leaves the project revision, graph and event stream
  untouched (all-or-nothing Core semantics through HTTP);
* undo advances both revisions monotonically, restores the audio of the state
  before the undone command (identical WAV digest) and permanently voids the
  undone command id;
* the history walks back through every operation and redo replays it in order
  (M2.5-10f-02), while ``GET /history`` reports the usable depth.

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

        second = support.assert_ok(self, self.client.post(f"/projects/{session_id}/undo"),
                                   context="second undo")
        third = support.assert_ok(self, self.client.post(f"/projects/{session_id}/undo"),
                                  context="third undo")
        self.assertTrue(second["graph"]["nodes"], "the build batch is still in this state")
        self.assertEqual(third["graph"]["nodes"], [],
                         "the third undo reaches the document the project was created with")
        fourth = self.client.post(f"/projects/{session_id}/undo")
        support.assert_error(self, fourth, "NOT_FOUND",
                             context="undo past the session baseline")
        self.assertGreaterEqual(revision["graphRevision"],
                                baseline_revision["graphRevision"])

        for label in ("build", "gain", "change"):
            support.assert_ok(self, self.client.post(f"/projects/{session_id}/redo"),
                              context=f"redo {label}")
        changed_graph_now = self.graph(session_id)["graph"]
        self.assertEqual(len(changed_graph_now["nodes"]), len(baseline_graph["nodes"]))
        self.assertEqual(support.sha256_bytes(
            self.render(session_id, durationSeconds=0.1).body), changed_sha,
            "redo restores the audio of the replayed change")


class HistoryEndpointTests(support.ApiTestCase):
    """``GET /history`` and ``POST /redo`` (M2.5-10f-02)."""

    def test_history_reports_depth_and_redo_replays(self):
        project = self.build_plain_project("history-project")
        session_id = project["sessionId"]
        depth = support.assert_ok(self, self.client.get(f"/projects/{session_id}/history"),
                                  context="history depth")
        self.assertGreaterEqual(depth["undoDepth"], 1)
        self.assertEqual(depth["redoDepth"], 0)

        support.assert_ok(self, self.client.post(
            f"/projects/{session_id}/commands",
            support.parameter_set(0.5, "history-change", 2)), context="change")
        undone = support.assert_ok(self, self.client.post(f"/projects/{session_id}/undo"),
                                    context="undo")
        after_undo = support.assert_ok(
            self, self.client.get(f"/projects/{session_id}/history"), context="history after undo")
        self.assertEqual(after_undo["redoDepth"], 1)
        self.assertEqual(after_undo["undoDepth"], depth["undoDepth"])

        redone = support.assert_ok(self, self.client.post(f"/projects/{session_id}/redo"),
                                    context="redo")
        self.assertGreater(redone["revision"]["graphRevision"],
                           undone["revision"]["graphRevision"])
        after_redo = support.assert_ok(
            self, self.client.get(f"/projects/{session_id}/history"), context="history after redo")
        self.assertEqual(after_redo["redoDepth"], 0)
        self.assertEqual(after_redo["undoDepth"], depth["undoDepth"] + 1)

        again = self.client.post(f"/projects/{session_id}/redo")
        support.assert_error(self, again, "NOT_FOUND", context="redo without an undo")

    def test_non_finite_layout_is_rejected_over_http(self):
        project = self.build_plain_project("history-inf-project")
        session_id = project["sessionId"]
        before = support.assert_ok(self, self.client.get(f"/projects/{session_id}"))
        for value in (float("inf"), float("-inf"), float("nan")):
            response = self.client.post(f"/projects/{session_id}/edits", {
                "operations": [{"type": "metadata.set",
                                "layout": {"amp": {"x": value, "y": 1}}}],
                "editId": f"history-inf-{value}"})
            self.assertGreaterEqual(response.status_code, 400)
            support.assert_error(self, response, "INVALID_SCHEMA")
        after = support.assert_ok(self, self.client.get(f"/projects/{session_id}"))
        self.assertEqual(after["snapshot"], before["snapshot"],
                         "rejected layouts must leave the document untouched")
        support.assert_ok(self, self.client.post(f"/projects/{session_id}/save",
                                                 {"path": "history-inf-project.soundgraph.json"}),
                          context="save after rejections")


class GroupedHistoryOverHttpTests(support.ApiTestCase):
    """One user action is one /edits transaction and one history step.

    The Studio sends the node and its placement in one composite edit; these
    tests drive the real service over HTTP and compare the reported history
    depth, the revisions and the document after every phase (M2.5-10h).
    """

    MAX_HISTORY = 50

    def new_session(self, graph_id: str) -> str:
        return self.create_project(graph_id)["sessionId"]

    def composite_add(self, session_id: str, index: int) -> dict:
        graph = self.graph(session_id)
        revision = graph["revision"]
        body = {
            "operations": [
                {"type": "graph.apply", "command": {
                    "schemaVersion": "0.2.0", "type": "graph.apply",
                    "graphId": revision["graphId"],
                    "commandId": f"api-add-{index}",
                    "expectedRevision": revision["graphRevision"],
                    "operations": [{"type": "node.add", "node": {
                        "id": f"gain-{index}", "moduleId": "anae.gain",
                        "moduleVersion": "0.1.0", "layerId": "main",
                        "parameters": {"gain": 0.5}}}],
                }},
                {"type": "metadata.set",
                 "layout": {f"gain-{index}": {"x": 100 + index, "y": 200}}},
            ],
            "editId": f"api-add-{index}",
            "expectedGraphRevision": revision["graphRevision"],
            "expectedDefinitionRevision": revision["definitionRevision"],
        }
        return support.assert_ok(self, self.client.post(
            f"/projects/{session_id}/edits", body), context=f"composite add {index}")

    def history(self, session_id: str) -> dict:
        return support.assert_ok(self, self.client.get(f"/projects/{session_id}/history"),
                                 context="history")

    def undo(self, session_id: str, **expectations) -> dict:
        return support.assert_ok(self, self.client.post(
            f"/projects/{session_id}/undo", expectations or None), context="undo")

    def test_h01_25_composite_edits_and_a_parameter_edit(self):
        session_id = self.new_session("h01-project")
        for index in range(25):
            self.composite_add(session_id, index)
        graph = self.graph(session_id)
        revision = graph["revision"]
        support.assert_ok(self, self.client.post(f"/projects/{session_id}/commands", {
            "operations": [{"type": "parameter.set", "nodeId": "gain-0",
                            "parameterId": "gain", "value": 0.7}],
            "commandId": "h01-parameter",
            "expectedRevision": revision["graphRevision"],
        }), context="parameter edit")
        self.assertEqual(self.history(session_id)["undoDepth"], 26)

        for step in range(25):
            self.undo(session_id)
            self.assertEqual(self.history(session_id)["undoDepth"], 25 - step)
        self.assertEqual(self.history(session_id)["undoDepth"], 1)
        self.undo(session_id)
        depth = self.history(session_id)
        self.assertEqual(depth, {"undoDepth": 0, "redoDepth": 26})
        graph_after = self.graph(session_id)
        self.assertEqual(len(graph_after["graph"]["nodes"]), 0,
                         "undoing every transaction returns to the empty project")
        support.assert_error(self, self.client.post(f"/projects/{session_id}/undo"),
                             "NOT_FOUND", context="undo past the baseline")
        self.assertEqual(self.graph(session_id)["revision"], graph_after["revision"])

    def test_h02_26_composite_edits_then_25_undos(self):
        session_id = self.new_session("h02-project")
        for index in range(26):
            self.composite_add(session_id, index)
        self.assertEqual(self.history(session_id)["undoDepth"], 26)
        for _ in range(25):
            self.undo(session_id)
        self.assertEqual(self.history(session_id)["undoDepth"], 1)
        self.undo(session_id)
        self.assertEqual(self.history(session_id)["undoDepth"], 0)
        self.assertEqual(len(self.graph(session_id)["graph"]["nodes"]), 0,
                         "undoing every transaction returns to the empty project")

    def test_h05_the_cap_drops_whole_transactions(self):
        session_id = self.new_session("h05-project")
        for index in range(self.MAX_HISTORY + 1):
            self.composite_add(session_id, index)
        self.assertEqual(self.history(session_id)["undoDepth"], self.MAX_HISTORY)
        for _ in range(self.MAX_HISTORY):
            self.undo(session_id)
        self.assertEqual(self.history(session_id)["undoDepth"], 0)
        self.assertEqual(len(self.graph(session_id)["graph"]["nodes"]), 1,
                         "51 transactions minus the 50 retained steps leaves exactly one node")
        support.assert_error(self, self.client.post(f"/projects/{session_id}/undo"),
                             "NOT_FOUND", context="undo past the cap")

    def test_h11_a_rejected_composite_edit_changes_nothing(self):
        session_id = self.new_session("h11-project")
        self.composite_add(session_id, 0)
        before = support.assert_ok(self, self.client.get(f"/projects/{session_id}"))
        before_history = self.history(session_id)
        graph = self.graph(session_id)
        revision = graph["revision"]
        response = self.client.post(f"/projects/{session_id}/edits", {
            "operations": [
                {"type": "graph.apply", "command": {
                    "schemaVersion": "0.2.0", "type": "graph.apply",
                    "graphId": revision["graphId"], "commandId": "h11-broken",
                    "expectedRevision": revision["graphRevision"],
                    "operations": [{"type": "node.add", "node": {
                        "id": "ghost-add", "moduleId": "anae.gain",
                        "moduleVersion": "0.1.0", "layerId": "main", "parameters": {}}}],
                }},
                {"type": "metadata.set", "layout": {"missing-node": {"x": 1, "y": 2}}},
            ],
            "editId": "h11-broken",
            "expectedGraphRevision": revision["graphRevision"],
            "expectedDefinitionRevision": revision["definitionRevision"],
        })
        support.assert_error(self, response, "INVALID_SCHEMA", context="broken composite")
        after = support.assert_ok(self, self.client.get(f"/projects/{session_id}"))
        self.assertEqual(after["snapshot"], before["snapshot"])
        self.assertEqual(self.history(session_id), before_history)
        self.assertNotIn("ghost-add", [node["id"] for node in self.graph(session_id)["graph"]["nodes"]])

    def test_h12_stale_expected_revision_is_rejected(self):
        session_id = self.new_session("h12-project")
        self.composite_add(session_id, 0)
        before = support.assert_ok(self, self.client.get(f"/projects/{session_id}"))
        revision = self.graph(session_id)["revision"]
        response = self.client.post(f"/projects/{session_id}/undo", {
            "expectedGraphRevision": revision["graphRevision"] + 10,
            "expectedDefinitionRevision": revision["definitionRevision"],
        })
        support.assert_error(self, response, "REVISION_CONFLICT", context="stale undo")
        after = support.assert_ok(self, self.client.get(f"/projects/{session_id}"))
        self.assertEqual(after["snapshot"], before["snapshot"])
        self.assertEqual(self.history(session_id)["undoDepth"], 1)
        # A client that re-read the revision can undo normally.
        self.undo(session_id, expectedGraphRevision=revision["graphRevision"],
                  expectedDefinitionRevision=revision["definitionRevision"])
        self.assertEqual(self.history(session_id)["undoDepth"], 0)

    def test_h13_two_clients_one_project(self):
        session_id = self.new_session("h13-project")
        self.composite_add(session_id, 0)
        first_revision = self.graph(session_id)["revision"]
        # A second client commits through its own HTTP connection.
        second = support.ApiClient(self.server.base_url)
        graph = self.graph(session_id)
        support.assert_ok(self, second.post(f"/projects/{session_id}/commands", {
            "operations": [{"type": "parameter.set", "nodeId": "gain-0",
                            "parameterId": "gain", "value": 0.25}],
            "commandId": "h13-second-client",
            "expectedRevision": graph["revision"]["graphRevision"],
        }), context="second client edit")
        # The first client still holds the old revision: its undo must conflict.
        stale = self.client.post(f"/projects/{session_id}/undo", {
            "expectedGraphRevision": first_revision["graphRevision"],
            "expectedDefinitionRevision": first_revision["definitionRevision"],
        })
        support.assert_error(self, stale, "REVISION_CONFLICT", context="stale first client undo")
        current = self.graph(session_id)["revision"]
        self.undo(session_id, expectedGraphRevision=current["graphRevision"],
                  expectedDefinitionRevision=current["definitionRevision"])
        self.assertEqual(self.history(session_id)["undoDepth"], 1)

    def test_h17_reopened_project_starts_with_an_empty_history(self):
        session_id = self.new_session("h17-project")
        self.composite_add(session_id, 0)
        self.composite_add(session_id, 1)
        support.assert_ok(self, self.client.post(
            f"/projects/{session_id}/save", {"path": "h17-project.soundgraph.json"}),
            context="save")
        support.assert_ok(self, self.client.post(f"/projects/{session_id}/close"), context="close")
        opened = support.assert_ok(self, self.client.post(
            "/projects/open", {"path": "h17-project.soundgraph.json"}), context="reopen")
        reopened = opened["sessionId"]
        self.assertEqual(self.history(reopened), {"undoDepth": 0, "redoDepth": 0})
        support.assert_error(self, self.client.post(f"/projects/{reopened}/undo"),
                             "NOT_FOUND", context="undo on a reopened project")


_OMIT = object()


class RecordHistorySemanticsOverHttpTests(support.ApiTestCase):
    """M2.5-10j-02: the baseline flag is initialisation-only and cannot bypass
    the redo branch, on both the commands and the edits endpoint."""

    def new_session(self, graph_id: str) -> str:
        return self.create_project(graph_id)["sessionId"]

    def history(self, session_id: str) -> dict:
        return support.assert_ok(self, self.client.get(f"/projects/{session_id}/history"),
                                 context="history")

    def graph(self, session_id: str) -> dict:
        return support.assert_ok(self, self.client.get(f"/projects/{session_id}/graph"),
                                 context="graph")

    def add_gain(self, session_id: str, node_id: str = "amp", gain: float = 0.5,
                 record_history: object = _OMIT, command_id: str = "add-amp") -> tuple:
        revision = self.graph(session_id)["revision"]
        body = {
            "operations": [{"type": "node.add", "node": {
                "id": node_id, "moduleId": "anae.gain", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {"gain": gain}}}],
            "commandId": command_id,
            "expectedRevision": revision["graphRevision"],
        }
        if record_history is not _OMIT:
            body["recordHistory"] = record_history
        return self.client.post(f"/projects/{session_id}/commands", body)

    def set_gain(self, session_id: str, gain: float, command_id: str,
                 record_history: object = _OMIT) -> tuple:
        revision = self.graph(session_id)["revision"]
        body = {
            "operations": [{"type": "parameter.set", "nodeId": "amp",
                            "parameterId": "gain", "value": gain}],
            "commandId": command_id,
            "expectedRevision": revision["graphRevision"],
        }
        if record_history is not _OMIT:
            body["recordHistory"] = record_history
        return self.client.post(f"/projects/{session_id}/commands", body)

    def rename(self, session_id: str, edit_id: str, name: str,
               record_history: object = _OMIT) -> tuple:
        revision = self.graph(session_id)["revision"]
        body = {
            "operations": [{"type": "metadata.set", "nodeNames": {"amp": name}}],
            "editId": edit_id,
            "expectedGraphRevision": revision["graphRevision"],
            "expectedDefinitionRevision": revision["definitionRevision"],
        }
        if record_history is not _OMIT:
            body["recordHistory"] = record_history
        return self.client.post(f"/projects/{session_id}/edits", body)

    def gain_value(self, session_id: str) -> float:
        graph = self.graph(session_id)["graph"]
        node = next(node for node in graph["nodes"] if node["id"] == "amp")
        return node["parameters"]["gain"]

    def test_j17_a_baseline_write_does_not_occupy_a_history_step(self):
        session_id = self.new_session("j17-project")
        support.assert_ok(self, self.add_gain(session_id, record_history=False),
                          context="baseline commands")
        self.assertEqual(self.history(session_id), {"undoDepth": 0, "redoDepth": 0})
        support.assert_error(self, self.client.post(f"/projects/{session_id}/undo"),
                             "NOT_FOUND", context="undo baseline")
        # The edits endpoint has the same baseline semantics.
        support.assert_ok(self, self.rename(session_id, "baseline-edit", "Base",
                                            record_history=False),
                          context="baseline edits")
        self.assertEqual(self.history(session_id), {"undoDepth": 0, "redoDepth": 0})

    def test_j18_commands_non_history_write_cannot_bypass_the_redo_branch(self):
        session_id = self.new_session("j18-project")
        support.assert_ok(self, self.add_gain(session_id, gain=0.5, record_history=False),
                          context="baseline")
        support.assert_ok(self, self.set_gain(session_id, 0.7, "to-0.7"), context="to 0.7")
        self.assertEqual(self.history(session_id), {"undoDepth": 1, "redoDepth": 0})
        support.assert_ok(self, self.client.post(f"/projects/{session_id}/undo"), context="undo")
        self.assertEqual(self.history(session_id), {"undoDepth": 0, "redoDepth": 1})
        self.assertEqual(self.gain_value(session_id), 0.5)
        rejected = self.set_gain(session_id, 0.3, "to-0.3", record_history=False)
        support.assert_error(self, rejected, "INVALID_SCHEMA", context="non-history write")
        self.assertEqual(rejected.json["error"]["path"], "/recordHistory")
        self.assertEqual(self.history(session_id), {"undoDepth": 0, "redoDepth": 1})
        self.assertEqual(self.gain_value(session_id), 0.5)
        support.assert_ok(self, self.client.post(f"/projects/{session_id}/redo"), context="redo")
        self.assertEqual(self.gain_value(session_id), 0.7)

    def test_j19_edits_non_history_write_cannot_bypass_the_redo_branch(self):
        session_id = self.new_session("j19-project")
        support.assert_ok(self, self.add_gain(session_id, record_history=False), context="baseline")
        support.assert_ok(self, self.rename(session_id, "first", "First"), context="first rename")
        support.assert_ok(self, self.client.post(f"/projects/{session_id}/undo"), context="undo")
        self.assertEqual(self.history(session_id), {"undoDepth": 0, "redoDepth": 1})
        rejected = self.rename(session_id, "late-baseline", "Late", record_history=False)
        support.assert_error(self, rejected, "INVALID_SCHEMA", context="non-history edit")
        self.assertEqual(rejected.json["error"]["path"], "/recordHistory")
        self.assertEqual(self.history(session_id), {"undoDepth": 0, "redoDepth": 1})
        support.assert_ok(self, self.client.post(f"/projects/{session_id}/redo"), context="redo")
        # The redo restored the first edit, not the rejected one.
        document = support.assert_ok(self, self.client.get(f"/projects/{session_id}"))
        self.assertEqual(document["snapshot"]["metadata"]["nodeNames"], {"amp": "First"})

    def test_j20_illegal_record_history_types_are_rejected(self):
        session_id = self.new_session("j20-project")
        for bad in ("false", 0, 1, None, [], {}):
            with self.subTest(value=bad):
                command = self.add_gain(session_id, record_history=bad)
                support.assert_error(self, command, "INVALID_SCHEMA", context="commands type")
                edit = self.rename(session_id, "type-edit", "X", record_history=bad)
                support.assert_error(self, edit, "INVALID_SCHEMA", context="edits type")
        self.assertEqual(self.history(session_id), {"undoDepth": 0, "redoDepth": 0})

    def test_j21_baseline_is_allowed_on_a_reopened_project(self):
        session_id = self.new_session("j21-project")
        support.assert_ok(self, self.add_gain(session_id, record_history=False), context="baseline")
        support.assert_ok(self, self.rename(session_id, "first", "First"), context="first")
        support.assert_ok(self, self.client.post(
            f"/projects/{session_id}/save", {"path": "j21-project.soundgraph.json"}),
            context="save")
        support.assert_ok(self, self.client.post(f"/projects/{session_id}/close"), context="close")
        opened = support.assert_ok(self, self.client.post(
            "/projects/open", {"path": "j21-project.soundgraph.json"}), context="reopen")
        reopened = opened["sessionId"]
        self.assertEqual(self.history(reopened), {"undoDepth": 0, "redoDepth": 0})
        support.assert_ok(self, self.rename(reopened, "reopen-baseline", "Base",
                                            record_history=False),
                          context="reopen baseline")
        self.assertEqual(self.history(reopened), {"undoDepth": 0, "redoDepth": 0})

    def test_j22_failed_baseline_transaction_keeps_the_history(self):
        session_id = self.new_session("j22-project")
        revision = self.graph(session_id)["revision"]
        failed = self.client.post(f"/projects/{session_id}/edits", {
            "operations": [{"type": "metadata.set",
                            "layout": {"missing": {"x": 1, "y": 2}}}],
            "editId": "broken-baseline",
            "expectedGraphRevision": revision["graphRevision"],
            "expectedDefinitionRevision": revision["definitionRevision"],
            "recordHistory": False,
        })
        support.assert_error(self, failed, "INVALID_SCHEMA", context="broken baseline")
        self.assertNotEqual(failed.json["error"].get("path"), "/recordHistory")
        self.assertEqual(self.history(session_id), {"undoDepth": 0, "redoDepth": 0})

    def test_j23_receipt_replay_does_not_change_the_history(self):
        session_id = self.new_session("j23-project")
        support.assert_ok(self, self.add_gain(session_id, record_history=False), context="baseline")
        revision = self.graph(session_id)["revision"]
        body = {
            "operations": [{"type": "parameter.set", "nodeId": "amp",
                            "parameterId": "gain", "value": 0.7}],
            "commandId": "replay-command",
            "expectedRevision": revision["graphRevision"],
        }
        support.assert_ok(self, self.client.post(f"/projects/{session_id}/commands", body),
                          context="command")
        depth = self.history(session_id)
        replay = support.assert_ok(self, self.client.post(
            f"/projects/{session_id}/commands", body), context="command replay")
        self.assertTrue(replay["replayed"])
        self.assertEqual(self.history(session_id), depth)
        revision = self.graph(session_id)["revision"]
        edit_body = {
            "operations": [{"type": "metadata.set", "nodeNames": {"amp": "Replay"}}],
            "editId": "replay-edit",
            "expectedGraphRevision": revision["graphRevision"],
            "expectedDefinitionRevision": revision["definitionRevision"],
        }
        support.assert_ok(self, self.client.post(f"/projects/{session_id}/edits", edit_body),
                          context="edit")
        depth = self.history(session_id)
        replay_edit = support.assert_ok(self, self.client.post(
            f"/projects/{session_id}/edits", edit_body), context="edit replay")
        self.assertTrue(replay_edit["replayed"])
        self.assertEqual(self.history(session_id), depth)

    def test_j24_history_cap_counts_only_recorded_transactions(self):
        session_id = self.new_session("j24-project")
        support.assert_ok(self, self.add_gain(session_id, record_history=False), context="baseline")
        for index in range(55):
            support.assert_ok(self, self.set_gain(session_id, 0.5, f"edit-{index}"),
                              context=f"edit {index}")
        self.assertEqual(self.history(session_id)["undoDepth"], 50)
        for _ in range(50):
            support.assert_ok(self, self.client.post(f"/projects/{session_id}/undo"),
                              context="undo")
        self.assertEqual(self.history(session_id)["undoDepth"], 0)
        support.assert_error(self, self.client.post(f"/projects/{session_id}/undo"),
                             "NOT_FOUND", context="undo past cap")


if __name__ == "__main__":
    unittest.main(verbosity=2)
