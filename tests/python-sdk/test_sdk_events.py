"""Ordered session events: mutations, execution records, cursors and clients.

Every successful mutation publishes exactly one event; a replayed command or
edit publishes nothing. Execution events (render/preview/export/sample import)
use the same envelope, so one cursor per project is enough for Studio/FastAPI
(card 08). Timeline trigger events are proven audible by gating the accepted
v4-pilot mix and measuring the three gate windows; removing the triggers makes
the whole render silent.

Render-dependent tests skip cleanly when the native DLL is absent.
"""

from __future__ import annotations

import unittest

import support

from anae_sdk import unwrap


def _plain_session(sdk) -> support.ProjectSession:
    session = unwrap(sdk.create_project("sdk-events"))
    unwrap(session.apply_operations(support.plain_operations(), command_id="event-build"))
    return session


class CommitEventTests(unittest.TestCase):
    def test_one_graph_committed_event_per_commit_and_none_on_replay(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = unwrap(sdk.create_project("event-graph"))
        initial_types = support.event_types(session)
        self.assertEqual(initial_types, ["project.created"])
        command = session.build_command(support.plain_operations(),
                                        command_id="event-build")
        first = support.assert_ok(self, session.apply(command), "first commit")
        committed = support.events_of_type(session, "graph.committed")
        self.assertEqual(len(committed), 1)
        # The SDK envelope wraps the accepted Core commit event verbatim.
        core_event = committed[0]["payload"]
        self.assertEqual(core_event["type"], "graph.committed")
        self.assertEqual(core_event["payload"]["commandId"], "event-build")
        self.assertEqual(committed[0]["revision"], session.revision())
        revision_after = session.revision()
        commit_after = session.last_commit()
        event_count = len(support.event_records(session))
        # Replaying the identical command (same id, same content, same expected
        # revision) is a receipt replay: no revision and no event.
        replay = support.assert_ok(self, session.apply(dict(command)), "replay commit")
        self.assertEqual(replay, first)
        self.assertEqual(session.revision(), revision_after)
        self.assertEqual(session.last_commit(), commit_after)
        self.assertEqual(len(support.event_records(session)), event_count)
        self.assertEqual(len(support.events_of_type(session, "graph.committed")), 1)
        # A second, different commit publishes exactly one more event.
        support.assert_ok(self, session.apply_operations(
            [{"type": "parameter.set", "nodeId": "amp", "parameterId": "gain",
              "value": 0.5}], command_id="event-gain"), "second commit")
        self.assertEqual(len(support.events_of_type(session, "graph.committed")), 2)
        sequences = [event["sequence"] for event in support.event_records(session)]
        self.assertEqual(sequences, sorted(set(sequences)),
                         "sequences are strictly increasing and unique")
        self.assertEqual(sequences, list(range(1, len(sequences) + 1)))

    def test_failed_mutation_publishes_no_event(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = _plain_session(sdk)
        before = support.event_records(session)
        failed = session.apply_operations([
            {"type": "parameter.set", "nodeId": "amp", "parameterId": "gain", "value": 0.1},
            {"type": "node.remove", "nodeId": "missing"},
        ], command_id="event-fail")
        support.assert_public_error(self, failed, ("INVALID_GRAPH", "NOT_FOUND"))
        self.assertEqual(support.event_records(session), before)

    def test_project_committed_for_document_edits_and_edit_replay(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = unwrap(sdk.create_project("event-document"))
        revision = session.revision()
        edit = session.build_edit(
            [{"type": "metadata.set", "layout": {}, "nodeNames": {}}],
            edit_id="event-edit",
            expected_graph_revision=revision["graphRevision"],
            expected_definition_revision=revision["definitionRevision"])
        committed = support.assert_ok(self, session.commit(edit), "document edit")
        self.assertEqual(committed["revision"]["definitionRevision"], 1)
        records = support.events_of_type(session, "project.committed")
        self.assertEqual(len(records), 1)
        self.assertEqual(records[0]["payload"]["editId"], "event-edit")
        self.assertEqual(records[0]["revision"], session.revision())
        revision_after = session.revision()
        receipt_after = session.last_receipt()
        event_count = len(support.event_records(session))
        replayed = support.assert_ok(self, session.commit(dict(edit)), "edit replay")
        self.assertTrue(replayed["replayed"])
        self.assertEqual(replayed["revision"], revision_after)
        self.assertEqual(session.revision(), revision_after)
        self.assertEqual(session.last_receipt(), receipt_after)
        self.assertEqual(len(support.event_records(session)), event_count,
                         "a replayed edit publishes no event")
        changed = session.commit_operations(
            [{"type": "metadata.set", "layout": {}, "sampleBindings": {}}],
            edit_id="event-edit",
            expected_graph_revision=revision["graphRevision"],
            expected_definition_revision=revision["definitionRevision"])
        support.assert_public_error(self, changed, "INVALID_GRAPH")


class CursorTests(unittest.TestCase):
    def test_events_after_sequence_cursor(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = _plain_session(sdk)
        support.assert_ok(self, session.apply_operations(
            [{"type": "parameter.set", "nodeId": "amp", "parameterId": "gain",
              "value": 0.4}], command_id="cursor-gain"), "second commit")
        full = support.assert_ok(self, session.events(), "events")
        records = full["events"]
        self.assertGreaterEqual(len(records), 3)
        self.assertEqual(full["lastSequence"], records[-1]["sequence"])
        self.assertEqual(session.last_sequence(), full["lastSequence"])
        self.assertEqual(full["revision"], session.revision())
        self.assertEqual(support.assert_ok(self, session.events(
            after_sequence=full["lastSequence"]), "tail")["events"], [])
        # Incremental reads concatenate to the full log.
        collected = []
        cursor = 0
        while True:
            batch = support.assert_ok(self, session.events(after_sequence=cursor),
                                      "incremental events")
            if not batch["events"]:
                break
            collected.extend(batch["events"])
            cursor = batch["lastSequence"]
        self.assertEqual(collected, records)
        after_one = support.assert_ok(self, session.events(after_sequence=1),
                                      "after first")["events"]
        self.assertTrue(all(event["sequence"] > 1 for event in after_one))
        self.assertEqual(after_one, [event for event in records if event["sequence"] > 1])

    def test_event_stream_yields_pending_events_and_honours_its_window(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = _plain_session(sdk)
        existing = support.assert_ok(self, session.events(), "events")["events"]
        streamed = list(session.event_stream(after_sequence=0, timeout=0.05))
        self.assertEqual(streamed[:len(existing)], existing)
        self.assertGreaterEqual(len(streamed), len(existing))
        # An open stream gives up after its timeout instead of blocking forever.
        empty = list(session.event_stream(after_sequence=session.last_sequence(),
                                          timeout=0.03))
        self.assertEqual(empty, [])


@unittest.skipUnless(support.HAS_LIBRARY, f"native library not built at {support.LIBRARY}")
class ExecutionEventTests(unittest.TestCase):
    def test_render_preview_export_and_import_events(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = support.open_combined_project(sdk)
        unwrap(session.render(duration_seconds=0.1, channels=1))
        rendered_types = support.event_types(session)
        self.assertIn("render.started", rendered_types)
        self.assertIn("render.completed", rendered_types)
        completed = support.events_of_type(session, "render.completed")[-1]
        self.assertGreater(completed["payload"]["frames"], 0)
        self.assertTrue(completed["payload"]["wavSha256"])
        self.assertEqual(completed["payload"]["renderAllocations"], 0)
        preview = support.assert_ok(self, session.preview(duration_seconds=0.1),
                                    "preview")
        preview_events = support.events_of_type(session, "preview.completed")
        self.assertEqual(len(preview_events), 1)
        self.assertEqual(preview_events[0]["payload"]["wavBytes"], preview["wavBytes"])
        workspace = support.temp_dir(self)
        exported = support.assert_ok(self, session.export(workspace / "events.wav",
                                                          duration_seconds=0.1,
                                                          channels=1), "export")
        export_events = support.events_of_type(session, "export.completed")
        self.assertEqual(len(export_events), 1)
        self.assertEqual(export_events[0]["payload"]["sha256"], exported["sha256"])
        imported = support.assert_ok(
            self, session.import_sample(support.V4_REFERENCE_PATH), "import sample")
        sample_events = support.events_of_type(session, "sample.imported")
        self.assertEqual(len(sample_events), 1)
        self.assertEqual(sample_events[0]["payload"]["asset"]["assetId"],
                         imported["assetId"])
        self.assertEqual(sample_events[0]["payload"]["sample"]["frames"], 24000)
        sequences = [event["sequence"] for event in support.event_records(session)]
        self.assertEqual(sequences, sorted(set(sequences)))

    def test_timeline_triggers_are_audible(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = support.open_combined_project(sdk)
        triggered = support.assert_ok(
            self, session.render(duration_seconds=0.5, sample_rate=48000,
                                 block_frames=128, channels=1, seed=42),
            "render with triggers")
        windows = support.gate_windows(triggered["wav"], channels=1)
        self.assertEqual(triggered["wavSha256"], support.COMBINED_MONO_WAV_SHA256)
        self.assertLess(windows["beforeOpenRms"], 0.005,
                        f"gate must be silent before the 0.05 s open: {windows}")
        self.assertAlmostEqual(windows["gateOpenRms"], 0.09308966, places=6)
        self.assertGreater(windows["gateOpenRms"], 0.01,
                           f"the open window must carry the mix: {windows}")
        self.assertLess(windows["afterCloseRms"], 0.005,
                        f"gate must be silent after the 0.30 s close: {windows}")
        self.assertEqual(windows["beforeOpenRms"], 0.0)
        self.assertEqual(windows["afterCloseRms"], 0.0)
        # Removing the trigger events closes the gate for the whole render: the
        # audible open window is caused by the timeline events, not by the graph.
        removed = support.assert_ok(self, session.apply_operations([
            {"type": "timeline.remove", "eventId": "gate-open"},
            {"type": "timeline.remove", "eventId": "gate-close"},
        ], command_id="events-remove-triggers"), "remove triggers")
        self.assertEqual(session.read_graph()["timeline"], [])
        silent = support.assert_ok(
            self, session.render(duration_seconds=0.5, sample_rate=48000,
                                 block_frames=128, channels=1, seed=42),
            "render without triggers")
        silent_windows = support.gate_windows(silent["wav"], channels=1)
        for key in ("beforeOpenRms", "gateOpenRms", "afterCloseRms"):
            self.assertEqual(silent_windows[key], 0.0,
                             f"without timeline events the gate stays shut: {silent_windows}")
        self.assertNotEqual(triggered["wavSha256"], silent["wavSha256"])


class SharedClientTests(unittest.TestCase):
    """Two reader objects over one ProjectSession (no FastAPI dependency)."""

    class Reader:
        def __init__(self, session):
            self.session = session
            self.session_id = session.session_id

        def revision(self):
            return self.session.revision()

        def events(self):
            return unwrap(self.session.events())["events"]

        def graph(self):
            return self.session.read_graph()

    def test_two_clients_see_the_same_revision_and_event_stream(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = _plain_session(sdk)
        first = self.Reader(unwrap(sdk.session(session.session_id)))
        second = self.Reader(unwrap(sdk.session(session.session_id)))
        self.assertEqual(first.revision(), second.revision())
        self.assertEqual(first.events(), second.events())
        self.assertEqual(first.graph(), second.graph())
        listed = support.assert_ok(self, sdk.sessions(), "sessions")
        self.assertEqual([entry["sessionId"] for entry in listed], [session.session_id])
        self.assertEqual(listed[0]["revision"], session.revision())
        cursor = second.events()[-1]["sequence"]
        support.assert_ok(self, session.apply_operations(
            [{"type": "parameter.set", "nodeId": "amp", "parameterId": "gain",
              "value": 0.25}], command_id="shared-edit"), "shared edit")
        self.assertEqual(first.revision(), session.revision())
        self.assertEqual(second.revision(), first.revision())
        new_events = [event for event in first.events() if event["sequence"] > cursor]
        self.assertEqual([event["type"] for event in new_events], ["graph.committed"])
        self.assertEqual(new_events, [event for event in second.events()
                                      if event["sequence"] > cursor])
        self.assertEqual(unwrap(sdk.session(session.session_id)).session_id,
                         session.session_id)


if __name__ == "__main__":
    unittest.main()
