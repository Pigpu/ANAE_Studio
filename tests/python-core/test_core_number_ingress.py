"""Number ingress (M2.5-03c).

Every number that enters the Python Core is read once as an IEEE-754 double,
exactly as ``JSON.parse`` would read it. Validation, the command signature,
application, snapshots, commit events and receipts then all work from that one
reading.

These tests pin the four cases from the M2.5-03c review probe plus the ordinary
and boundary readings that must not regress.
"""

from __future__ import annotations

import copy
import unittest

import support

from anae_core import create_anae_core, unwrap
from anae_core.jsjson import js_number

# 2**53 + 1 is not representable as a double and is read back as 2**53.
BEYOND_SAFE = 9007199254740993
READS_AS = 9007199254740992
OVERFLOW_LITERAL = int("1" + "0" * 309)

SINE = support.FIXTURES["definitions"][0]


def sine_with_maximum(maximum) -> dict:
    definition = copy.deepcopy(SINE)
    definition["parameters"][0]["maximum"] = maximum
    return definition


def parameter_operation(value) -> dict:
    return {"type": "parameter.set", "nodeId": support.OSC,
            "parameterId": support.FREQUENCY, "value": value}


def envelope_operation(points) -> dict:
    return {"type": "envelope.set", "nodeId": support.OSC,
            "parameterId": support.FREQUENCY, "points": points}


class JsNumberTests(unittest.TestCase):
    def test_integral_floats_become_ints(self):
        self.assertEqual(js_number(880.0), 880)
        self.assertIsInstance(js_number(880.0), int)

    def test_integers_beyond_the_safe_range_are_rounded_to_the_double(self):
        self.assertEqual(js_number(BEYOND_SAFE), READS_AS)
        self.assertEqual(js_number(READS_AS), READS_AS)

    def test_a_representable_neighbour_stays_distinct(self):
        self.assertNotEqual(js_number(BEYOND_SAFE + 1), READS_AS)

    def test_overflowing_integers_become_infinite(self):
        self.assertEqual(js_number(OVERFLOW_LITERAL), float("inf"))
        self.assertEqual(js_number(-OVERFLOW_LITERAL), float("-inf"))

    def test_booleans_keep_boolean_semantics(self):
        self.assertIs(js_number(True), True)
        self.assertIs(js_number(False), False)

    def test_non_numbers_pass_through(self):
        self.assertEqual(js_number("880"), "880")
        self.assertIsNone(js_number(None))

    def test_negative_zero_reads_as_zero(self):
        self.assertEqual(js_number(-0.0), 0)


class InitialGraphIngressTests(unittest.TestCase):
    def test_a_starting_graph_value_is_read_as_a_double(self):
        graph = support.initial_graph()
        graph["nodes"][0]["parameters"][support.FREQUENCY] = BEYOND_SAFE
        core = unwrap(create_anae_core(copy.deepcopy(graph),
                                       [sine_with_maximum(1e20)]))
        stored = support.unwrap(core.read_graph(support.GRAPH_ID))
        self.assertEqual(support.frequency_of(stored), READS_AS)

    def test_an_overflowing_starting_value_is_rejected(self):
        graph = support.initial_graph()
        graph["nodes"][0]["parameters"][support.FREQUENCY] = OVERFLOW_LITERAL
        result = create_anae_core(copy.deepcopy(graph), [sine_with_maximum(1e20)])
        self.assertEqual(support.error_code(result), "INVALID_GRAPH")

    def test_module_declarations_are_read_the_same_way(self):
        # The declared maximum is stored as a double too, so a value read as
        # 2**53 fits a maximum declared as 2**53 + 1.
        graph = support.initial_graph()
        graph["nodes"][0]["parameters"][support.FREQUENCY] = READS_AS
        accepted = create_anae_core(copy.deepcopy(graph),
                                    [sine_with_maximum(BEYOND_SAFE)])
        self.assertTrue(accepted["ok"], accepted)

        # One representable step below that maximum, the same value no longer fits.
        rejected = create_anae_core(copy.deepcopy(graph),
                                    [sine_with_maximum(READS_AS - 1)])
        self.assertEqual(support.error_code(rejected), "INVALID_GRAPH")


