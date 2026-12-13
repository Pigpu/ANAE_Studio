"""Workspace semantics through the SDK: locks, concurrency, retry, rollback, undo.

The SDK exposes the accepted Workspace/Core semantics verbatim, so this module
pins the contract behaviours an Agent/Studio host depends on:

* lock scope and host lock grants;
* same-revision concurrent commits (exactly one winner, the other
  ``REVISION_CONFLICT``);
* command/edit replay with the same id and content publishes nothing, while the
  same id with different content is ``INVALID_GRAPH``;
* a failed transaction leaves graph/definitions/revision/events unchanged;
* one ordered undo/redo history: a history move restores content and audio,
  advances both revisions, voids the old request ids, and walks back until the
  document the session opened with (M2.5-10f-02);
* read-only queries are detached copies, and independent sessions/Sdk values do
  not share state.

Render-dependent assertions skip cleanly when the native DLL is absent; the
semantic assertions run without it.
"""

from __future__ import annotations

import copy
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor

import support

from anae_sdk import unwrap


def _plain_session(sdk) -> support.ProjectSession:
    session = unwrap(sdk.create_project("sdk-workspace", seed=42))
    unwrap(session.apply_operations(support.plain_operations(), command_id="workspace-build"))
    return session


def _content(graph: dict) -> dict:
    """The graph content without its mutable revision counter."""

    content = copy.deepcopy(graph)
    content.pop("revision", None)
    return content


class LockTests(unittest.TestCase):
    def test_locked_node_blocks_edits_and_state_is_unchanged(self):
        sdk = support.new_sdk(allow_node_lock=True)
        self.addCleanup(sdk.close)
        session = _plain_session(sdk)
        support.assert_ok(self, session.apply_operations(
            [{"type": "node.lock.set", "nodeId": "amp", "locked": True}],
            command_id="workspace-lock"), "lock node")
        revision_before = session.revision()
        graph_before = session.read_graph()
        events_before = support.event_records(session)
        refused = session.apply_operations(
            [{"type": "parameter.set", "nodeId": "amp", "parameterId": "gain",
              "value": 0.1}], command_id="workspace-edit-locked")
        support.assert_public_error(self, refused, "LOCKED_SCOPE")
        self.assertEqual(session.revision(), revision_before)
        self.assertEqual(session.read_graph(), graph_before)
        self.assertEqual(support.event_records(session), events_before)
        self.assertEqual(
            next(node for node in session.read_graph()["nodes"] if node["id"] == "amp")
            ["parameters"]["gain"], 0.2)
        # The lock also protects node removal and output changes.
        support.assert_public_error(
            self, session.apply_operations(
                [{"type": "node.remove", "nodeId": "amp"}],
                command_id="workspace-remove-locked"), "LOCKED_SCOPE")
        support.assert_public_error(
            self, session.apply_operations(
                [{"type": "output.set", "output": None}],
                command_id="workspace-output-locked"), "LOCKED_SCOPE")

    def test_host_grants_control_lock_commands(self):
        no_grant = support.new_sdk()
        self.addCleanup(no_grant.close)
        session = _plain_session(no_grant)
        support.assert_public_error(self, session.apply_operations(
            [{"type": "node.lock.set", "nodeId": "amp", "locked": True}],
            command_id="grant-node"), "LOCKED_SCOPE")
        support.assert_public_error(self, session.apply_operations(
            [{"type": "layer.lock.set", "layerId": "main", "locked": True}],
            command_id="grant-layer"), "LOCKED_SCOPE")
        self.assertEqual(session.revision()["graphRevision"], 1,
                         "refused lock commands publish nothing")
        granted = support.new_sdk(allow_node_lock=True, allow_layer_lock=True)
        self.addCleanup(granted.close)
        granted_session = _plain_session(granted)
        support.assert_ok(self, granted_session.apply_operations(
            [{"type": "node.lock.set", "nodeId": "amp", "locked": True}],
            command_id="grant-node"), "node lock with grant")
        support.assert_ok(self, granted_session.apply_operations(
            [{"type": "layer.lock.set", "layerId": "main", "locked": True}],
            command_id="grant-layer"), "layer lock with grant")
        self.assertEqual(granted_session.revision()["graphRevision"], 3)
        locked_graph = granted_session.read_graph()
        amp = next(node for node in locked_graph["nodes"] if node["id"] == "amp")
        self.assertTrue(amp.get("locked"))
        layer = locked_graph["layers"][0]
        self.assertTrue(layer["locked"])


