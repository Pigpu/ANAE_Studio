"""07b: graph command commit boundary and event publication.

Regression for the Tech Leader probe in ``work/m2-5-fastapi/probe-tl-07a-08.py``:
the workspace has already committed a graph command when the SDK pauses before
publishing its event, and a concurrent undo/document commit runs. Both operations
must succeed, and the event stream must contain the graph commit once, before the
overlap event, in revision order.
"""

from __future__ import annotations

import threading
import time
import unittest
from unittest.mock import patch

import support
from anae_sdk import sdk_failure, unwrap


class CommitBoundaryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.sdk = support.new_sdk()
        self.session = support.plain_session(self, self.sdk)

    def tearDown(self) -> None:
        self.sdk.close()

    # -- helpers ---------------------------------------------------------

    def _pause_apply_after_core(self, command):
        """Run the command via the real workspace, then pause before returning."""

        original = self.session._workspace.apply_graph
        entered = threading.Event()
        release = threading.Event()
        holder: dict = {}

        def paused(applied_command, **kwargs):
            holder["result"] = original(applied_command, **kwargs)
            entered.set()
            release.wait(10)
            return holder["result"]

        patcher = patch.object(self.session._workspace, "apply_graph", paused)
        patcher.start()
        self.addCleanup(patcher.stop)
        thread = threading.Thread(
            target=lambda: holder.update(apply=self.session.apply(command)),
            daemon=True)
        thread.start()
        self.assertTrue(entered.wait(10), "the apply did not commit in time")
        return thread, release, holder

    @staticmethod
    def _wait(thread: threading.Thread) -> None:
        thread.join(20)
        if thread.is_alive():
            raise AssertionError("the concurrent operation did not finish")

    @staticmethod
    def _types(events):
        return [(event["type"], event["revision"]["graphRevision"]) for event in events]

    # -- the two Tech Leader overlaps ------------------------------------

    def test_graph_commit_then_undo_publishes_both_in_order(self) -> None:
        cursor = self.session.last_sequence()
        command = self.session.build_command(
            [{"type": "parameter.set", "nodeId": "amp",
              "parameterId": "gain", "value": 0.3}],
            command_id="07b-undo-command")
        thread, release, holder = self._pause_apply_after_core(command)
        undone = self.session.undo()
        release.set()
        self._wait(thread)
        self.assertTrue(holder["apply"]["ok"], holder["apply"])
        self.assertTrue(undone["ok"], undone)
        self.assertTrue(holder["result"]["ok"], holder["result"])
        events = unwrap(self.session.events(cursor))["events"]
        self.assertEqual(self._types(events), [
            ("graph.committed", 2), ("graph.undone", 3)])
        self.assertEqual([event["sequence"] for event in events],
                         [cursor + 1, cursor + 2])
        self.assertEqual(self.session.revision()["graphRevision"], 3)

    def test_graph_commit_then_document_commit_publishes_both_in_order(self) -> None:
        cursor = self.session.last_sequence()
        command = self.session.build_command(
            [{"type": "parameter.set", "nodeId": "amp",
              "parameterId": "gain", "value": 0.4}],
            command_id="07b-document-command")
        thread, release, holder = self._pause_apply_after_core(command)
        committed = self.session.commit(self.session.build_edit(
            [{"type": "metadata.set", "nodeNames": {"osc": "Renamed tone"}}],
            edit_id="07b-document-edit"))
        release.set()
        self._wait(thread)
        self.assertTrue(holder["apply"]["ok"], holder["apply"])
        self.assertTrue(committed["ok"], committed)
        self.assertTrue(holder["result"]["ok"], holder["result"])
        events = unwrap(self.session.events(cursor))["events"]
        self.assertEqual(self._types(events), [
            ("graph.committed", 2), ("project.committed", 2)])
        self.assertEqual([event["sequence"] for event in events],
                         [cursor + 1, cursor + 2])
        self.assertEqual(events[0]["revision"]["definitionRevision"], 0)
        self.assertEqual(events[1]["revision"]["definitionRevision"], 1)

    # -- failure / dedupe / cursor --------------------------------------

    def test_failed_apply_releases_its_reservation_without_publishing(self) -> None:
        """A failed apply must not block a following document commit."""

        cursor = self.session.last_sequence()
        entered = threading.Event()
        release = threading.Event()
        holder: dict = {}

        def failing_apply(_command, **kwargs):
            entered.set()
            release.wait(10)
            return sdk_failure("INVALID_GRAPH", "simulated Core rejection")

        thread = threading.Thread(target=lambda: holder.update(
            apply=self.session.apply(self.session.build_command(
                [{"type": "parameter.set", "nodeId": "amp",
                  "parameterId": "gain", "value": 0.6}],
                command_id="07b-failing-command"))), daemon=True)
        patcher = patch.object(self.session._workspace, "apply_graph", failing_apply)
        patcher.start()
        self.addCleanup(patcher.stop)
        try:
            thread.start()
            self.assertTrue(entered.wait(10))
            releaser = threading.Thread(target=lambda: (time.sleep(0.1), release.set()),
                                        daemon=True)
            releaser.start()
            committed = self.session.commit(self.session.build_edit(
                [{"type": "metadata.set", "nodeNames": {"osc": "Still here"}}],
                edit_id="07b-failure-edit"))
        finally:
            release.set()
        self._wait(thread)
        patcher.stop()
        self.assertFalse(holder["apply"]["ok"], holder["apply"])
        self.assertTrue(committed["ok"], committed)
        events = unwrap(self.session.events(cursor))["events"]
        self.assertEqual([event["type"] for event in events], ["project.committed"])
        self.assertEqual(events[0]["revision"]["graphRevision"], 1)
        self.assertEqual(self.session.revision()["graphRevision"], 1)

    def test_failed_reservation_keeps_the_winners_commit_event(self) -> None:
        """A losing apply must not drop the queue slot of the command that won."""

        cursor = self.session.last_sequence()
        a_entered = threading.Event()
        a_release = threading.Event()
        c_entered = threading.Event()
        c_release = threading.Event()
        a_owner: dict = {}
        c_owner: dict = {}
        holder: dict = {}
        original_apply = self.session._workspace.apply_graph
        original_publish = self.session._publish_graph_commit

        def apply_wrapper(command, **kwargs):
            if threading.current_thread() is a_owner.get("thread"):
                a_entered.set()
                a_release.wait(10)
            return original_apply(command, **kwargs)

        def publish_wrapper(target, command, before):
            if threading.current_thread() is c_owner.get("thread"):
                c_entered.set()
                c_release.wait(10)
            return original_publish(target, command, before)

        with patch.object(self.session._workspace, "apply_graph", apply_wrapper), \
                patch.object(self.session, "_publish_graph_commit", publish_wrapper):
            a_thread = threading.Thread(target=lambda: holder.update(
                a=self.session.apply(self.session.build_command(
                    [{"type": "parameter.set", "nodeId": "amp",
                      "parameterId": "gain", "value": 0.21}],
                    command_id="07b-loser-command", expected_revision=1))),
                daemon=True)
            a_owner["thread"] = a_thread
            a_thread.start()
            self.assertTrue(a_entered.wait(10), "loser apply did not start")
            c_thread = threading.Thread(target=lambda: holder.update(
                c=self.session.apply(self.session.build_command(
                    [{"type": "parameter.set", "nodeId": "amp",
                      "parameterId": "gain", "value": 0.42}],
                    command_id="07b-winner-command", expected_revision=1))),
                daemon=True)
            c_owner["thread"] = c_thread
            c_thread.start()
            self.assertTrue(c_entered.wait(10), "winner apply did not commit")
            undo_result: dict = {}
            undo_thread = threading.Thread(
                target=lambda: undo_result.update(value=self.session.undo()),
                daemon=True)
            undo_thread.start()
            time.sleep(0.1)
            a_release.set()
            self._wait(a_thread)
            self._wait(undo_thread)
            c_release.set()
            self._wait(c_thread)

        self.assertFalse(holder["a"]["ok"], holder["a"])
        self.assertTrue(holder["c"]["ok"], holder["c"])
        self.assertTrue(undo_result["value"]["ok"], undo_result["value"])
        events = unwrap(self.session.events(cursor))["events"]
        self.assertEqual(self._types(events), [
            ("graph.committed", 2), ("graph.undone", 3)])
        self.assertEqual(events[0]["payload"]["payload"]["commandId"],
                         "07b-winner-command")
        self.assertEqual([event["sequence"] for event in events],
                         [cursor + 1, cursor + 2])

    def test_two_accepted_revisions_publish_before_undo_after_losing_reservation(self) -> None:
        """Tech Leader 07c probe: both accepted receipts survive an overwritten one."""

        cursor = self.session.last_sequence()
        losing_reserved = threading.Event()
        release_losing = threading.Event()
        winner_committed = threading.Event()
        release_winner = threading.Event()
        holder: dict = {}
        original = self.session._workspace.apply_graph

        def command(name, expected, gain):
            return self.session.build_command(
                [{"type": "parameter.set", "nodeId": "amp",
                  "parameterId": "gain", "value": gain}],
                command_id=name, expected_revision=expected)

        def gate(applied_command, **kwargs):
            if applied_command["commandId"] == "losing":
                losing_reserved.set()
                assert release_losing.wait(10), "losing command did not resume"
            result = original(applied_command, **kwargs)
            if applied_command["commandId"] == "winner":
                assert result["ok"], result
                winner_committed.set()
                assert release_winner.wait(10), "winning command did not resume"
            return result

        from concurrent.futures import ThreadPoolExecutor

        with patch.object(self.session._workspace, "apply_graph", gate):
            with ThreadPoolExecutor(max_workers=2) as pool:
                first = pool.submit(self.session.apply, command("losing", 1, 0.1))
                self.assertTrue(losing_reserved.wait(10))
                second = pool.submit(self.session.apply, command("winner", 1, 0.3))
                self.assertTrue(winner_committed.wait(10))
                later = self.session.apply(command("later", 2, 0.5))
                self.assertTrue(later["ok"], later)
                release_losing.set()
                rejected = first.result(timeout=10)
                undone = self.session.undo()
                release_winner.set()
                winner = second.result(timeout=10)

        self.assertEqual(rejected.get("error", {}).get("code"), "REVISION_CONFLICT")
        self.assertTrue(winner["ok"], winner)
        self.assertTrue(later["ok"], later)
        self.assertTrue(undone["ok"], undone)
        self.assertEqual(self.session.revision()["graphRevision"], 4)
        events = unwrap(self.session.events(cursor))["events"]
        self.assertEqual(self._types(events), [
            ("graph.committed", 2), ("graph.committed", 3), ("graph.undone", 4)])
        self.assertEqual([event["payload"]["payload"]["commandId"]
                          for event in events[:2]], ["winner", "later"])
        self.assertEqual([event["sequence"] for event in events],
                         [cursor + 1, cursor + 2, cursor + 3])

    def test_replay_publishes_one_event_and_keeps_the_cursor_contiguous(self) -> None:
        cursor = self.session.last_sequence()
        command = self.session.build_command(
            [{"type": "parameter.set", "nodeId": "amp",
              "parameterId": "gain", "value": 0.5}],
            command_id="07b-replay-command")
        first = self.session.apply(command)
        replayed = self.session.apply(command)
        self.assertTrue(first["ok"], first)
        self.assertTrue(replayed["ok"], replayed)
        page = unwrap(self.session.events(cursor))
        events = page["events"]
        self.assertEqual([event["type"] for event in events], ["graph.committed"])
        self.assertEqual(events[0]["revision"]["graphRevision"], 2)
        self.assertEqual(page["lastSequence"], cursor + 1)
        empty = unwrap(self.session.events(page["lastSequence"]))
        self.assertEqual(empty["events"], [])
        self.assertEqual(empty["lastSequence"], page["lastSequence"])
        self.assertEqual(self.session.revision()["graphRevision"], 2)


if __name__ == "__main__":
    unittest.main()
