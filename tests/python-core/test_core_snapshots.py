"""Every read and every write result is a detached snapshot."""

from __future__ import annotations

import unittest

import support


class SnapshotIsolationTests(unittest.TestCase):
    def test_mutating_an_apply_result_does_not_touch_core_state(self):
        core = support.create()
        saved = support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "edit")))
        saved["nodes"][0]["parameters"][support.FREQUENCY] = 1
        saved["revision"] = 99

        current = support.unwrap(core.read_graph(support.GRAPH_ID))
        self.assertEqual(current["revision"], 1)
        self.assertEqual(support.frequency_of(current), 880)

    def test_mutating_a_commit_event_does_not_touch_core_state(self):
        core = support.create()
        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "edit")))
        commit = core.last_commit()
        commit["payload"]["operations"][0]["value"] = 1
        commit["payload"]["revision"] = 99
        commit["payload"]["graphId"] = "hijacked"

        self.assertEqual(support.frequency_of(support.unwrap(core.read_graph(support.GRAPH_ID))), 880)
        again = core.last_commit()
        self.assertEqual(again["payload"]["operations"][0]["value"], 880)
        self.assertEqual(again["payload"]["revision"], 1)
        self.assertEqual(again["payload"]["graphId"], support.GRAPH_ID)

    def test_caller_can_reuse_and_mutate_the_command_object_after_apply(self):
        core = support.create()
        command = support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "edit")
        support.unwrap(core.apply(command))

        command["operations"][0]["value"] = 330
        command["graphId"] = "hijacked"

        self.assertEqual(support.frequency_of(support.unwrap(core.read_graph(support.GRAPH_ID))), 880)

    def test_mutating_envelope_points_after_apply_does_not_touch_core_state(self):
        core = support.create()
        points = [{"timeSeconds": 0.0, "value": 220}]
        command = support.set_envelope(support.OSC, support.FREQUENCY, points, 0, "envelope")
        saved = support.unwrap(core.apply(command))
        points[0]["value"] = 7000
        saved["nodes"][0]["envelopes"][support.FREQUENCY][0]["value"] = 1

        current = support.unwrap(core.read_graph(support.GRAPH_ID))
        self.assertEqual(support.node_of(current, support.OSC)["envelopes"][support.FREQUENCY][0]["value"], 220)

    def test_a_replayed_receipt_returns_a_detached_copy(self):
        core = support.create()
        command = support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "edit")
        saved = support.unwrap(core.apply(command))
        replayed = support.unwrap(core.apply(command))
        replayed["nodes"][0]["parameters"][support.FREQUENCY] = 1

        self.assertEqual(support.frequency_of(saved), 880)
        self.assertEqual(support.frequency_of(support.unwrap(core.read_graph(support.GRAPH_ID))), 880)
        self.assertEqual(support.frequency_of(support.unwrap(core.apply(command))), 880)

    def test_a_receipt_snapshot_does_not_change_after_later_commits(self):
        core = support.create()
        first = support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "first")
        first_saved = support.unwrap(core.apply(first))
        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 660, 1, "second")))

        self.assertEqual(support.unwrap(core.apply(first)), first_saved)


if __name__ == "__main__":
    unittest.main()