class CommitIngressTests(unittest.TestCase):
    def test_first_write_stores_the_double_in_snapshot_event_and_receipt(self):
        core = unwrap(create_anae_core(support.initial_graph(), [sine_with_maximum(1e20)]))
        command = support.set_parameter(support.OSC, support.FREQUENCY, BEYOND_SAFE,
                                        0, "ingress-first-write")

        saved = unwrap(core.apply(command))

        self.assertEqual(saved["revision"], 1)
        self.assertEqual(support.frequency_of(saved), READS_AS)
        commit = core.last_commit()
        self.assertEqual(commit["payload"]["operations"][0]["value"], READS_AS)
        self.assertEqual(core.last_commit()["payload"]["revision"], 1)

        # The stored value is detached from the caller's literal.
        self.assertNotEqual(support.frequency_of(saved), BEYOND_SAFE)

    def test_retry_with_the_read_value_hits_the_receipt(self):
        core = unwrap(create_anae_core(support.initial_graph(), [sine_with_maximum(1e20)]))
        first = unwrap(core.apply(support.set_parameter(
            support.OSC, support.FREQUENCY, BEYOND_SAFE, 0, "ingress-receipt")))
        commit = core.last_commit()

        replay = core.apply(support.set_parameter(
            support.OSC, support.FREQUENCY, READS_AS, 0, "ingress-receipt"))

        self.assertTrue(replay["ok"], replay)
        self.assertEqual(replay["value"], first)
        self.assertEqual(core.revision(), 1)
        self.assertEqual(core.last_commit(), commit)

    def test_value_equal_to_the_module_maximum_after_reading_is_accepted(self):
        core = unwrap(create_anae_core(support.initial_graph(),
                                       [sine_with_maximum(READS_AS)]))
        saved = unwrap(core.apply(support.set_parameter(
            support.OSC, support.FREQUENCY, BEYOND_SAFE, 0, "ingress-at-maximum")))
        self.assertEqual(saved["revision"], 1)
        self.assertEqual(support.frequency_of(saved), READS_AS)


class EnvelopeIngressTests(unittest.TestCase):
    def test_times_that_collapse_to_the_same_double_are_rejected(self):
        core = unwrap(create_anae_core(support.initial_graph(), [sine_with_maximum(8000)]))
        before = support.unwrap(core.read_graph(support.GRAPH_ID))

        result = core.apply(support.command(
            [envelope_operation([
                {"timeSeconds": READS_AS, "value": 220},
                {"timeSeconds": BEYOND_SAFE, "value": 440},
            ])], 0, "ingress-envelope-order"))

        self.assertEqual(support.error_code(result), "INVALID_GRAPH")
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), before)
        self.assertIsNone(core.last_commit())

    def test_an_overflowing_time_is_rejected(self):
        core = unwrap(create_anae_core(support.initial_graph(), [sine_with_maximum(8000)]))
        before = support.unwrap(core.read_graph(support.GRAPH_ID))

        result = core.apply(support.command(
            [envelope_operation([{"timeSeconds": OVERFLOW_LITERAL, "value": 440}])],
            0, "ingress-envelope-overflow"))

        self.assertEqual(support.error_code(result), "INVALID_GRAPH")
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), before)
        self.assertEqual(core.revision(), 0)
        self.assertIsNone(core.last_commit())

    def test_an_overflowing_parameter_value_is_rejected(self):
        core = unwrap(create_anae_core(support.initial_graph(), [sine_with_maximum(1e20)]))
        before = support.unwrap(core.read_graph(support.GRAPH_ID))

        result = core.apply(support.command(
            [parameter_operation(OVERFLOW_LITERAL)], 0, "ingress-param-overflow"))

        self.assertEqual(support.error_code(result), "INVALID_GRAPH")
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), before)
        self.assertIsNone(core.last_commit())


class OrdinaryValueTests(unittest.TestCase):
    def test_ordinary_values_are_unchanged(self):
        core = support.create()
        saved = unwrap(core.apply(support.set_parameter(
            support.OSC, support.FREQUENCY, 880, 0, "ordinary")))
        self.assertEqual(support.frequency_of(saved), 880)
        self.assertIsInstance(support.frequency_of(saved), int)

    def test_fractional_values_survive_the_reading(self):
        core = support.create(support.chained_graph())
        saved = unwrap(core.apply(support.set_parameter(
            support.AMP, support.GAIN, 0.25, 0, "fractional")))
        self.assertEqual(support.gain_of(saved, support.AMP), 0.25)

    def test_the_revision_must_still_be_a_safe_integer(self):
        core = support.create()
        result = core.apply(support.set_parameter(
            support.OSC, support.FREQUENCY, 880, BEYOND_SAFE, "unsafe-revision"))
        self.assertEqual(support.error_code(result), "INVALID_SCHEMA")

    def test_bool_parameters_do_not_become_numbers(self):
        core = support.create()
        command = support.set_parameter(support.OSC, support.FREQUENCY, True, 0, "bool-value")
        result = core.apply(command)
        self.assertEqual(support.error_code(result), "INVALID_GRAPH")
        self.assertEqual(core.revision(), 0)


if __name__ == "__main__":
    unittest.main()
