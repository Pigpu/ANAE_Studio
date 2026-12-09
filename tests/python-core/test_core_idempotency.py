"""Command receipts: replay once, refuse a reused ID with different content."""

from __future__ import annotations

import copy
import unittest

import support


class ReplayTests(unittest.TestCase):
    def test_replaying_a_command_returns_its_saved_revision(self):
        core = support.create()
        first = support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "first-edit")
        first_saved = support.unwrap(core.apply(first))

        self.assertEqual(support.unwrap(core.apply(first)), first_saved)
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), first_saved)
        self.assertEqual(core.last_commit()["payload"]["revision"], 1)

    def test_replay_after_a_later_commit_returns_the_old_snapshot_and_keeps_the_latest_commit(self):
        core = support.create()
        first = support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "first-edit")
        first_saved = support.unwrap(core.apply(first))
        latest = support.unwrap(core.apply(
            support.set_parameter(support.OSC, support.FREQUENCY, 660, 1, "second-edit")))
        latest_commit = core.last_commit()

        self.assertEqual(support.unwrap(core.apply(first)), first_saved)
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), latest)
        self.assertEqual(core.last_commit(), latest_commit)

    def test_a_replayed_command_only_published_one_event(self):
        core = support.create()
        command = support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "once-only")
        support.unwrap(core.apply(command))
        support.unwrap(core.apply(command))
        support.unwrap(core.apply(command))

        self.assertEqual(core.last_commit()["payload"]["revision"], 1)
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID))["revision"], 1)

    def test_replay_tolerates_integral_floats_the_way_a_json_caller_sends_them(self):
        core = support.create()
        first = support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "same-command")
        saved = support.unwrap(core.apply(first))

        replay = copy.deepcopy(first)
        replay["expectedRevision"] = 0.0
        replay["operations"][0]["value"] = 880.0

        self.assertEqual(support.unwrap(core.apply(replay)), saved)
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID))["revision"], 1)


class ReusedIdTests(unittest.TestCase):
    def test_same_id_with_different_content_is_rejected(self):
        core = support.create()
        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "first-edit")))

        reused = core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 330, 0, "first-edit"))

        self.assertEqual(support.error_code(reused), "INVALID_GRAPH")
        self.assertEqual(support.frequency_of(support.unwrap(core.read_graph(support.GRAPH_ID))), 880)

    def test_same_id_with_a_different_expected_revision_is_rejected(self):
        core = support.create()
        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "first-edit")))

        reused = core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 880, 5, "first-edit"))

        self.assertEqual(support.error_code(reused), "INVALID_GRAPH")

    def test_same_id_with_a_different_operation_count_is_rejected(self):
        core = support.create()
        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "batch-id")))

        reused = core.apply(support.command([
            support.operation("parameter.set", nodeId=support.OSC, parameterId=support.FREQUENCY, value=880),
            support.operation("parameter.set", nodeId=support.OSC, parameterId=support.FREQUENCY, value=881),
        ], 0, "batch-id"))

        self.assertEqual(support.error_code(reused), "INVALID_GRAPH")

    def test_a_receipt_survives_an_unrelated_later_commit(self):
        core = support.create()
        first = support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "keep-me")
        first_saved = support.unwrap(core.apply(first))
        for index, value in enumerate((660, 550, 440), start=1):
            support.unwrap(core.apply(
                support.set_parameter(support.OSC, support.FREQUENCY, value, index, f"later-{index}")))

        self.assertEqual(support.unwrap(core.apply(first)), first_saved)


class LegacySchemaTests(unittest.TestCase):
    def test_legacy_graph_accepts_legacy_commands_and_migrates(self):
        graph = support.initial_graph()
        graph["schemaVersion"] = "0.1.0"
        core = support.create(graph)
        legacy = support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "legacy-edit",
                                       schema_version="0.1.0")

        saved = support.unwrap(core.apply(legacy))

        self.assertEqual(saved["schemaVersion"], "0.2.0")
        self.assertEqual(saved["revision"], 1)
        self.assertEqual(support.frequency_of(saved), 880)
        self.assertEqual(core.last_commit()["schemaVersion"], "0.2.0")

    def test_current_graph_rejects_legacy_commands(self):
        core = support.create()
        legacy = support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "legacy-rejected",
                                       schema_version="0.1.0")
        self.assertEqual(support.error_code(core.apply(legacy)), "INVALID_SCHEMA")

    def test_legacy_commands_cannot_carry_lock_operations(self):
        graph = support.initial_graph()
        graph["schemaVersion"] = "0.1.0"
        core = support.create(graph, options={"allowNodeLock": True})
        command = support.lock_node(support.OSC, True, 0, "legacy-lock", schema_version="0.1.0")
        self.assertEqual(support.error_code(core.apply(command)), "INVALID_SCHEMA")

    def test_legacy_commands_cannot_add_a_locked_node(self):
        graph = support.initial_graph()
        graph["schemaVersion"] = "0.1.0"
        core = support.create(graph, options={"allowNodeLock": True})
        command = support.add_node({**support.gain_node(), "locked": True}, 0, "legacy-locked-node",
                                   schema_version="0.1.0")
        self.assertEqual(support.error_code(core.apply(command)), "INVALID_SCHEMA")

    def test_legacy_commands_cannot_add_layers(self):
        graph = support.initial_graph()
        graph["schemaVersion"] = "0.1.0"
        core = support.create(graph)
        command = support.add_layer("fx", "Effects", False, 0, "legacy-layer", schema_version="0.1.0")
        self.assertEqual(support.error_code(core.apply(command)), "INVALID_SCHEMA")


if __name__ == "__main__":
    unittest.main()
