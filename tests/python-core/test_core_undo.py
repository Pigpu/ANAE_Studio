"""One-step undo: restored content, monotonic revision, voided command IDs."""

from __future__ import annotations

import unittest

import support


class UndoSingleStepTests(unittest.TestCase):
    def test_undo_without_a_commit_is_not_found(self):
        core = support.create()
        result = core.undo()
        self.assertEqual(support.error_code(result), "NOT_FOUND")

    def test_undo_restores_the_previous_content_as_a_new_revision(self):
        core = support.create()
        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "edit")))

        restored = support.unwrap(core.undo())

        self.assertEqual(support.frequency_of(restored), 440)
        self.assertEqual(restored["revision"], 2)
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), restored)

    def test_undo_only_goes_back_one_step(self):
        core = support.create()
        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 660, 0, "first")))
        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 880, 1, "second")))

        restored = support.unwrap(core.undo())

        self.assertEqual(support.frequency_of(restored), 660)
        self.assertEqual(restored["revision"], 3)

    def test_a_second_undo_has_nothing_left_to_restore(self):
        core = support.create()
        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "edit")))
        support.unwrap(core.undo())

        self.assertEqual(support.error_code(core.undo()), "NOT_FOUND")

    def test_undo_clears_the_last_commit_event(self):
        core = support.create()
        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "edit")))
        self.assertIsNotNone(core.last_commit())

        support.unwrap(core.undo())

        self.assertIsNone(core.last_commit())

    def test_undo_after_a_failed_batch_still_restores_the_last_commit(self):
        core = support.create()
        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "edit")))
        self.assertEqual(support.error_code(
            core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 9000, 1, "invalid"))),
            "INVALID_GRAPH")

        restored = support.unwrap(core.undo())

        self.assertEqual(support.frequency_of(restored), 440)
        self.assertEqual(restored["revision"], 2)

    def test_undo_advances_past_the_larger_of_the_two_revisions(self):
        core = support.create()
        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "edit")))
        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 660, 1, "edit-2")))
        restored = support.unwrap(core.undo())
        self.assertEqual(restored["revision"], 3)

        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 550, 3, "after-undo")))
        again = support.unwrap(core.undo())
        self.assertEqual(again["revision"], 5)
        self.assertEqual(support.frequency_of(again), 880)


class UndoVoidsCommandIdsTests(unittest.TestCase):
    def test_a_voided_command_id_cannot_write_again(self):
        core = support.create()
        command = support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "will-be-undone")
        support.unwrap(core.apply(command))
        support.unwrap(core.undo())

        result = core.apply(command)

        self.assertEqual(support.error_code(result), "INVALID_GRAPH")
        self.assertEqual(support.frequency_of(support.unwrap(core.read_graph(support.GRAPH_ID))), 440)

    def test_a_voided_command_id_with_new_content_is_still_rejected(self):
        core = support.create()
        command = support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "will-be-undone")
        support.unwrap(core.apply(command))
        restored = support.unwrap(core.undo())

        reused = support.set_parameter(support.OSC, support.FREQUENCY, 550, restored["revision"],
                                       "will-be-undone")
        result = core.apply(reused)

        self.assertEqual(support.error_code(result), "INVALID_GRAPH")

    def test_undo_voids_every_command_id_committed_before_it(self):
        core = support.create()
        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 660, 0, "first")))
        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 880, 1, "second")))
        support.unwrap(core.undo())

        for command_id, revision, value in (("first", 3, 660), ("second", 3, 880)):
            result = core.apply(support.set_parameter(support.OSC, support.FREQUENCY, value,
                                                      revision, command_id))
            self.assertEqual(support.error_code(result), "INVALID_GRAPH", command_id)

    def test_a_new_command_id_after_undo_commits_normally(self):
        core = support.create()
        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "old")))
        restored = support.unwrap(core.undo())

        saved = support.unwrap(core.apply(
            support.set_parameter(support.OSC, support.FREQUENCY, 550, restored["revision"], "fresh")))

        self.assertEqual(saved["revision"], 3)
        self.assertEqual(support.frequency_of(saved), 550)
        self.assertEqual(core.last_commit()["payload"]["commandId"], "fresh")

    def test_a_stale_revision_after_undo_conflicts_before_writing(self):
        core = support.create()
        support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "old")))
        support.unwrap(core.undo())

        result = core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 550, 0, "stale"))

        self.assertEqual(support.error_code(result), "REVISION_CONFLICT")
        self.assertEqual(support.frequency_of(support.unwrap(core.read_graph(support.GRAPH_ID))), 440)

    def test_undo_clears_receipts_so_a_voided_id_is_not_a_replay_hit(self):
        core = support.create()
        command = support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "once")
        support.unwrap(core.apply(command))
        support.unwrap(core.undo())

        # A voided ID must fail even though the receipt would otherwise replay.
        self.assertEqual(support.error_code(core.apply(command)), "INVALID_GRAPH")
        self.assertIsNone(core.last_commit())


if __name__ == "__main__":
    unittest.main()
