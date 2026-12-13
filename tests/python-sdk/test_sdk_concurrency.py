"""07a: concurrent revision and event consistency on one ProjectSession.

These are the repeatable regressions for the four Tech Leader counterexamples in
``work/m2-5-python-sdk/probe-tl-07-concurrency.py``:

1. a render racing an edit must take expected-revision check, plan input and
   reported revision from one snapshot;
2. a save racing an edit must report the revision actually written to disk;
3. the event list and the resumable cursor must come from one read (a commit
   between them cannot be skipped);
4. two concurrent replays of one command ID must publish one event and advance
   one revision.

The long DSP/disk/callback phases must not hold the project lock: the tests
assert that an edit commits while a render/save is paused inside its boundary.
"""

from __future__ import annotations

import json
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import patch

import support
from anae_sdk import project_io, render as sdk_render, unwrap


def wait_event(event: threading.Event, label: str, timeout: float = 10.0) -> None:
    if not event.wait(timeout):
        raise AssertionError(f"timed out waiting for {label}")


class _Pause:
    """A one-shot pause with an entered/release pair for deterministic races."""

    def __init__(self) -> None:
        self.entered = threading.Event()
        self.release = threading.Event()


class RenderSnapshotTests(unittest.TestCase):
    def setUp(self) -> None:
        self.sdk = support.new_sdk()
        self.session = support.plain_session(self, self.sdk)

    def tearDown(self) -> None:
        self.sdk.close()

    def test_render_check_plan_and_report_share_one_snapshot(self) -> None:
        options = {"duration_seconds": 0.1, "sample_rate": 48000}
        baseline = unwrap(self.session.render(expected_revision=1, **options))
        pause = _Pause()
        original = sdk_render.build_plan

        def paused_build(document, modules, plan_options):
            pause.entered.set()
            wait_event(pause.release, "render plan release")
            return original(document, modules, plan_options)

        holder: dict = {}

        def worker() -> None:
            holder["result"] = self.session.render(expected_revision=1, **options)

        with patch.object(sdk_render, "build_plan", paused_build):
            thread = threading.Thread(target=worker, daemon=True)
            thread.start()
            wait_event(pause.entered, "render snapshot capture")
            # The project lock is not held during planning/DSP: this edit commits
            # while the render is paused inside its snapshot boundary.
            unwrap(self.session.apply_operations(
                [{"type": "parameter.set", "nodeId": "amp",
                  "parameterId": "gain", "value": 0.7}],
                command_id="render-race-edit"))
            pause.release.set()
            thread.join(timeout=20)

        self.assertFalse(thread.is_alive(), "render did not finish")
        rendered = unwrap(holder["result"])
        self.assertEqual(rendered["revision"], baseline["revision"])
        self.assertEqual(rendered["revision"]["graphRevision"], 1)
        self.assertEqual(rendered["plan"]["graph"]["revision"], 1)
        self.assertEqual(rendered["wav"], baseline["wav"],
                         "the render used a different state than the revision it reported")
        self.assertEqual(rendered["revisionAfter"]["graphRevision"], 2)
        self.assertEqual(self.session.revision()["graphRevision"], 2)

    def test_render_with_stale_expected_revision_conflicts_without_publishing(self) -> None:
        unwrap(self.session.apply_operations(
            [{"type": "parameter.set", "nodeId": "amp",
              "parameterId": "gain", "value": 0.6}], command_id="advance"))
        events_before = len(unwrap(self.session.events())["events"])
        result = self.session.render(expected_revision=1, duration_seconds=0.05)
        support.assert_public_error(self, result, "REVISION_CONFLICT")
        self.assertEqual(self.session.revision()["graphRevision"], 2)
        self.assertEqual(len(unwrap(self.session.events())["events"]), events_before)


