"""JavaScript object key order used by command fingerprints (M2.5-03a).

``JSON.stringify`` sorts integer-index keys ahead of ordinary string keys and
leaves the rest in insertion order. These tests pin the rules and the boundaries
the review probe named: ``"01"`` and ``"4294967295"`` are ordinary string keys.
"""

from __future__ import annotations

import sys
import unittest

import support  # noqa: F401  (puts packages/anae-core/python on sys.path)

from anae_core.jsjson import is_array_index, js_json_dumps, ordered


class ArrayIndexTests(unittest.TestCase):
    def test_accepts_canonical_integer_strings(self):
        for key in ("0", "1", "2", "42", "4294967294"):
            self.assertTrue(is_array_index(key), key)

    def test_rejects_leading_zeros(self):
        for key in ("01", "00", "0001"):
            self.assertFalse(is_array_index(key), key)

    def test_rejects_one_past_the_limit(self):
        self.assertFalse(is_array_index("4294967295"))
        self.assertFalse(is_array_index("4294967296"))
        self.assertFalse(is_array_index("99999999999999999999"))

    def test_rejects_signed_fractional_and_padded_forms(self):
        for key in ("-1", "+1", "1.0", " 1", "1 ", "1e3", "0x10", "", "1,2"):
            self.assertFalse(is_array_index(key), key)

    def test_rejects_non_ascii_digits(self):
        # ``str.isdigit`` would accept these, but JavaScript array indices are
        # decimal ASCII only.
        for key in ("١", "١٢٣", "１２３"):
            self.assertFalse(is_array_index(key), key)


class KeyOrderTests(unittest.TestCase):
    def test_integer_index_keys_come_first_in_numeric_order(self):
        keys = list(ordered({"b": 1, "10": 2, "a": 3, "9": 4}))
        self.assertEqual(keys, ["9", "10", "b", "a"])

    def test_string_keys_keep_insertion_order(self):
        # Alphabetical sorting would give ["a", "z"]; JavaScript keeps insertion.
        self.assertEqual(list(ordered({"z": 1, "a": 2})), ["z", "a"])

    def test_mixed_keys_group_indices_then_strings(self):
        self.assertEqual(list(ordered({"plain": 1, "2": 2, "01": 3, "1": 4})),
                         ["1", "2", "plain", "01"])

    def test_boundary_keys(self):
        keys = list(ordered({"4294967295": 1, "4294967294": 2, "01": 3, "0": 4}))
        self.assertEqual(keys, ["0", "4294967294", "4294967295", "01"])

    def test_nested_objects_are_reordered_too(self):
        value = {"node": {"parameters": {"2": 440, "1": 220}, "id": "extra"}}
        self.assertEqual(list(ordered(value)["node"]["parameters"]), ["1", "2"])
        self.assertEqual(list(ordered(value)["node"]), ["parameters", "id"])

    def test_array_element_order_is_kept(self):
        self.assertEqual(ordered([3, 1, 2]), [3, 1, 2])
        self.assertEqual(ordered([{"2": 1, "1": 2}, "x"]), [{"1": 2, "2": 1}, "x"])

    def test_non_string_keys_are_coerced_like_javascript(self):
        self.assertEqual(list(ordered({2: "b", 1: "a", "plain": "c"})), ["1", "2", "plain"])

    def test_does_not_mutate_the_input(self):
        value = {"2": 440, "1": 220}
        ordered(value)
        self.assertEqual(list(value), ["2", "1"])


