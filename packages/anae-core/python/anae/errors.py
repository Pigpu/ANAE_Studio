"""Public errors raised by the :mod:`anae` script facade.

The facade keeps the accepted ``anae_sdk``/Core ``Result`` contract underneath;
at the script boundary a failed ``Result`` becomes a small exception hierarchy
with the same ``code``/``message``/``path`` fields (the original object stays
available as ``error.result``). Programming misuse that the contract cannot
represent is still a ``RuntimeError``/``TypeError``/``ValueError`` child, as in
``anae_sdk``.
"""

from __future__ import annotations

from typing import Any, Mapping, Optional

__all__ = [
    "AneError",
    "AneDeveloperError",
    "AneRenderUnavailable",
    "Cancelled",
    "EditContextError",
    "Internal",
    "InvalidGraph",
    "InvalidSchema",
    "LockedScope",
    "NativeUnavailable",
    "NotFound",
    "RevisionConflict",
    "StaleHandle",
    "UnknownModule",
    "UnknownParameter",
    "UnsupportedCapability",
    "error_from_result",
    "raise_for_result",
]


class AneError(Exception):
    """A contract failure from the Core/SDK, as a Python exception."""

    code = "INTERNAL"

    def __init__(self, message: str, *, code: Optional[str] = None,
                 path: Optional[str] = None,
                 result: Optional[Mapping[str, Any]] = None) -> None:
        super().__init__(message)
        if code is not None:
            self.code = code
        self.message = str(message)
        self.path = path
        self.result = dict(result) if isinstance(result, Mapping) else None

    def __str__(self) -> str:
        text = f"{self.code}: {self.message}"
        if self.path:
            text += f" (at {self.path})"
        return text


class InvalidSchema(AneError):
    code = "INVALID_SCHEMA"


class InvalidGraph(AneError):
    code = "INVALID_GRAPH"


class UnknownModule(AneError):
    code = "UNKNOWN_MODULE"


class NotFound(AneError):
    code = "NOT_FOUND"


class RevisionConflict(AneError):
    code = "REVISION_CONFLICT"


class LockedScope(AneError):
    code = "LOCKED_SCOPE"


class UnsupportedCapability(AneError):
    code = "UNSUPPORTED_CAPABILITY"


class Cancelled(AneError):
    code = "CANCELLED"


class Internal(AneError):
    code = "INTERNAL"


class NativeUnavailable(Internal):
    """The native engine library is missing; render/preview/export need it."""


class AneDeveloperError(RuntimeError):
    """Programming misuse at the script boundary (not a Core contract result)."""


class EditContextError(AneDeveloperError):
    """A graph handle was mutated outside its ``with project.edit()`` block."""


class StaleHandle(AneDeveloperError):
    """A node/connection handle refers to an object that is no longer in the graph."""


class UnknownParameter(InvalidGraph):
    """A keyword parameter does not exist on the selected module definition."""


_ERROR_CLASSES = {
    "INVALID_SCHEMA": InvalidSchema,
    "INVALID_GRAPH": InvalidGraph,
    "UNKNOWN_MODULE": UnknownModule,
    "NOT_FOUND": NotFound,
    "REVISION_CONFLICT": RevisionConflict,
    "LOCKED_SCOPE": LockedScope,
    "UNSUPPORTED_CAPABILITY": UnsupportedCapability,
    "CANCELLED": Cancelled,
    "INTERNAL": Internal,
}


def error_from_result(result: Mapping[str, Any]) -> AneError:
    """Convert a failed Core/SDK ``Result`` into the matching facade error."""

    payload = result.get("error") if isinstance(result, Mapping) else None
    payload = payload if isinstance(payload, Mapping) else {}
    code = payload.get("code") if isinstance(payload.get("code"), str) else "INTERNAL"
    message = payload.get("message") if isinstance(payload.get("message"), str) else "operation failed"
    path = payload.get("path") if isinstance(payload.get("path"), str) else None
    error_class = _ERROR_CLASSES.get(code, Internal)
    return error_class(message, code=code, path=path, result=result)


def raise_for_result(result: Mapping[str, Any]) -> Any:
    """Return ``result['value']`` or raise the matching facade error."""

    if not isinstance(result, Mapping) or not result.get("ok"):
        raise error_from_result(result if isinstance(result, Mapping) else {})
    return result.get("value")
