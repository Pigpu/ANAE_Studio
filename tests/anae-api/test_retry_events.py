"""Retry/idempotency and event-cursor tests (M2.5-08).

The accepted Core/SDK idempotency rules over HTTP:

* repeating one ``commandId`` + payload returns the stored result with
  ``replayed: true``, keeps the revision and publishes no second event;
* repeating one ``editId`` + payload returns ``replayed: true`` and publishes no
  second ``project.committed`` event;
* a changed payload under the same id is ``INVALID_GRAPH`` (HTTP 422);
* ``events?after=N`` is a page-based cursor: sequences are contiguous, incremental
  pages concatenate to the full log, and an empty page keeps the requested cursor.

Acceptance: ``python -B -m unittest discover -s tests/anae-api -v`` from the
migration worktree root (see ``support.py``).
"""

from __future__ import annotations

import unittest

import support


class RetryIdempotencyTests(support.ApiTestCase):
    """Command/edit id replay over HTTP."""

    def setUp(self) -> None:
        self.project = self.build_plain_project("retry-project")
        self.session_id = self.project["sessionId"]

    def _render_sha(self) -> str:
        rendered = self.render(self.session_id, durationSeconds=0.1)
        support.assert_wav(self, rendered, context="render")
        return support.sha256_bytes(rendered.body)

    def test_command_retry_replays_without_new_revision_or_event(self):
        # Warm the render path so render events are outside the comparison window.
        self._render_sha()
        before_events = self.events(self.session_id)
        before_mutations = support.mutation_events(before_events)
        body = support.parameter_set(0.4, "retry-command", 2)

        first_response = self.client.post(
            f"/projects/{self.session_id}/commands", body)
        first = support.assert_ok(self, first_response, context="first command")
        self.assertEqual(first["revision"]["graphRevision"], 3)
        self.assertIs(first["replayed"], False)
        gain_after_first = next(node for node in self.graph(self.session_id)["graph"]
                                ["nodes"] if node["id"] == "amp")["parameters"]["gain"]
        self.assertEqual(gain_after_first, 0.4)

        after_first = self.events(self.session_id)
        after_first_mutations = support.mutation_events(after_first)
        self.assertEqual(len(after_first_mutations), len(before_mutations) + 1,
                         "the first command publishes exactly one mutation event")
        self.assertEqual(after_first_mutations[-1]["type"], "graph.committed")
        committed_after_first = len(
            support.events_of_type(after_first, "graph.committed"))
        audio_after_first = self._render_sha()
        cursor_before_replay = self.events(self.session_id)["lastSequence"]

        replay_response = self.client.post(
            f"/projects/{self.session_id}/commands", body)
        replay = support.assert_ok(self, replay_response, context="command replay")
        self.assertIs(replay["replayed"], True,
                      "the HTTP layer must report a replayed command")
        self.assertEqual(replay["revision"], first["revision"],
                         "a replay does not advance the revision")
        self.assertEqual(replay["graph"], first["graph"])

        after_replay = self.events(self.session_id)
        self.assertEqual(after_replay["lastSequence"], cursor_before_replay,
                         "a replay does not advance the event cursor")
        self.assertEqual(support.mutation_events(after_replay),
                         after_first_mutations,
                         "a replay publishes no event")
        self.assertEqual(len(support.events_of_type(after_replay, "graph.committed")),
                         committed_after_first,
                         "a replay publishes no second graph.committed event")
        self.assertEqual(self._render_sha(), audio_after_first,
                         "a replayed no-op command must not change the audio")

    def test_command_retry_with_changed_payload_is_422(self):
        body = support.parameter_set(0.4, "retry-changed", 2)
        support.assert_ok(self, self.client.post(
            f"/projects/{self.session_id}/commands", body), context="first command")
        before = self.events(self.session_id)
        revision_before = self.graph(self.session_id)["revision"]

        changed = support.parameter_set(0.45, "retry-changed", 2)
        response = self.client.post(
            f"/projects/{self.session_id}/commands", changed)
        support.assert_error(self, response, ("INVALID_GRAPH", "INVALID_SCHEMA"),
                             context="changed command payload")
        self.assertEqual(self.events(self.session_id)["events"], before["events"])
        self.assertEqual(self.graph(self.session_id)["revision"], revision_before)

    def test_edit_retry_replays_and_publishes_one_project_committed(self):
        before = self.events(self.session_id)
        edit_body = {
            "operations": [{"type": "metadata.set",
                            "layout": {"amp": {"x": 1, "y": 2}}}],
            "editId": "retry-edit",
            "expectedGraphRevision": 2,
            "expectedDefinitionRevision": 0,
        }
        first_response = self.client.post(
            f"/projects/{self.session_id}/edits", edit_body)
        first = support.assert_ok(self, first_response, context="first edit")
        self.assertIs(first["replayed"], False)
        self.assertEqual(first["revision"]["definitionRevision"], 1)
        self.assertEqual(first["revision"]["graphRevision"], 2)
        support.assert_headers(self, first_response, revision=first["revision"])
        committed = support.events_of_type(self.events(self.session_id),
                                           "project.committed")
        self.assertEqual(len(committed), 1)
        after_first = self.events(self.session_id)
        self.assertEqual(after_first["lastSequence"], before["lastSequence"] + 1)

        replay_response = self.client.post(
            f"/projects/{self.session_id}/edits", edit_body)
        replay = support.assert_ok(self, replay_response, context="edit replay")
        self.assertIs(replay["replayed"], True)
        self.assertEqual(replay["revision"], first["revision"])
        after_replay = self.events(self.session_id)
        self.assertEqual(after_replay["events"], after_first["events"],
                         "a replayed edit publishes no second event")
        self.assertEqual(len(support.events_of_type(after_replay,
                                                    "project.committed")), 1)

        changed_body = dict(edit_body)
        changed_body["operations"] = [{"type": "metadata.set",
                                       "layout": {"amp": {"x": 9, "y": 9}}}]
        changed = self.client.post(f"/projects/{self.session_id}/edits",
                                   changed_body)
        support.assert_error(self, changed, "INVALID_GRAPH",
                             context="changed edit payload")
        self.assertEqual(self.events(self.session_id)["events"], after_first["events"])

    def test_retry_without_explicit_expected_revision_is_idempotent(self):
        """Contract line 65: repeating the same id and payload replays.

        The HTTP layer rebuilds ``expectedRevision``/``expectedDefinitionRevision``
        from the *current* revision when the optional fields are omitted, so the
        second identical request gets a different Core signature and is rejected
        with ``INVALID_GRAPH`` instead of replaying. Reported to the service
        owner; flips to a normal assertion once fixed.
        """

        implicit = self.build_plain_project("retry-implicit-project")
        session_id = implicit["sessionId"]
        # The graph build above was sent with an explicit expectedRevision; now
        # repeat an operation with only commandId + operations (payloads equal).
        body = {"operations": [{"type": "parameter.set", "nodeId": "amp",
                                "parameterId": "gain", "value": 0.3}],
                "commandId": "implicit-command"}
        first = support.assert_ok(self, self.client.post(
            f"/projects/{session_id}/commands", body), context="implicit first")
        self.assertIs(first["replayed"], False)
        replay = support.assert_ok(self, self.client.post(
            f"/projects/{session_id}/commands", body), context="implicit replay")
        self.assertIs(replay["replayed"], True)


