"""Command receipts with numeric parameter IDs (M2.5-03a).

A module may declare parameters with numeric string IDs. Two ``node.add``
commands whose parameter maps hold the same values under a different key order
are the same edit to JavaScript, so the Core must treat the retry as a replay:
return the stored snapshot, keep the revision, and publish no second commit.
"""

from __future__ import annotations

import copy
import unittest

import support

NUMERIC_GRAPH_ID = support.FIXTURES["graphs"]["numericKeys"]["graphId"]


def add_numeric(parameters: dict, expected_revision: int = 0, command_id: str = "numeric-replay",
                node_id: str = "extra") -> dict:
    return support.command(
        [support.operation("node.add", node=support.numeric_node(parameters, node_id))],
        expected_revision, command_id, graph_id=NUMERIC_GRAPH_ID,
    )


class NumericKeyReplayTests(unittest.TestCase):
    def test_reordered_integer_keys_return_the_stored_receipt(self):
        core = support.create_numeric()
        first = support.unwrap(core.apply(add_numeric({"1": 220, "2": 440})))
        self.assertEqual(first["revision"], 1)

        replay = core.apply(add_numeric({"2": 440, "1": 220}, expected_revision=0))

        self.assertTrue(replay["ok"], replay)
        self.assertEqual(replay["value"], first)
        self.assertEqual(support.unwrap(core.read_graph(NUMERIC_GRAPH_ID)), first)
        self.assertEqual(core.revision(), 1)

    def test_replay_publishes_no_second_commit(self):
        core = support.create_numeric()
        support.unwrap(core.apply(add_numeric({"1": 220, "2": 440})))
        commit = core.last_commit()

        support.unwrap(core.apply(add_numeric({"2": 440, "1": 220}, expected_revision=0)))

        self.assertEqual(core.last_commit(), commit)
        self.assertEqual(core.last_commit()["payload"]["revision"], 1)

    def test_numeric_and_string_keys_are_compared_as_two_groups(self):
        core = support.create_numeric()
        first = support.unwrap(core.apply(
            add_numeric({"2": 220, "plain": 440, "1": 660})))
        commit = core.last_commit()

        for parameters in ({"1": 660, "plain": 440, "2": 220},
                           {"plain": 440, "2": 220, "1": 660}):
            replay = core.apply(add_numeric(parameters, expected_revision=0))
            self.assertTrue(replay["ok"], parameters)
            self.assertEqual(replay["value"], first)
        self.assertEqual(core.last_commit(), commit)
        self.assertEqual(core.revision(), 1)

    def test_changed_value_under_a_new_key_order_is_rejected(self):
        core = support.create_numeric()
        saved = support.unwrap(core.apply(add_numeric({"1": 220, "2": 440})))
        commit = core.last_commit()

        result = core.apply(add_numeric({"2": 880, "1": 220}, expected_revision=0))

        self.assertEqual(support.error_code(result), "INVALID_GRAPH")
        self.assertEqual(support.unwrap(core.read_graph(NUMERIC_GRAPH_ID)), saved)
        self.assertEqual(core.last_commit(), commit)

    def test_retry_after_a_later_commit_returns_the_old_receipt(self):
        core = support.create_numeric()
        first = support.unwrap(core.apply(add_numeric({"1": 220, "2": 440})))
        latest = support.unwrap(core.apply(
            support.command([support.operation("parameter.set", nodeId="extra",
                                               parameterId="1", value=330)],
                            first["revision"], "after-retry", graph_id=NUMERIC_GRAPH_ID)))

        replay = core.apply(add_numeric({"2": 440, "1": 220}, expected_revision=0))

        self.assertTrue(replay["ok"], replay)
        self.assertEqual(replay["value"], first)
        self.assertEqual(support.unwrap(core.read_graph(NUMERIC_GRAPH_ID)), latest)

    def test_retry_with_a_different_expected_revision_is_rejected(self):
        core = support.create_numeric()
        support.unwrap(core.apply(add_numeric({"1": 220, "2": 440})))

        result = core.apply(add_numeric({"2": 440, "1": 220}, expected_revision=1))

        self.assertEqual(support.error_code(result), "INVALID_GRAPH")

    def test_stale_revision_with_a_new_command_id_still_conflicts(self):
        core = support.create_numeric()
        support.unwrap(core.apply(add_numeric({"1": 220, "2": 440})))

        result = core.apply(add_numeric({"2": 440, "1": 220}, expected_revision=0,
                                        command_id="stale-new"))

        self.assertEqual(support.error_code(result), "REVISION_CONFLICT")
        self.assertEqual(core.revision(), 1)


class StringKeyOrderTests(unittest.TestCase):
    def test_leading_zero_keys_keep_insertion_order(self):
        core = support.create_numeric()
        support.unwrap(core.apply(
            add_numeric({"01": 220, "plain": 440}, command_id="string-order")))

        swapped = core.apply(add_numeric({"plain": 440, "01": 220},
                                         expected_revision=0, command_id="string-order"))

        self.assertEqual(support.error_code(swapped), "INVALID_GRAPH")
        self.assertEqual(core.revision(), 1)

    def test_one_past_the_index_limit_is_a_string_key(self):
        core = support.create_numeric()
        support.unwrap(core.apply(
            add_numeric({"4294967295": 220, "01": 440}, command_id="boundary")))

        result = core.apply(add_numeric({"01": 440, "4294967295": 220},
                                        expected_revision=0, command_id="boundary"))

        self.assertEqual(support.error_code(result), "INVALID_GRAPH")

    def test_the_largest_array_index_is_still_an_index(self):
        core = support.create_numeric()
        first = support.unwrap(core.apply(
            add_numeric({"4294967294": 220, "0": 440}, command_id="max-index")))

        replay = core.apply(add_numeric({"0": 440, "4294967294": 220},
                                        expected_revision=0, command_id="max-index"))

        self.assertTrue(replay["ok"], replay)
        self.assertEqual(replay["value"], first)


class UndoAndSnapshotTests(unittest.TestCase):
    def test_undo_voids_a_numeric_key_command(self):
        core = support.create_numeric()
        command = add_numeric({"1": 220, "2": 440}, command_id="numeric-voided")
        support.unwrap(core.apply(command))
        restored = support.unwrap(core.undo())

        replay = core.apply(add_numeric({"2": 440, "1": 220},
                                        expected_revision=restored["revision"],
                                        command_id="numeric-voided"))

        self.assertEqual(support.error_code(replay), "INVALID_GRAPH")
        self.assertEqual(support.unwrap(core.read_graph(NUMERIC_GRAPH_ID)), restored)

    def test_a_replayed_snapshot_is_detached(self):
        core = support.create_numeric()
        first = support.unwrap(core.apply(add_numeric({"1": 220, "2": 440})))
        replay = support.unwrap(core.apply(add_numeric({"2": 440, "1": 220}, expected_revision=0)))

        replay["revision"] = 99
        replay["nodes"][-1]["parameters"]["1"] = 1

        self.assertEqual(support.unwrap(core.read_graph(NUMERIC_GRAPH_ID)), first)

    def test_the_commit_event_keeps_the_command_operations(self):
        core = support.create_numeric()
        command = add_numeric({"1": 220, "2": 440})
        support.unwrap(core.apply(copy.deepcopy(command)))

        commit = core.last_commit()
        self.assertEqual(commit["payload"]["operations"], command["operations"])
        self.assertEqual(commit["payload"]["revision"], 1)


if __name__ == "__main__":
    unittest.main()
