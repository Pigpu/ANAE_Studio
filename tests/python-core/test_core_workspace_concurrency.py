"""Workspace concurrency, receipts, undo and number ingress (M2.5-04a).

The M2.5-04 review found that the Python workspace had no shared commit
boundary: each graph command built its own Core, so two threads could both read
revision 0 and both publish. It also bypassed the M2.5-03c number reading on the
document and module entry points. These tests pin both repairs.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import sys
from threading import Barrier
import unittest

import support

from anae_core import workspace
from test_core_project_workspace import document_for, edit, source_definition


def new_workspace(modules: list | None = None):
    created = workspace.create_subgraph_workspace(
        document_for(source_definition()),
        {"modules": modules if modules is not None else support.module_catalog()},
    )
    assert created["ok"], created.get("error")
    return created["value"]


def graph_command(suffix: str, pitch: float, expected_revision: int = 0) -> dict:
    return {
        "schemaVersion": "0.2.0", "type": "graph.apply",
        "graphId": "m04-workspace", "commandId": "pitch-" + suffix,
        "expectedRevision": expected_revision,
        "operations": [{"type": "parameter.set", "nodeId": "call",
                        "parameterId": "pitch", "value": pitch}],
    }


def document_edit(suffix: str, pitch: float, graph_revision: int = 0,
                  definition_revision: int = 0) -> dict:
    return edit("document-" + suffix, [
        {"type": "definition.put",
         "definition": source_definition("anae.subgraph.m04-extra-" + suffix)},
        {"type": "graph.apply",
         "command": graph_command(suffix, pitch, graph_revision)},
    ], graph_revision, definition_revision)


def run_parallel(jobs: list) -> list:
    """Start every job behind one barrier so they really contend."""

    ready = Barrier(len(jobs))

    def submit(job):
        invoke, payload = job
        ready.wait(timeout=5)
        return invoke(payload)

    with ThreadPoolExecutor(max_workers=len(jobs)) as threads:
        return list(threads.map(submit, jobs))


def outcome(result: dict) -> str:
    return "ok" if result["ok"] else result["error"]["code"]


class ConcurrentCommitTests(unittest.TestCase):
    def test_two_graph_commands_on_one_revision_commit_once(self):
        instance = new_workspace()

        results = run_parallel([
            (instance.apply_graph, graph_command("a", 220)),
            (instance.apply_graph, graph_command("b", 550)),
        ])

        self.assertEqual(sorted(outcome(result) for result in results),
                         ["REVISION_CONFLICT", "ok"])
        self.assertEqual(instance.revision()["graphRevision"], 1)

    def test_a_graph_command_and_a_document_transaction_share_the_boundary(self):
        instance = new_workspace()

        results = run_parallel([
            (instance.apply_graph, graph_command("a", 220)),
            (instance.commit, document_edit("b", 550)),
        ])

        self.assertEqual(sorted(outcome(result) for result in results),
                         ["REVISION_CONFLICT", "ok"])
        self.assertEqual(instance.revision()["graphRevision"], 1)

    def test_two_document_transactions_commit_once(self):
        instance = new_workspace()

        results = run_parallel([
            (instance.commit, document_edit("a", 220)),
            (instance.commit, document_edit("b", 550)),
        ])

        self.assertEqual(sorted(outcome(result) for result in results),
                         ["REVISION_CONFLICT", "ok"])
        self.assertEqual(instance.revision()["graphRevision"], 1)
        self.assertEqual(instance.revision()["definitionRevision"], 1)

    def test_one_edit_submitted_twice_runs_once_and_replays(self):
        instance = new_workspace()
        request = document_edit("a", 220)

        results = run_parallel([
            (instance.commit, request),
            (instance.commit, request),
        ])

        self.assertTrue(all(result["ok"] for result in results), results)
        self.assertEqual(sorted(result["value"]["replayed"] for result in results),
                         [False, True])
        self.assertEqual(instance.revision()["definitionRevision"], 1)

    def test_a_snapshot_is_taken_from_one_state(self):
        instance = new_workspace()

        def read_then_commit(_unused=None):
            return instance.snapshot()

        results = run_parallel([
            (instance.commit, document_edit("a", 220)),
            (read_then_commit, None),
        ])
        snapshot = results[1]
        # Every field comes from the same state: the definition revision and the
        # graph revision belong to one published state.
        graph_revision = snapshot["graph"]["revision"]
        definition_count = len(snapshot["subgraphDefinitions"])
        self.assertIn(graph_revision, (0, 1))
        self.assertIn(definition_count, (1, 2))
        if graph_revision == 1:
            self.assertEqual(definition_count, 2)
        else:
            self.assertEqual(definition_count, 1)


class ReadOnlyPreflightTests(unittest.TestCase):
    def test_preflight_does_not_publish_or_take_the_write_path(self):
        instance = new_workspace()
        before = instance.snapshot()

        result = instance.preflight(document_edit("a", 220))

        self.assertTrue(result["ok"], result.get("error"))
        self.assertEqual(instance.snapshot(), before)
        self.assertIsNone(instance.last_document_commit())

    def test_preflight_after_a_commit_reports_the_next_revision(self):
        instance = new_workspace()
        self.assertTrue(instance.commit(document_edit("a", 220))["ok"])

        result = instance.preflight(document_edit("b", 550, graph_revision=1,
                                                  definition_revision=1))

        self.assertTrue(result["ok"], result.get("error"))
        self.assertEqual(result["value"]["revision"]["graphRevision"], 2)


class ReceiptAndUndoTests(unittest.TestCase):
    def test_a_replayed_edit_does_not_advance_the_revision(self):
        instance = new_workspace()
        request = document_edit("a", 220)
        first = instance.commit(request)
        self.assertTrue(first["ok"])
        revision = instance.revision()

        replay = instance.commit(request)

        self.assertTrue(replay["ok"])
        self.assertTrue(replay["value"]["replayed"])
        self.assertEqual(instance.revision(), revision)

    def test_undo_returns_the_previous_state_and_voids_both_id_kinds(self):
        instance = new_workspace()
        request = document_edit("a", 220)
        self.assertTrue(instance.commit(request)["ok"])
        undone = instance.undo()
        self.assertTrue(undone["ok"], undone.get("error"))
        self.assertEqual(instance.definitions()[0]["description"], "Leaf source")

        replay_edit = instance.commit(request)
        self.assertFalse(replay_edit["ok"])
        self.assertEqual(replay_edit["error"]["code"], "INVALID_GRAPH")

        command = graph_command("a", 220)
        replay_command = instance.apply_graph(command)
        self.assertFalse(replay_command["ok"])
        self.assertEqual(replay_command["error"]["code"], "INVALID_GRAPH")

    def test_a_fresh_edit_after_undo_commits(self):
        instance = new_workspace()
        self.assertTrue(instance.commit(document_edit("a", 220))["ok"])
        self.assertTrue(instance.undo()["ok"])
        revision = instance.revision()

        fresh = instance.commit(document_edit(
            "b", 550, graph_revision=revision["graphRevision"],
            definition_revision=revision["definitionRevision"]))

        self.assertTrue(fresh["ok"], fresh.get("error"))
        self.assertEqual(instance.revision()["graphRevision"], revision["graphRevision"] + 1)


class NumberIngressTests(unittest.TestCase):
    """The workspace must read numbers like the Core (M2.5-03c)."""

    def test_a_document_value_is_read_as_a_double(self):
        definition = support.definitions()[0] if hasattr(support, "definitions") else \
            __import__("copy").deepcopy(support.DEFINITIONS[0])
        definition["parameters"][0]["maximum"] = 1e20
        graph = support.initial_graph()
        graph["nodes"][0]["parameters"]["frequency"] = 9007199254740993

        created = workspace.create_subgraph_workspace(
            {"graph": graph, "subgraphDefinitions": []}, {"modules": [definition]})

        self.assertTrue(created["ok"], created.get("error"))
        stored = created["value"].read_graph()["nodes"][0]["parameters"]["frequency"]
        self.assertEqual(stored, 9007199254740992)

    def test_a_value_equal_to_the_module_maximum_after_reading_is_accepted(self):
        definition = __import__("copy").deepcopy(support.DEFINITIONS[0])
        definition["parameters"][0]["maximum"] = 9007199254740992
        graph = support.initial_graph()
        graph["nodes"][0]["parameters"]["frequency"] = 9007199254740993

        created = workspace.create_subgraph_workspace(
            {"graph": graph, "subgraphDefinitions": []}, {"modules": [definition]})

        self.assertTrue(created["ok"], created.get("error"))
        self.assertEqual(
            created["value"].read_graph()["nodes"][0]["parameters"]["frequency"],
            9007199254740992)

    def test_an_injected_module_limit_is_read_as_a_double(self):
        definition = __import__("copy").deepcopy(support.DEFINITIONS[0])
        definition["parameters"][0]["maximum"] = 9007199254740993
        graph = support.initial_graph()
        graph["nodes"][0]["parameters"]["frequency"] = 9007199254740992

        created = workspace.create_subgraph_workspace(
            {"graph": graph, "subgraphDefinitions": []}, {"modules": [definition]})

        self.assertTrue(created["ok"], created.get("error"))

    def test_a_graph_command_value_is_read_as_a_double_in_snapshot_and_receipt(self):
        definition = source_definition()
        definition["parameters"][0]["maximum"] = 1e20
        created = workspace.create_subgraph_workspace(
            document_for(definition), {"modules": support.module_catalog()})
        self.assertTrue(created["ok"], created.get("error"))
        instance = created["value"]
        command = {
            "schemaVersion": "0.2.0", "type": "graph.apply",
            "graphId": "m04-workspace", "commandId": "ingress-command",
            "expectedRevision": 0,
            "operations": [{"type": "parameter.set", "nodeId": "call",
                            "parameterId": "pitch", "value": 9007199254740993}],
        }

        result = instance.apply_graph(command)

        self.assertTrue(result["ok"], result.get("error"))
        self.assertEqual(support.node_of(result["value"], "call")["parameters"]["pitch"],
                         9007199254740992)
        commit = instance.last_commit()
        self.assertEqual(commit["payload"]["operations"][0]["value"], 9007199254740992)


if __name__ == "__main__":
    unittest.main()