class ConcurrencyTests(unittest.TestCase):
    def test_same_revision_concurrent_commits_have_exactly_one_winner(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = _plain_session(sdk)
        revision = session.revision()["graphRevision"]
        barrier = threading.Barrier(2)

        def edit(value: float, command_id: str) -> dict:
            barrier.wait(timeout=10)
            return session.apply_operations(
                [{"type": "parameter.set", "nodeId": "amp",
                  "parameterId": "gain", "value": value}],
                command_id=command_id, expected_revision=revision)

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = [future.result() for future in (
                pool.submit(edit, 0.3, "race-a"),
                pool.submit(edit, 0.6, "race-b"),
            )]
        successes = [result for result in results if result["ok"]]
        failures = [result for result in results if not result["ok"]]
        self.assertEqual(len(successes), 1,
                         f"exactly one same-revision commit must win: {results}")
        self.assertEqual(len(failures), 1)
        support.assert_public_error(self, failures[0], "REVISION_CONFLICT")
        self.assertEqual(session.revision()["graphRevision"], revision + 1)
        committed = [event for event in support.event_records(session)
                     if event["type"] == "graph.committed"]
        self.assertEqual(len(committed), 2,
                         "one build commit plus exactly one race winner")
        self.assertEqual(committed[-1]["revision"], session.revision())


class RetryTests(unittest.TestCase):
    def test_command_retry_with_same_content_replays_without_new_event(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = _plain_session(sdk)
        revision = session.revision()["graphRevision"]
        command = support.parameter_command(0.5, "retry-command", revision,
                                            graph_id="sdk-workspace")
        first = support.assert_ok(self, session.apply(command), "first command")
        revision_after = session.revision()
        commit_after = session.last_commit()
        events_after = support.event_records(session)
        replay = support.assert_ok(self, session.apply(copy.deepcopy(command)),
                                   "command replay")
        self.assertEqual(replay, first)
        self.assertEqual(session.revision(), revision_after,
                         "a replay does not advance the revision")
        self.assertEqual(session.last_commit(), commit_after,
                         "a replay keeps the stored commit receipt")
        self.assertEqual(support.event_records(session), events_after,
                         "a replay publishes no duplicate event")
        changed = copy.deepcopy(command)
        changed["operations"][0]["value"] = 0.75
        support.assert_public_error(self, session.apply(changed), "INVALID_GRAPH")

    def test_edit_retry_with_same_content_replays_without_new_event(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = _plain_session(sdk)
        revision = session.revision()
        edit = session.build_edit(
            [{"type": "metadata.set", "layout": {"amp": {"x": 5, "y": 6}}}],
            edit_id="retry-edit",
            expected_graph_revision=revision["graphRevision"],
            expected_definition_revision=revision["definitionRevision"])
        first = support.assert_ok(self, session.commit(edit), "first edit")
        revision_after = session.revision()
        receipt_after = session.last_receipt()
        events_after = support.event_records(session)
        replay = support.assert_ok(self, session.commit(copy.deepcopy(edit)),
                                   "edit replay")
        self.assertTrue(replay["replayed"])
        self.assertEqual(session.revision(), revision_after)
        self.assertEqual(session.last_receipt(), receipt_after,
                         "a replay returns the stored receipt")
        self.assertEqual(support.event_records(session), events_after)
        changed = session.build_edit(
            [{"type": "metadata.set", "layout": {"amp": {"x": 7, "y": 8}}}],
            edit_id="retry-edit",
            expected_graph_revision=revision["graphRevision"],
            expected_definition_revision=revision["definitionRevision"])
        support.assert_public_error(self, session.commit(changed), "INVALID_GRAPH")


class RollbackTests(unittest.TestCase):
    def test_failed_graph_batch_leaves_graph_revision_and_events_unchanged(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = _plain_session(sdk)
        revision_before = session.revision()
        graph_before = session.read_graph()
        events_before = support.event_records(session)
        refused = session.apply_operations([
            {"type": "parameter.set", "nodeId": "amp", "parameterId": "gain",
             "value": 0.45},
            {"type": "node.remove", "nodeId": "missing"},
        ], command_id="rollback-batch")
        support.assert_public_error(self, refused, ("INVALID_GRAPH", "NOT_FOUND"))
        self.assertEqual(session.revision(), revision_before)
        self.assertEqual(session.read_graph(), graph_before)
        self.assertEqual(session.definitions(), [])
        self.assertEqual(support.event_records(session), events_before)

    def test_failed_document_transaction_leaves_definitions_and_events_unchanged(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = unwrap(sdk.create_project("rollback-document"))
        support.assert_ok(self, session.apply_operations(
            support.plain_operations(), command_id="rollback-build"), "build")
        revision_before = session.revision()
        graph_before = session.read_graph()
        definitions_before = session.definitions()
        events_before = support.event_records(session)
        definition = support.subgraph_definition("anae.subgraph.rollback")
        # The staged definition is valid, but the graph command inside the same
        # transaction fails (unknown module): nothing may be published.
        graph_command = session.build_command([
            {"type": "node.add", "node": {
                "id": "bad", "moduleId": "anae.subgraph.not-registered",
                "moduleVersion": "0.1.0", "layerId": "main", "parameters": {}}},
        ], command_id="rollback-graph-command")
        refused = session.commit_operations([
            {"type": "definition.put", "definition": definition},
            {"type": "graph.apply", "command": graph_command},
        ], edit_id="rollback-definitions")
        support.assert_public_error(self, refused, "UNKNOWN_MODULE")
        self.assertEqual(session.revision(), revision_before)
        self.assertEqual(session.definitions(), definitions_before)
        self.assertEqual(session.read_graph(), graph_before)
        self.assertEqual(support.event_records(session), events_before)


class UndoTests(unittest.TestCase):
    def test_undo_restores_content_and_audio_and_voids_ids(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = _plain_session(sdk)
        baseline_graph = session.read_graph()
        revision_before_change = session.revision()
        if support.HAS_LIBRARY:
            baseline_audio = support.assert_ok(
                self, session.render(duration_seconds=0.1), "baseline audio")
        command = support.parameter_command(0.5, "undo-change",
                                            revision_before_change["graphRevision"],
                                            graph_id="sdk-workspace")
        support.assert_ok(self, session.apply(command), "change gain")
        changed_revision = session.revision()
        self.assertGreater(changed_revision["graphRevision"],
                           revision_before_change["graphRevision"])
        changed_graph = session.read_graph()
        self.assertNotEqual(changed_graph, baseline_graph)
        if support.HAS_LIBRARY:
            changed_audio = support.assert_ok(
                self, session.render(duration_seconds=0.1), "changed audio")
            self.assertNotEqual(changed_audio["wav"], baseline_audio["wav"],
                                "the edited parameter must be audible")

        undone = support.assert_ok(self, session.undo(), "undo")
        restored = session.revision()
        self.assertEqual(restored["graphId"], changed_revision["graphId"])
        self.assertGreater(restored["graphRevision"], changed_revision["graphRevision"],
                           "undo advances the graph revision monotonically")
        self.assertGreater(restored["definitionRevision"],
                           changed_revision["definitionRevision"],
                           "undo advances the definition revision monotonically")
        self.assertEqual(_content(session.read_graph()), _content(baseline_graph),
                         "undo restores the content before the last mutation")
        # M2.5-10f-02: the history now walks back through every operation. The
        # build command was the first operation of this session, so the second
        # undo returns to the empty document the project was created with.
        second = support.assert_ok(self, session.undo(), "second undo")
        self.assertEqual(second["graph"]["nodes"], [],
                         "the second undo reaches the document before the build command")
        support.assert_public_error(self, session.undo(), "NOT_FOUND")
        support.assert_ok(self, session.redo(), "redo the build")
        support.assert_ok(self, session.redo(), "redo the change")
        self.assertEqual(_content(session.read_graph()), _content(changed_graph),
                         "redo replays the undone operations in order")
        # The undone command id is voided and can never write again.
        replay = session.apply(copy.deepcopy(command))
        support.assert_public_error(self, replay, "INVALID_GRAPH")
        self.assertEqual(session.revision()["graphId"], restored["graphId"],
                         "a voided replay publishes nothing")
        self.assertEqual(undone["revision"]["graphId"], restored["graphId"])
        self.assertEqual(len(support.events_of_type(session, "graph.undone")), 2)
        self.assertEqual(len(support.events_of_type(session, "graph.redone")), 2)

        if support.HAS_LIBRARY:
            redone_audio = support.assert_ok(
                self, session.render(duration_seconds=0.1), "redone audio")
            self.assertEqual(redone_audio["wav"], changed_audio["wav"],
                             "redo restores the audio of the replayed content")


class RecordHistorySemanticsTests(unittest.TestCase):
    """M2.5-10j-02: recordHistory=false is only an initialisation baseline."""

    def test_sdk_passes_the_baseline_flag_and_rejects_it_after_history(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = unwrap(sdk.create_project("sdk-baseline", seed=42))
        baseline = session.commit_operations(
            [{"type": "metadata.set", "nodeNames": {}}],
            edit_id="sdk-baseline", record_history=False)
        self.assertTrue(baseline["ok"], baseline.get("error"))
        self.assertEqual(session.history()["value"], {"undoDepth": 0, "redoDepth": 0})

        recorded = session.commit_operations(
            [{"type": "metadata.set", "layout": {}}],
            edit_id="sdk-recorded",
            expected_graph_revision=session.revision()["graphRevision"],
            expected_definition_revision=session.revision()["definitionRevision"])
        self.assertTrue(recorded["ok"], recorded.get("error"))
        rejected = session.commit_operations(
            [{"type": "metadata.set", "layout": {}}],
            edit_id="sdk-late-baseline",
            expected_graph_revision=session.revision()["graphRevision"],
            expected_definition_revision=session.revision()["definitionRevision"],
            record_history=False)
        self.assertFalse(rejected["ok"])
        self.assertEqual(rejected["error"]["code"], "INVALID_SCHEMA")
        self.assertEqual(rejected["error"]["path"].lstrip("/"), "recordHistory")
        self.assertEqual(session.history()["value"], {"undoDepth": 1, "redoDepth": 0})

        # The redo branch is protected the same way through the SDK.
        self.assertTrue(session.undo()["ok"])
        self.assertEqual(session.history()["value"], {"undoDepth": 0, "redoDepth": 1})
        branch_rejected = session.commit_operations(
            [{"type": "metadata.set", "layout": {}}],
            edit_id="sdk-branch-baseline",
            expected_graph_revision=session.revision()["graphRevision"],
            expected_definition_revision=session.revision()["definitionRevision"],
            record_history=False)
        self.assertFalse(branch_rejected["ok"])
        self.assertEqual(session.history()["value"], {"undoDepth": 0, "redoDepth": 1})
        self.assertTrue(session.redo()["ok"])

        # An illegal flag type is rejected before any state changes.
        typed = session.commit_operations(
            [{"type": "metadata.set", "layout": {}}],
            edit_id="sdk-typed-baseline",
            expected_graph_revision=session.revision()["graphRevision"],
            expected_definition_revision=session.revision()["definitionRevision"],
            record_history="false")
        self.assertFalse(typed["ok"])
        self.assertEqual(typed["error"]["code"], "INVALID_SCHEMA")
        self.assertEqual(session.history()["value"], {"undoDepth": 1, "redoDepth": 0})


class MultiStepHistoryTests(unittest.TestCase):
    """M2.5-10f-02: one ordered undo/redo history for every operation kind."""

    definition = {
        "schemaVersion": "0.2.0",
        "id": "anae.subgraph.sdk-history",
        "version": "0.1.0",
        "description": "History fixture",
        "inputs": [],
        "outputs": [{"id": "audioOut", "kind": "audio",
                     "source": {"nodeId": "osc", "portId": "audioOut"}}],
        "parameters": [],
        "nodes": [{"id": "osc", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
                   "parameters": {"frequency": 330}}],
        "connections": [],
    }

    def _session(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = _plain_session(sdk)
        support.assert_ok(self, session.commit_operations(
            [{"type": "definition.put", "definition": self.definition}],
            edit_id="history-definition"), "definition")
        return session

    def _gain(self, session, value: float, command_id: str):
        revision = session.revision()
        command = support.parameter_command(
            value, command_id, revision["graphRevision"], graph_id="sdk-workspace")
        return support.assert_ok(self, session.apply(command), f"gain {value}")

    def test_undo_walks_back_through_several_steps_and_redo_replays_them(self):
        session = self._session()
        self._gain(session, 0.4, "history-gain-1")
        self._gain(session, 0.6, "history-gain-2")
        support.assert_ok(self, session.commit_operations(
            [{"type": "metadata.set", "nodeNames": {"amp": "Main amp"}}],
            edit_id="history-name"), "name")
        # build command, definition.put, two gains, one metadata edit
        self.assertEqual(unwrap(session.history()), {"undoDepth": 5, "redoDepth": 0})

        names = []
        for _ in range(3):
            support.assert_ok(self, session.undo(), "undo")
            names.append(session.metadata()["nodeNames"])
        self.assertNotIn("Main amp", names[0])
        self.assertFalse(names[2])
        self.assertEqual(unwrap(session.history()), {"undoDepth": 2, "redoDepth": 3})

        for _ in range(3):
            support.assert_ok(self, session.redo(), "redo")
        self.assertEqual(session.metadata()["nodeNames"], {"amp": "Main amp"})
        self.assertEqual(unwrap(session.history()), {"undoDepth": 5, "redoDepth": 0})
        support.assert_public_error(self, session.redo(), "NOT_FOUND")

    def test_undo_restores_a_removed_definition(self):
        session = self._session()
        baseline = _content(session.read_graph())
        support.assert_ok(self, session.commit_operations(
            [{"type": "definition.remove", "id": self.definition["id"],
              "version": self.definition["version"]}],
            edit_id="history-remove"), "remove")
        self.assertEqual(session.definitions(), [])

        support.assert_ok(self, session.undo(), "undo remove")
        self.assertEqual(len(session.definitions()), 1)
        self.assertEqual(_content(session.read_graph()), baseline)

        support.assert_ok(self, session.redo(), "redo remove")
        self.assertEqual(session.definitions(), [])
        revision = session.revision()
        self.assertGreaterEqual(revision["definitionRevision"], 2)

    def test_new_edit_after_undo_discards_redo(self):
        session = self._session()
        self._gain(session, 0.4, "history-gain")
        support.assert_ok(self, session.undo(), "undo")
        self.assertEqual(unwrap(session.history())["redoDepth"], 1)
        self._gain(session, 0.8, "history-gain-new")
        self.assertEqual(unwrap(session.history()), {"undoDepth": 3, "redoDepth": 0})
        support.assert_public_error(self, session.redo(), "NOT_FOUND")

    def test_history_is_published_as_events(self):
        session = self._session()
        cursor = session.last_sequence()
        self._gain(session, 0.4, "history-gain")
        support.assert_ok(self, session.undo(), "undo")
        support.assert_ok(self, session.redo(), "redo")
        events = unwrap(session.events(cursor))["events"]
        types = [event["type"] for event in events]
        self.assertEqual(types.count("graph.undone"), 1)
        self.assertEqual(types.count("graph.redone"), 1)

    def test_sessions_keep_independent_histories(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        first = _plain_session(sdk)
        second = _plain_session(sdk)
        self._gain(first, 0.4, "history-first")
        self.assertEqual(unwrap(first.history())["undoDepth"], 2)
        self.assertEqual(unwrap(second.history())["undoDepth"], 1)
        support.assert_ok(self, first.undo(), "first undo")
        self.assertEqual(unwrap(second.history())["undoDepth"], 1)


class ReadOnlyQueryTests(unittest.TestCase):
    def test_queries_return_detached_copies(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = _plain_session(sdk)
        expected_graph = session.read_graph()
        expected_document = session.read_document()
        expected_metadata = session.metadata()
        graph = session.read_graph()
        graph["nodes"][0]["parameters"]["frequency"] = 99999
        graph["output"] = None
        document = session.read_document()
        document["graph"]["nodes"][0]["parameters"]["frequency"] = 88888
        document["subgraphDefinitions"].append({"id": "injected"})
        snapshot = session.snapshot()
        snapshot["graph"]["nodes"][0]["parameters"]["frequency"] = 77777
        definitions = session.definitions()
        definitions.append({"id": "injected"})
        assets = session.assets()
        assets.append({"assetId": "injected"})
        metadata = session.metadata()
        metadata.setdefault("layout", {})["injected"] = True
        modules = session.modules()
        modules[0]["description"] = "mutated"
        queries = support.assert_ok(self, session.graph_query(), "graph_query")
        queries["graph"]["nodes"][0]["parameters"]["frequency"] = 66666
        self.assertEqual(session.read_graph(), expected_graph,
                         "mutating a returned graph must not change the session")
        self.assertEqual(session.read_document(), expected_document)
        self.assertEqual(session.metadata(), expected_metadata)
        self.assertEqual(session.definitions(), [])
        self.assertEqual(session.assets(), [])
        self.assertEqual(session.snapshot()["revision"], session.revision())


class InstanceIsolationTests(unittest.TestCase):
    def test_two_sdk_values_and_sessions_do_not_share_state(self):
        first_sdk = support.new_sdk()
        self.addCleanup(first_sdk.close)
        second_sdk = support.new_sdk()
        self.addCleanup(second_sdk.close)
        first = _plain_session(first_sdk)
        second = _plain_session(second_sdk)
        # Each Sdk keeps its own session registry (both may use the same
        # per-process counter, but the session objects are unrelated).
        self.assertIsNot(unwrap(first_sdk.session(first.session_id)),
                         unwrap(second_sdk.session(second.session_id)))
        self.assertEqual(unwrap(first_sdk.session(first.session_id)).session_id,
                         first.session_id)
        self.assertEqual(first.revision()["graphId"], "sdk-workspace")
        self.assertEqual(second.revision()["graphId"], "sdk-workspace")
        support.assert_ok(self, first.apply_operations(
            [{"type": "parameter.set", "nodeId": "amp", "parameterId": "gain",
              "value": 0.1}], command_id="isolate-first"), "edit first")
        self.assertEqual(first.revision()["graphRevision"], 2)
        self.assertEqual(second.revision()["graphRevision"], 1,
                         "editing one session must not advance another")
        self.assertNotEqual(first.read_graph(), second.read_graph())
        self.assertEqual(second.revision(),
                         {"graphId": "sdk-workspace", "graphRevision": 1,
                          "definitionRevision": 0})
        support.assert_ok(self, second.apply_operations(
            [{"type": "parameter.set", "nodeId": "amp", "parameterId": "gain",
              "value": 0.9}], command_id="isolate-second"), "edit second")
        first_gain = next(node for node in first.read_graph()["nodes"]
                          if node["id"] == "amp")["parameters"]["gain"]
        second_gain = next(node for node in second.read_graph()["nodes"]
                           if node["id"] == "amp")["parameters"]["gain"]
        self.assertEqual((first_gain, second_gain), (0.1, 0.9))
        # The two Sdk registries are independent too.
        support.assert_ok(self, first_sdk.register_modules(
            [support.define_module("anae.test.isolated")]), "register first")
        self.assertFalse(second_sdk.describe_module("anae.test.isolated", "0.1.0")["ok"])
        self.assertEqual(len(second_sdk.list_modules()["value"]), 28)


if __name__ == "__main__":
    unittest.main()
