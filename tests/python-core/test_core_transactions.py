"""All-or-nothing batches: a failing operation keeps the previous graph and event."""

from __future__ import annotations

import unittest

import support


class RollbackTests(unittest.TestCase):
    def test_invalid_batch_does_not_keep_its_earlier_edit(self):
        core = support.create()
        valid = support.operation("parameter.set", nodeId=support.OSC,
                                  parameterId=support.FREQUENCY, value=880)
        invalid = support.operation("parameter.set", nodeId=support.OSC,
                                    parameterId=support.FREQUENCY, value=9000)

        result = core.apply(support.command([valid, invalid], 0, "invalid-batch"))

        self.assertEqual(support.error_code(result), "INVALID_GRAPH")
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), support.initial_graph())
        self.assertIsNone(core.last_commit())

    def test_unknown_parameter_in_a_later_operation_rolls_the_batch_back(self):
        core = support.create()
        operations = [
            support.operation("parameter.set", nodeId=support.OSC, parameterId=support.FREQUENCY, value=880),
            support.operation("parameter.set", nodeId=support.OSC, parameterId="nope", value=1),
        ]
        result = core.apply(support.command(operations, 0, "unknown-parameter"))
        self.assertEqual(support.error_code(result), "INVALID_GRAPH")
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), support.initial_graph())

    def test_missing_node_target_rolls_the_batch_back(self):
        core = support.create(support.chained_graph())
        operations = [
            support.operation("parameter.set", nodeId=support.OSC, parameterId=support.FREQUENCY, value=880),
            support.operation("node.remove", nodeId="ghost"),
        ]
        result = core.apply(support.command(operations, 0, "remove-missing"))
        self.assertEqual(support.error_code(result), "NOT_FOUND")
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), support.chained_graph())
        self.assertIsNone(core.last_commit())

    def test_cascading_removal_rolls_back_when_a_later_operation_fails(self):
        core = support.create(support.chained_graph())
        operations = [
            support.operation("node.remove", nodeId=support.AMP),
            support.operation("parameter.set", nodeId=support.AMP, parameterId=support.GAIN, value=0.25),
        ]
        result = core.apply(support.command(operations, 0, "remove-then-fail"))
        self.assertEqual(support.error_code(result), "NOT_FOUND")
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), support.chained_graph())
        self.assertIsNone(core.last_commit())

    def test_legal_edit_before_a_locked_removal_rolls_back_to_the_last_commit(self):
        core = support.create(support.locked_target_graph())
        saved = support.unwrap(core.apply(
            support.set_parameter(support.OSC, support.FREQUENCY, 660, 0, "legal-first")))
        commit = core.last_commit()
        command = support.command([
            support.operation("parameter.set", nodeId=support.OSC, parameterId=support.FREQUENCY, value=880),
            support.operation("node.remove", nodeId=support.OSC),
        ], saved["revision"], "legal-then-locked-remove")

        result = core.apply(command)

        self.assertEqual(support.error_code(result), "LOCKED_SCOPE")
        current = support.unwrap(core.read_graph(support.GRAPH_ID))
        self.assertEqual(current, saved)
        self.assertEqual(current["revision"], 1)
        self.assertEqual(support.frequency_of(current), 660)
        self.assertEqual(core.last_commit(), commit)

    def test_extra_fields_on_an_operation_are_rejected(self):
        core = support.create(support.chained_graph())
        command = support.remove_node(support.AMP, 0, "remove-extra-field")
        command["operations"][0]["reason"] = "unexpected"

        result = core.apply(command)

        self.assertEqual(support.error_code(result), "INVALID_GRAPH")
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), support.chained_graph())

    def test_empty_batch_is_rejected(self):
        core = support.create()
        result = core.apply(support.command([], 0, "empty-batch"))
        self.assertEqual(support.error_code(result), "INVALID_SCHEMA")

    def test_malformed_command_is_rejected_without_state_change(self):
        core = support.create()
        for broken in (None, "not-a-command", {}, {"type": "graph.apply"}):
            result = core.apply(broken)
            self.assertFalse(result["ok"], broken)
            self.assertEqual(support.error_code(result), "INVALID_SCHEMA")
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), support.initial_graph())

    def test_a_failed_batch_does_not_consume_the_command_id(self):
        core = support.create()
        failing = support.set_parameter(support.OSC, support.FREQUENCY, 9000, 0, "retry-after-failure")
        self.assertEqual(support.error_code(core.apply(failing)), "INVALID_GRAPH")

        retried = support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "retry-after-failure")
        saved = support.unwrap(core.apply(retried))
        self.assertEqual(saved["revision"], 1)
        self.assertEqual(support.frequency_of(saved), 880)


if __name__ == "__main__":
    unittest.main()
