"""Serialization and number reading that match JavaScript semantics.

Two separate concerns live here because both encode the same fact: JavaScript
has one number type, an IEEE-754 double, and the TypeScript Core sees every
number only after ``JSON.parse`` has read it as a double.

**Reading numbers** (:func:`js_number`). ``JSON.parse`` turns a literal such as
``9007199254740993`` into the double ``9007199254740992``, and a literal outside
the finite double range into ``Infinity``. Python keeps integers exact, so a
Core that validated and stored Python integers directly would accept and record
values the TypeScript Core never sees. Every value that enters the Python Core is
read through :func:`js_number` once, so validation, the command signature,
application, snapshots, events and receipts all work from the same number.

**Object key order** (:func:`js_json_dumps`). JavaScript enumerates an object's
own string keys in two groups: *array index* keys first in ascending numeric
order, then every other string key in insertion order. An array index follows
ECMA-262: a canonical decimal string for an integer in ``0 .. 2**32 - 2``.
``"1"`` and ``"2"`` are array indices, so ``{"2":440,"1":220}`` and
``{"1":220,"2":440}`` are the same JavaScript object. ``"01"`` is not canonical
and ``"4294967295"`` is one past the limit, so both stay ordinary string keys and
keep their insertion order. Keys are never sorted alphabetically, because that
would also reorder ordinary string keys.

The key test runs before any integer conversion. A key longer than the largest
array index cannot be one, so a 4301-digit key is a plain string key and never
reaches ``int()``, whose string-to-integer conversion Python limits to 4300
digits by default.
"""

from __future__ import annotations

import json
import re
from typing import Any, List, Optional

# ECMA-262 array index range: 0 .. 2**32 - 2 inclusive.
MAX_ARRAY_INDEX = 2**32 - 2
_MAX_ARRAY_INDEX_TEXT = str(MAX_ARRAY_INDEX)

# JavaScript prints integral numbers as plain digits below 1e21 and switches to
# exponential notation from there.
_MAX_PLAIN_INTEGER = 1e21

_POSITIVE_INFINITY = float("inf")
_NEGATIVE_INFINITY = float("-inf")

# Canonical decimal form only: no sign, no leading zeros, no whitespace.
_ARRAY_INDEX = re.compile(r"0|[1-9][0-9]*")


def is_array_index(key: str) -> bool:
    """Whether ``key`` is a JavaScript array index string."""

    if _ARRAY_INDEX.fullmatch(key) is None:
        return False
    # Compare text with the limit before converting. Python caps int() input at
    # 4300 decimal digits by default, and an over-long key is not an array index.
    if len(key) != len(_MAX_ARRAY_INDEX_TEXT):
        return len(key) < len(_MAX_ARRAY_INDEX_TEXT)
    return key <= _MAX_ARRAY_INDEX_TEXT


def _array_index_value(key: str) -> Optional[int]:
    return int(key) if is_array_index(key) else None


def js_number(value: Any) -> Any:
    """Read a Python number the way ``JSON.parse`` reads a JSON number.

    Returns the double value as an ``int`` when it is an integral value that
    JavaScript prints in plain digits, and as a ``float`` otherwise. Booleans and
    non-numbers pass through unchanged. An integer too large for a double becomes
    ``inf`` (or ``-inf``), which callers reject through ``Number.isFinite``, and
    ``NaN`` stays ``NaN`` for the same reason.
    """

    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        try:
            number = float(value)
        except OverflowError:
            return _POSITIVE_INFINITY if value > 0 else _NEGATIVE_INFINITY
    elif isinstance(value, float):
        number = value
    else:
        return value

    if number != number:  # NaN
        return number
    if number in (_POSITIVE_INFINITY, _NEGATIVE_INFINITY):
        return number
    if number == 0:
        return 0  # JSON.parse drops the sign of -0 for our purposes; JSON.stringify prints 0
    if number.is_integer() and abs(number) < _MAX_PLAIN_INTEGER:
        return int(number)
    return number


def number_text(value: int | float) -> str:
    """Render a number the way ``JSON.stringify`` prints a double."""

    if isinstance(value, bool):  # pragma: no cover - callers handle bool first
        raise TypeError("bool is not a number here")
    if isinstance(value, float) and (value != value or value in (_POSITIVE_INFINITY, _NEGATIVE_INFINITY)):
        return "null"
    read = js_number(value)
    if isinstance(read, float) and (read != read or read in (_POSITIVE_INFINITY, _NEGATIVE_INFINITY)):
        return "null"
    if isinstance(read, int):
        return str(read)
    return repr(read)


def ordered(value: Any) -> Any:
    """Return ``value`` with every object's keys in JavaScript enumeration order."""

    if isinstance(value, dict):
        indices = []
        others = []
        for position, (raw_key, item) in enumerate(value.items()):
            key = raw_key if isinstance(raw_key, str) else str(raw_key)
            index = _array_index_value(key)
            if index is None:
                others.append((position, key, item))
            else:
                indices.append((index, position, key, item))
        result = {}
        for _, _, key, item in sorted(indices, key=lambda entry: entry[0]):
            result[key] = ordered(item)
        for _, key, item in others:
            result[key] = ordered(item)
        return result
    if isinstance(value, (list, tuple)):
        return [ordered(item) for item in value]
    return value


def _encode(value: Any, parts: List[str]) -> None:
    if value is None:
        parts.append("null")
    elif value is True:
        parts.append("true")
    elif value is False:
        parts.append("false")
    elif isinstance(value, str):
        parts.append(json.dumps(value, ensure_ascii=False))
    elif isinstance(value, (int, float)):
        parts.append(number_text(value))
    elif isinstance(value, (list, tuple)):
        parts.append("[")
        for index, item in enumerate(value):
            if index:
                parts.append(",")
            _encode(item, parts)
        parts.append("]")
    elif isinstance(value, dict):
        parts.append("{")
        for index, (key, item) in enumerate(value.items()):
            if index:
                parts.append(",")
            parts.append(json.dumps(key, ensure_ascii=False))
            parts.append(":")
            _encode(item, parts)
        parts.append("}")
    else:  # pragma: no cover - JSON-shaped input only
        raise TypeError(f"Cannot serialize {type(value).__name__}.")


def js_json_dumps(value: Any) -> str:
    """Serialize ``value`` the way ``JSON.stringify`` would read and print it."""

    parts: List[str] = []
    _encode(ordered(value), parts)
    return "".join(parts)