class FingerprintEqualityTests(unittest.TestCase):
    def test_reordered_integer_keys_produce_one_signature(self):
        self.assertEqual(js_json_dumps({"2": 440, "1": 220}), js_json_dumps({"1": 220, "2": 440}))
        self.assertEqual(js_json_dumps({"2": 440, "1": 220, "plain": 1}),
                         js_json_dumps({"plain": 1, "1": 220, "2": 440}))

    def test_ordinary_string_key_order_changes_the_signature(self):
        self.assertNotEqual(js_json_dumps({"01": 220, "plain": 440}),
                            js_json_dumps({"plain": 440, "01": 220}))

    def test_limit_boundary_behaves_as_a_string_key(self):
        self.assertNotEqual(js_json_dumps({"4294967295": 220, "01": 440}),
                            js_json_dumps({"01": 440, "4294967295": 220}))
        self.assertEqual(js_json_dumps({"4294967294": 220, "0": 440}),
                         js_json_dumps({"0": 440, "4294967294": 220}))

    def test_serialized_form_is_compact_and_keeps_unicode(self):
        self.assertEqual(js_json_dumps([{"2": 1, "1": 2}]), '[{"1":2,"2":1}]')
        self.assertEqual(js_json_dumps({"名": 1}), '{"名":1}')


class NumberFingerprintTests(unittest.TestCase):
    """M2.5-03b: numbers are read the way JavaScript reads them after JSON.parse."""

    def test_integral_float_and_int_are_one_value(self):
        self.assertEqual(js_json_dumps({"value": 880}), js_json_dumps({"value": 880.0}))
        self.assertEqual(js_json_dumps({"value": 880.0}), '{"value":880}')

    def test_integers_beyond_the_safe_range_use_the_double_value(self):
        self.assertEqual(js_json_dumps({"value": 9007199254740992}),
                         js_json_dumps({"value": 9007199254740992.0}))

    def test_javascript_rounding_folds_neighbouring_literals(self):
        # 2**53 + 1 is not representable, so JSON.parse rounds it to 2**53.
        self.assertEqual(js_json_dumps({"value": 9007199254740992}),
                         js_json_dumps({"value": 9007199254740993}))

    def test_representable_neighbour_stays_distinct(self):
        self.assertNotEqual(js_json_dumps({"value": 9007199254740992}),
                            js_json_dumps({"value": 9007199254740994}))

    def test_negative_zero_prints_as_zero(self):
        self.assertEqual(js_json_dumps({"value": -0.0}), js_json_dumps({"value": 0}))
        self.assertEqual(js_json_dumps({"value": -0.0}), '{"value":0}')

    def test_overflowing_integer_serializes_as_null(self):
        # JSON.parse turns an overflowing literal into Infinity; JSON.stringify
        # prints Infinity as null.
        self.assertEqual(js_json_dumps({"value": 10**400}), '{"value":null}')

    def test_bool_is_not_a_number(self):
        self.assertEqual(js_json_dumps({"value": True}), '{"value":true}')
        self.assertEqual(js_json_dumps({"value": False}), '{"value":false}')

    def test_fractional_values_keep_their_shortest_form(self):
        self.assertEqual(js_json_dumps({"value": 0.375}), '{"value":0.375}')
        self.assertNotEqual(js_json_dumps({"value": 0.1}), js_json_dumps({"value": 0.2}))

    def test_large_integral_double_prints_without_a_fraction_part(self):
        self.assertEqual(js_json_dumps({"value": 9007199254740992.0}), '{"value":9007199254740992}')


class LongKeyTests(unittest.TestCase):
    """M2.5-03b: over-long digit keys are ordinary string keys, not exceptions."""

    def test_overlong_digit_key_is_not_an_array_index(self):
        for digits in (4301, 5000, 100):
            self.assertFalse(is_array_index("9" * digits), digits)
        self.assertTrue(is_array_index("4294967294"))
        self.assertFalse(is_array_index("4294967295"))

    def test_overlong_key_serializes_without_integer_conversion(self):
        key = "9" * 4301
        text = js_json_dumps({key: 220})
        self.assertEqual(text, '{"%s":220}' % key)

    def test_integer_string_limit_is_unchanged(self):
        before = sys.get_int_max_str_digits()
        js_json_dumps({"9" * 4301: 220, "4294967294": 1})
        self.assertEqual(sys.get_int_max_str_digits(), before)


if __name__ == "__main__":
    unittest.main()
