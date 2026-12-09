"""Stable result and error shapes shared with the 0.2.0 public contract.

The TypeScript Core returns ``Result<T>`` objects instead of throwing for
business failures. This module mirrors that shape so the same caller code can
read ``result["ok"]``, ``result["value"]`` and ``result["error"]["code"]``.
"""

from __future__ import annotations

from typing import Any, Final, Mapping, Optional

from .jsjson import js_number

# Codes frozen in packages/contracts/src/index.ts. Keeping the frozenset makes a
# typo fail loudly in tests instead of leaking an unknown code to callers.
INVALID_SCHEMA: Final = "INVALID_SCHEMA"
INVALID_GRAPH: Final = "INVALID_GRAPH"
UNKNOWN_MODULE: Final = "UNKNOWN_MODULE"
NOT_FOUND: Final = "NOT_FOUND"
REVISION_CONFLICT: Final = "REVISION_CONFLICT"
LOCKED_SCOPE: Final = "LOCKED_SCOPE"
UNSUPPORTED_CAPABILITY: Final = "UNSUPPORTED_CAPABILITY"
CANCELLED: Final = "CANCELLED"
INTERNAL: Final = "INTERNAL"

ERROR_CODES: Final = frozenset({
    INVALID_SCHEMA, INVALID_GRAPH, UNKNOWN_MODULE, NOT_FOUND,
    REVISION_CONFLICT, LOCKED_SCOPE, UNSUPPORTED_CAPABILITY, CANCELLED, INTERNAL,
})

MAX_SAFE_INTEGER: Final = 2**53 - 1
MIN_SAFE_INTEGER: Final = -(2**53 - 1)


def ok(value: Any) -> dict:
    """Build a successful ``Result``."""

    return {"ok": True, "value": value}


def failure(code: str, message: str, path: Optional[str] = None) -> dict:
    """Build a failed ``Result`` with a stable contract error code."""

    if code not in ERROR_CODES:  # pragma: no cover - guards programmer mistakes
        raise ValueError(f"Unknown contract error code {code!r}.")
    error: dict = {"code": code, "message": message}
    if path is not None:
        error["path"] = path
    return {"ok": False, "error": error}


def is_ok(result: Mapping[str, Any]) -> bool:
    return result.get("ok") is True


def error_code(result: Mapping[str, Any]) -> Optional[str]:
    """Return the contract code of a failed result, or ``None`` when it succeeded."""

    if result.get("ok") is not False:
        return None
    return result["error"]["code"]


def unwrap(result: Mapping[str, Any]) -> Any:
    """Return the value of a successful result, raise on a failure (test helper)."""

    if result.get("ok") is not True:
        error = result["error"]
        raise CoreResultError(error["code"], error["message"], error.get("path"))
    return result["value"]


class CoreResultError(RuntimeError):
    """Raised by :func:`unwrap` so a failing result is not silently ignored."""

    def __init__(self, code: str, message: str, path: Optional[str] = None) -> None:
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message
        self.path = path


def normalize_numbers(value: Any) -> Any:
    """Read every number in a document the way ``JSON.parse`` would.

    JavaScript has one number type, an IEEE-754 double. ``1`` and ``1.0`` are the
    same value, ``9007199254740993`` is read as ``9007199254740992``, and a
    literal outside the finite double range becomes ``Infinity``. Python keeps
    integers exact and apart from floats, so the Core reads incoming documents
    once at the boundary and then validates, fingerprints, applies, snapshots and
    publishes from that same reading. See :func:`anae_core.jsjson.js_number`.
    """

    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        return js_number(value)
    if isinstance(value, float):
        return js_number(value)
    if isinstance(value, dict):
        return {key: normalize_numbers(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [normalize_numbers(item) for item in value]
    return value


def is_finite_number(value: Any) -> bool:
    """``Number.isFinite``: a real number that is neither ``NaN`` nor infinite."""

    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    return value == value and value not in (float("inf"), float("-inf"))


def is_safe_integer(value: Any) -> bool:
    """``Number.isSafeInteger`` including integral floats, as JavaScript reads them."""

    if isinstance(value, bool):
        return False
    if isinstance(value, int):
        return MIN_SAFE_INTEGER <= value <= MAX_SAFE_INTEGER
    if isinstance(value, float):
        return value.is_integer() and MIN_SAFE_INTEGER <= value <= MAX_SAFE_INTEGER
    return False


def is_record(value: Any) -> bool:
    """``typeof value === "object" && !Array.isArray(value) && value !== null``."""

    return isinstance(value, dict)