class SaveReceiptTests(unittest.TestCase):
    def setUp(self) -> None:
        self.sdk = support.new_sdk()
        self.session = support.plain_session(self, self.sdk)

    def tearDown(self) -> None:
        self.sdk.close()

    def test_save_reports_the_revision_actually_written(self) -> None:
        path = support.temp_dir(self) / "race.soundgraph.json"
        pause = _Pause()
        original = project_io.write_text_atomic

        def paused_write(target, text):
            pause.entered.set()
            wait_event(pause.release, "save write release")
            return original(target, text)

        holder: dict = {}

        def worker() -> None:
            holder["result"] = self.session.save(path)

        with patch.object(project_io, "write_text_atomic", paused_write):
            thread = threading.Thread(target=worker, daemon=True)
            thread.start()
            wait_event(pause.entered, "save snapshot capture")
            unwrap(self.session.apply_operations(
                [{"type": "parameter.set", "nodeId": "amp",
                  "parameterId": "gain", "value": 0.9}],
                command_id="save-race-edit"))
            pause.release.set()
            thread.join(timeout=20)

        self.assertFalse(thread.is_alive(), "save did not finish")
        saved = unwrap(holder["result"])
        self.assertEqual(saved["revision"]["graphRevision"], 1)
        on_disk = unwrap(self.sdk.open_project(path))
        self.assertEqual(on_disk.revision()["graphRevision"], 1)
        events = unwrap(self.session.events())["events"]
        saved_events = [event for event in events if event["type"] == "project.saved"]
        self.assertEqual(len(saved_events), 1)
        self.assertEqual(saved_events[0]["revision"]["graphRevision"], 1)
        self.assertEqual(self.session.revision()["graphRevision"], 2)


class EventCursorTests(unittest.TestCase):
    def setUp(self) -> None:
        self.sdk = support.new_sdk()
        self.session = support.plain_session(self, self.sdk)

    def tearDown(self) -> None:
        self.sdk.close()

    def test_cursor_comes_from_the_returned_page_not_a_second_read(self) -> None:
        cursor = self.session.last_sequence()
        pause = _Pause()
        original = self.session._events.since

        def paused_since(after_sequence=0):
            page = original(after_sequence)
            pause.entered.set()
            wait_event(pause.release, "event page release")
            return page

        holder: dict = {}

        def consumer() -> None:
            holder["page"] = self.session.events(cursor)

        with patch.object(self.session._events, "since", paused_since):
            thread = threading.Thread(target=consumer, daemon=True)
            thread.start()
            wait_event(pause.entered, "event page read")
            unwrap(self.session.apply_operations(
                [{"type": "parameter.set", "nodeId": "amp",
                  "parameterId": "gain", "value": 0.4}],
                command_id="event-race-edit"))
            pause.release.set()
            thread.join(timeout=20)

        self.assertFalse(thread.is_alive(), "event poll did not finish")
        page = unwrap(holder["page"])
        self.assertEqual(page["events"], [])
        self.assertEqual(page["lastSequence"], cursor,
                         "an empty page must keep the requested cursor")
        following = unwrap(self.session.events(page["lastSequence"]))
        self.assertEqual([event["sequence"] for event in following["events"]],
                         [cursor + 1])
        self.assertEqual(following["events"][0]["type"], "graph.committed")

    def test_events_are_contiguous_under_concurrent_commits(self) -> None:
        start = self.session.last_sequence()
        published: list = []
        lock = threading.Lock()

        def publisher() -> None:
            for index in range(25):
                unwrap(self.session.apply_operations(
                    [{"type": "parameter.set", "nodeId": "amp",
                      "parameterId": "gain",
                      "value": 0.1 + 0.01 * index}],
                    command_id=f"bulk-{index}"))
                with lock:
                    published.append(index)
                time.sleep(0.001)

        thread = threading.Thread(target=publisher, daemon=True)
        thread.start()
        collected: list = []
        cursor = start
        while thread.is_alive() or len(collected) < 25:
            page = unwrap(self.session.events(cursor))
            for event in page["events"]:
                collected.append(event["sequence"])
                cursor = event["sequence"]
            thread.join(timeout=0.05)
            if len(collected) >= 25:
                break
        thread.join(timeout=10)
        self.assertFalse(thread.is_alive())
        self.assertEqual(len(published), 25)
        self.assertEqual(len(collected), 25)
        self.assertEqual(collected, list(range(start + 1, start + 26)))


