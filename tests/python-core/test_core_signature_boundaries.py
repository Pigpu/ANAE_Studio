"""Command signature boundaries (M2.5-03b).

Two inputs used to break receipt matching:

* the same numeric value written as an integer and as a fractional literal, and
* a parameter key longer than Python's integer string conversion limit.

Both must behave like the TypeScript Core, which reads every number as an
IEEE-754 double and never treats an over-long digit string as an array index.
"""

from __future__ import annotations

import sys
import unittest

import support

from anae_core import check_command_document

LARGE_GRAPH_ID = support.FIXTURES["graphs"]["largeNumber"]["graphId"]
LONG_KEY = "9" * 4301


def add_large(value, expected_revision: int = 0, command_id: str = "large-number-replay",
              node_id: str = "extra") -> dict:
    return support.command(
        [support.operation("node.add", node=support.large_node(value, node_id))],
        expected_revision, command_id, graph_id=LARGE_GRAPH_ID,
    )


def add_large_parameters(parameters: dict, expected_revision: int = 0,
                         command_id: str = "long-key", node_id: str = "other") -> dict:
    node = {"id": node_id, "moduleId": "anae.large", "moduleVersion": "0.1.0",
            "layerId": support.LAYER, "parameters": dict(parameters)}
    return support.command([support.operation("node.add", node=node)],
                           expected_revision, command_id, graph_id=LARGE_GRAPH_ID)


class LargeNumberReplayTests(unittest.TestCase):
    def test_integer_and_fractional_forms_of_one_value_share_a_receipt(self):
        core = support.create_large()
        first = support.unwrap(core.apply(add_large(9007199254740992)))
        commit = core.last_commit()

        replay = core.apply(add_large(9007199254740992.0, expected_revision=0))

        self.assertTrue(replay["ok"], replay)
        self.assertEqual(replay["value"], first)
        self.assertEqual(support.unwrap(core.read_graph(LARGE_GRAPH_ID)), first)
        self.assertEqual(core.revision(), 1)
        self.assertEqual(core.last_commit(), commit)
        self.assertEqual(support.node_of(first, "extra")["parameters"]["frequency"],
                         9007199254740992)

    def test_javascript_rounding_control_replays_the_same_receipt(self):
        core = support.create_large()
        first = support.unwrap(core.apply(add_large(9007199254740992)))

        # 2**53 + 1 is not representable as a double, so JSON.parse rounds it to
        # 2**53 and the TypeScript Core sees the same command.
        replay = core.apply(add_large(9007199254740993, expected_revision=0))

        self.assertTrue(replay["ok"], replay)
        self.assertEqual(replay["value"], first)
        self.assertEqual(core.revision(), 1)

    def test_a_representable_neighbour_is_a_real_value_change(self):
        core = support.create_large()
        saved = support.unwrap(core.apply(add_large(9007199254740992)))
        commit = core.last_commit()

        result = core.apply(add_large(9007199254740994, expected_revision=0))

        self.assertEqual(support.error_code(result), "INVALID_GRAPH")
        self.assertEqual(support.unwrap(core.read_graph(LARGE_GRAPH_ID)), saved)
        self.assertEqual(core.last_commit(), commit)

    def test_replays_do_not_advance_the_revision_or_republish_the_event(self):
        core = support.create_large()
        first = support.unwrap(core.apply(add_large(9007199254740992)))
        commit = core.last_commit()

        for value in (9007199254740992.0, 9007199254740993, 9007199254740992):
            replay = core.apply(add_large(value, expected_revision=0))
            self.assertTrue(replay["ok"], value)

        self.assertEqual(core.revision(), 1)
        self.assertEqual(core.last_commit(), commit)

        advanced = support.unwrap(core.apply(
            support.command([support.operation("parameter.set", nodeId="extra",
                                               parameterId="frequency",
                                               value=9007199254740994)],
                            first["revision"], "after-replays", graph_id=LARGE_GRAPH_ID)))
        self.assertEqual(advanced["revision"], 2)
        self.assertEqual(core.last_commit()["payload"]["revision"], 2)

    def test_a_different_expected_revision_is_still_rejected(self):
        core = support.create_large()
        support.unwrap(core.apply(add_large(9007199254740992)))
        result = core.apply(add_large(9007199254740992.0, expected_revision=1))
        self.assertEqual(support.error_code(result), "INVALID_GRAPH")


class LongNumericKeyTests(unittest.TestCase):
    def test_direct_core_apply_reports_a_contract_error(self):
        core = support.create_large()

        result = core.apply(add_large_parameters({LONG_KEY: 220}))

        self.assertFalse(result["ok"])
        self.assertEqual(support.error_code(result), "INVALID_GRAPH")
        self.assertEqual(core.revision(), 0)
        self.assertIsNone(core.last_commit())

    def test_the_public_schema_rejects_the_over_long_id_first(self):
        command = add_large_parameters({LONG_KEY: 220})
        self.assertEqual(support.error_code(check_command_document(command)), "INVALID_SCHEMA")

    def test_a_failed_long_key_batch_does_not_consume_the_command_id(self):
        core = support.create_large()
        self.assertEqual(support.error_code(
            core.apply(add_large_parameters({LONG_KEY: 220}, command_id="shared-id"))),
            "INVALID_GRAPH")

        saved = support.unwrap(core.apply(
            add_large(220, expected_revision=0, command_id="shared-id")))

        self.assertEqual(saved["revision"], 1)
        self.assertEqual(core.last_commit()["payload"]["commandId"], "shared-id")

    def test_the_integer_string_limit_is_not_changed(self):
        before = sys.get_int_max_str_digits()
        core = support.create_large()
        core.apply(add_large_parameters({LONG_KEY: 220}))
        self.assertEqual(sys.get_int_max_str_digits(), before)


class ArrayIndexBoundaryRegressionTests(unittest.TestCase):
    """M2.5-03a behaviour must survive the M2.5-03b repair."""

    def test_largest_index_is_order_insensitive(self):
        core = support.create_numeric()
        first = support.unwrap(core.apply(support.command(
            [support.operation("node.add", node=support.numeric_node(
                {"4294967294": 220, "0": 440}, "extra3"))],
            0, "max-index", graph_id=support.FIXTURES["graphs"]["numericKeys"]["graphId"])))
        replay = core.apply(support.command(
            [support.operation("node.add", node=support.numeric_node(
                {"0": 440, "4294967294": 220}, "extra3"))],
            0, "max-index", graph_id=support.FIXTURES["graphs"]["numericKeys"]["graphId"]))
        self.assertTrue(replay["ok"], replay)
        self.assertEqual(replay["value"], first)

    def test_one_past_the_limit_and_leading_zero_keys_keep_order(self):
        core = support.create_numeric()
        graph_id = support.FIXTURES["graphs"]["numericKeys"]["graphId"]
        support.unwrap(core.apply(support.command(
            [support.operation("node.add", node=support.numeric_node(
                {"4294967295": 220, "01": 440}, "extra4"))],
            0, "past-limit", graph_id=graph_id)))
        swapped = core.apply(support.command(
            [support.operation("node.add", node=support.numeric_node(
                {"01": 440, "4294967295": 220}, "extra4"))],
            0, "past-limit", graph_id=graph_id))
        self.assertEqual(support.error_code(swapped), "INVALID_GRAPH")


if __name__ == "__main__":
    unittest.main()
