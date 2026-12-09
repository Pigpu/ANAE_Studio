"""SDK error boundary (M2.5-07).

Operation methods return the same ``Result<T>`` shape the Core uses
(``{"ok": True, "value": ...}`` or ``{"ok": False, "error": {code, message[, path]}}``);
query methods return plain detached values. Contract failures are never raised.
This module centralises the few places where transport/OS exceptions have to be
translated into that public shape, and normalises Core/Workspace diagnostic paths
to JSON Pointers at the SDK boundary. The error object itself is built by
:func:`anae_core.errors.failure`, so the nine frozen contract codes and the
"no additional properties" rule from M2.5-06c cannot drift.
"""

from __future__ import annotations

import functools
import re
from typing import Any, Callable, Optional

from anae_core.errors import ERROR_CODES, failure


# The public error Schema accepts an empty path or a JSON Pointer (starts with
# "/"). Core/workspace diagnostics use readable dotted/bracket paths such as
# "format", "operations[0]" or "layout.osc"; the SDK normalises them at its
# public boundary (or omits an unparsable one) so every SDK failure object is
# schema-valid without changing the Core's own diagnostics.
_BRACKET_INDEX = re.compile(r"\[(\d+)\]")


def to_json_pointer(path: Any) -> Optional[str]:
    """Return a JSON Pointer for a Core diagnostic path, or ``None``."""

    if path is None:
        return None
    if not isinstance(path, str):
        return None
    if path == "" or path.startswith("/"):
        return path
    text = _BRACKET_INDEX.sub(r".\1", path)
    parts = [part for part in text.split(".") if part != ""]
    if not parts:
        return None
    return "/" + "/".join(parts)


def public_result(result: Any) -> Any:
    """Normalise a Core/Workspace/native result for the SDK's public boundary."""

    if not isinstance(result, dict) or result.get("ok") is not False:
        return result
    error = result.get("error")
    if not isinstance(error, dict) or "path" not in error:
        return result
    normalised = dict(error)
    pointer = to_json_pointer(normalised.get("path"))
    if pointer is None:
        normalised.pop("path", None)
    else:
        normalised["path"] = pointer
    return {**result, "error": normalised}


def public_boundary(method: Callable[..., Any]) -> Callable[..., Any]:
    """Decorate a public SDK method so its failures satisfy the public Schema."""

    @functools.wraps(method)
    def wrapper(*args: Any, **kwargs: Any) -> Any:
        return public_result(method(*args, **kwargs))

    return wrapper


class SdkError(RuntimeError):
    """A programming misuse that cannot be expressed as a contract result."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


def sdk_failure(code: str, message: str, path: Optional[str] = None) -> dict:
    """Build a public failure through the Core builder (validated code set)."""

    if code not in ERROR_CODES:
        code = "INTERNAL"
    return failure(code, message, path)


def internal_error(operation: str, error: BaseException) -> dict:
    """Map an unexpected exception to the public ``INTERNAL`` result."""

    detail = str(error).strip()
    message = f"{operation} failed{(': ' + detail) if detail else '.'}"
    return sdk_failure("INTERNAL", message)


def invalid_schema(operation: str, message: str, path: Optional[str] = None) -> dict:
    return failure("INVALID_SCHEMA", f"{operation}: {message}", path)


def invalid_graph(operation: str, message: str, path: Optional[str] = None) -> dict:
    return failure("INVALID_GRAPH", f"{operation}: {message}", path)


def not_found(operation: str, message: str, path: Optional[str] = None) -> dict:
    return failure("NOT_FOUND", f"{operation}: {message}", path)


def unsupported(operation: str, message: str, path: Optional[str] = None) -> dict:
    return failure("UNSUPPORTED_CAPABILITY", f"{operation}: {message}", path)


def ensure_result(value: Any, operation: str) -> dict:
    """Accept a Core result, or wrap a plain value as ``ok``."""

    if isinstance(value, dict) and "ok" in value and isinstance(value["ok"], bool):
        return value
    return {"ok": True, "value": value}