class CommitEventTests(unittest.TestCase):
    def setUp(self) -> None:
        self.sdk = support.new_sdk()
        self.session = support.plain_session(self, self.sdk)

    def tearDown(self) -> None:
        self.sdk.close()

    def test_same_command_replay_publishes_one_event(self) -> None:
        cursor = self.session.last_sequence()
        command = self.session.build_command(
            [{"type": "parameter.set", "nodeId": "amp",
              "parameterId": "gain", "value": 0.5}],
            command_id="same-command")
        barrier = Barrier(2, timeout=10)
        original = self.session._workspace.apply_graph

        def delayed(applied_command, **kwargs):
            barrier.wait()
            return original(applied_command, **kwargs)

        with patch.object(self.session._workspace, "apply_graph", delayed):
            with ThreadPoolExecutor(max_workers=2) as pool:
                futures = [pool.submit(self.session.apply, command) for _ in range(2)]
                results = [future.result(timeout=20) for future in futures]

        self.assertTrue(all(result["ok"] for result in results), results)
        self.assertEqual(self.session.revision()["graphRevision"], 2)
        events = unwrap(self.session.events(cursor))["events"]
        graph_events = [event for event in events if event["type"] == "graph.committed"]
        self.assertEqual(len(graph_events), 1,
                         f"replay published {len(graph_events)} graph.committed events")
        self.assertEqual(graph_events[0]["revision"]["graphRevision"], 2)
        self.assertEqual([event["sequence"] for event in events],
                         [graph_events[0]["sequence"]])

    def test_commit_event_order_survives_a_later_commit_overwrite(self) -> None:
        cursor = self.session.last_sequence()
        later_commit = {
            "schemaVersion": "0.2.0", "taskId": "other", "sequence": 1,
            "type": "graph.committed",
            "payload": {"graphId": "sdk-plain", "revision": 3,
                        "commandId": "other", "operations": []},
        }
        original = self.session._workspace.last_commit
        with patch.object(self.session._workspace, "last_commit",
                          side_effect=lambda: later_commit):
            applied = self.session.apply_operations(
                [{"type": "parameter.set", "nodeId": "amp",
                  "parameterId": "gain", "value": 0.55}],
                command_id="overwritten-commit")
        self.assertTrue(applied["ok"], applied)
        events = [event for event in unwrap(self.session.events(cursor))["events"]
                  if event["type"] == "graph.committed"]
        self.assertEqual(len(events), 1, events)
        self.assertEqual(events[0]["revision"]["graphRevision"], 2)
        self.assertEqual(events[0]["payload"]["payload"]["commandId"],
                         "overwritten-commit")
        self.assertEqual(self.session.revision()["graphRevision"], 2)
        self.assertEqual(original() is not None, True)

    def test_pending_graph_commit_is_flushed_before_a_document_commit(self) -> None:
        cursor = self.session.last_sequence()
        pause = _Pause()
        original = self.session._publish_graph_commit

        def delayed(target, commit, revision):
            pause.entered.set()
            wait_event(pause.release, "publish release")
            return original(target, commit, revision)

        holder: dict = {}

        def worker() -> None:
            holder["apply"] = self.session.apply(self.session.build_command(
                [{"type": "parameter.set", "nodeId": "amp",
                  "parameterId": "gain", "value": 0.3}], command_id="rac-doc"))

        with patch.object(self.session, "_publish_graph_commit", delayed):
            thread = threading.Thread(target=worker, daemon=True)
            thread.start()
            wait_event(pause.entered, "reserved publish")
            committed = self.session.commit(self.session.build_edit(
                [{"type": "metadata.set", "nodeNames": {"osc": "Osc"}}],
                edit_id="doc-overlap"))
            pause.release.set()
            thread.join(20)
        self.assertFalse(thread.is_alive())
        self.assertTrue(committed["ok"], committed)
        self.assertTrue(holder["apply"]["ok"], holder["apply"])
        events = unwrap(self.session.events(cursor))["events"]
        self.assertEqual([event["type"] for event in events],
                         ["graph.committed", "project.committed"])
        self.assertEqual([event["revision"]["graphRevision"] for event in events], [2, 2])

    def test_pending_graph_commit_is_flushed_before_undo(self) -> None:
        cursor = self.session.last_sequence()
        pause = _Pause()
        original = self.session._publish_graph_commit

        def delayed(target, commit, revision):
            pause.entered.set()
            wait_event(pause.release, "publish release")
            return original(target, commit, revision)

        holder: dict = {}

        def worker() -> None:
            holder["apply"] = self.session.apply(self.session.build_command(
                [{"type": "parameter.set", "nodeId": "amp",
                  "parameterId": "gain", "value": 0.3}], command_id="rac-undo"))

        with patch.object(self.session, "_publish_graph_commit", delayed):
            thread = threading.Thread(target=worker, daemon=True)
            thread.start()
            wait_event(pause.entered, "reserved publish")
            undone = self.session.undo()
            pause.release.set()
            thread.join(20)
        self.assertFalse(thread.is_alive())
        self.assertTrue(undone["ok"], undone)
        self.assertTrue(holder["apply"]["ok"], holder["apply"])
        events = unwrap(self.session.events(cursor))["events"]
        self.assertEqual([event["type"] for event in events],
                         ["graph.committed", "graph.undone"])
        self.assertEqual(events[0]["revision"]["graphRevision"], 2)
        self.assertEqual(events[1]["revision"]["graphRevision"], 3)

    def test_queued_commit_events_publish_in_revision_order(self) -> None:
        cursor = self.session.last_sequence()
        revision_two = {"graphId": "sdk-plain", "graphRevision": 2,
                        "definitionRevision": 0}
        revision_three = {"graphId": "sdk-plain", "graphRevision": 3,
                          "definitionRevision": 0}
        self.session._publish_graph_commit(3, {"type": "graph.committed",
                                               "payload": {"revision": 3}}, revision_three)
        self.assertEqual([event["sequence"] for event in
                          unwrap(self.session.events(cursor))["events"]], [])
        self.session._publish_graph_commit(2, {"type": "graph.committed",
                                               "payload": {"revision": 2}}, revision_two)
        events = unwrap(self.session.events(cursor))["events"]
        self.assertEqual([event["revision"]["graphRevision"] for event in events], [2, 3])

    def test_conflicting_commands_publish_only_the_winner(self) -> None:
        cursor = self.session.last_sequence()
        commands = [
            self.session.build_command(
                [{"type": "parameter.set", "nodeId": "amp",
                  "parameterId": "gain", "value": 0.3}], command_id="race-a"),
            self.session.build_command(
                [{"type": "parameter.set", "nodeId": "amp",
                  "parameterId": "gain", "value": 0.4}], command_id="race-b"),
        ]
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = [future.result(timeout=20) for future in
                       (pool.submit(self.session.apply, command) for command in commands)]
        self.assertEqual(sum(1 for result in results if result["ok"]), 1, results)
        self.assertEqual(sum(1 for result in results if result["ok"] is False), 1)
        graph_events = [event for event in unwrap(self.session.events(cursor))["events"]
                        if event["type"] == "graph.committed"]
        self.assertEqual(len(graph_events), 1)
        self.assertEqual(self.session.revision()["graphRevision"], 2)

    def test_commit_undo_and_failure_keep_event_order(self) -> None:
        cursor = self.session.last_sequence()
        unwrap(self.session.apply_operations(
            [{"type": "parameter.set", "nodeId": "amp",
              "parameterId": "gain", "value": 0.6}], command_id="order-edit"))
        failed = self.session.apply_operations(
            [{"type": "parameter.set", "nodeId": "missing",
              "parameterId": "gain", "value": 0.2}], command_id="order-fail")
        support.assert_public_error(self, failed, ("INVALID_GRAPH", "NOT_FOUND"))
        unwrap(self.session.undo())
        events = unwrap(self.session.events(cursor))["events"]
        self.assertEqual([event["type"] for event in events],
                         ["graph.committed", "graph.undone"])
        self.assertEqual(events[0]["revision"]["graphRevision"], 2)
        self.assertEqual(events[1]["revision"]["graphRevision"], 3)
        self.assertEqual([event["sequence"] for event in events],
                         [cursor + 1, cursor + 2])
        self.assertEqual(self.session.revision()["graphRevision"], 3)

    def test_document_commit_replay_publishes_one_project_event(self) -> None:
        cursor = self.session.last_sequence()
        edit = self.session.build_edit(
            [{"type": "metadata.set", "nodeNames": {"osc": "Osc"}}],
            edit_id="doc-edit")
        unwrap(self.session.commit(edit))
        replay = unwrap(self.session.commit(edit))
        self.assertTrue(replay.get("replayed"))
        events = unwrap(self.session.events(cursor))["events"]
        committed = [event for event in events if event["type"] == "project.committed"]
        self.assertEqual(len(committed), 1)


if __name__ == "__main__":
    unittest.main()