class EventCursorTests(support.ApiTestCase):
    """``events?after=N`` page-based cursor semantics."""

    def setUp(self) -> None:
        self.project = self.build_plain_project("cursor-project")
        self.session_id = self.project["sessionId"]

    def test_event_stream_is_contiguous_and_incremental_pages_concatenate(self):
        response = self.client.get(f"/projects/{self.session_id}/events?after=0")
        full = support.assert_ok(self, response, context="events")
        support.assert_headers(self, response, revision=full["revision"])
        sequences = support.event_sequences(full)
        self.assertEqual(sequences, list(range(1, len(sequences) + 1)),
                         "event sequences are unique, strictly increasing and contiguous")
        self.assertEqual(full["lastSequence"], sequences[-1])
        self.assertEqual(full["revision"], self.project["revision"])
        self.assertEqual(support.event_types(full),
                         ["project.created", "graph.committed", "graph.committed"])

        collected: list = []
        cursor = 0
        while True:
            page = support.assert_ok(
                self, self.client.get(
                    f"/projects/{self.session_id}/events?after={cursor}"),
                context="incremental events")
            if not page["events"]:
                break
            collected.extend(page["events"])
            self.assertEqual(page["lastSequence"],
                             page["events"][-1]["sequence"])
            cursor = page["lastSequence"]
        self.assertEqual(collected, full["events"],
                         "incremental pages concatenate to the full event log")

        empty = support.assert_ok(
            self, self.client.get(
                f"/projects/{self.session_id}/events?after={full['lastSequence']}"),
            context="empty tail page")
        self.assertEqual(empty["events"], [])
        self.assertEqual(empty["lastSequence"], full["lastSequence"],
                         "an empty page keeps the requested cursor")

        beyond = support.assert_ok(
            self, self.client.get(
                f"/projects/{self.session_id}/events?after=999"), context="future cursor")
        self.assertEqual(beyond["events"], [])
        self.assertEqual(beyond["lastSequence"], 999,
                         "a future cursor is echoed back unchanged")

        tail = support.assert_ok(
            self, self.client.get(f"/projects/{self.session_id}/events?after=1"),
            context="after first event")
        self.assertEqual(tail["events"],
                         [event for event in full["events"] if event["sequence"] > 1])


if __name__ == "__main__":
    unittest.main(verbosity=2)
