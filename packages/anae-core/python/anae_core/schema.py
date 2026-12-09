"""JSON Schema entry points for machine input.

The accepted TypeScript Core trusts typed callers and does not run the JSON
Schema; its contract is the ``Result`` shape and the stable error codes. A Python
service, on the other hand, receives untyped JSON over HTTP, so this module keeps
the accepted Draft 2020-12 schema available as an explicit boundary check.

Use it at the transport edge, before ``Core.apply``: schema violations become
``INVALID_SCHEMA`` with a JSON Pointer, while business rules stay in the Core and
keep returning the same codes as the TypeScript implementation.
"""

from __future__ import annotations

import json
import os
from functools import lru_cache
from pathlib import Path
from typing import Any, Optional

from .errors import INVALID_SCHEMA, failure, ok

PACKAGE_DIR = Path(__file__).resolve().parent
DEFAULT_SCHEMA_PATH = PACKAGE_DIR.parents[3] / "docs" / "contracts" / "anae-0.2.0.schema.json"


class SchemaUnavailable(RuntimeError):
    """Raised when the accepted schema file cannot be read."""


@lru_cache(maxsize=4)
def load_schema(schema_path: Optional[str] = None) -> dict:
    path = Path(schema_path or os.environ.get("ANAE_SCHEMA_PATH") or DEFAULT_SCHEMA_PATH)
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except OSError as error:  # pragma: no cover - environment problem
        raise SchemaUnavailable(f"Cannot read the SoundGraph schema at {path}.") from error


@lru_cache(maxsize=4)
def graph_validator(schema_path: Optional[str] = None):
    from jsonschema import Draft202012Validator

    return Draft202012Validator(load_schema(schema_path))


@lru_cache(maxsize=4)
def command_validator(schema_path: Optional[str] = None):
    from jsonschema import Draft202012Validator

    schema = load_schema(schema_path)
    return Draft202012Validator({**schema, "$ref": "#/$defs/EngineCommand"})


def _pointer(parts) -> str:
    return "/" + "/".join(str(part).replace("~", "~0").replace("/", "~1") for part in parts)


def _check(validator, value: Any) -> dict:
    error = next(validator.iter_errors(value), None)
    if error is None:
        return ok(None)
    return failure(INVALID_SCHEMA, error.message, _pointer(error.absolute_path))


def check_graph_document(value: Any, schema_path: Optional[str] = None) -> dict:
    """Validate a serialized SoundGraph document against the accepted schema."""

    return _check(graph_validator(schema_path), value)


def check_command_document(value: Any, schema_path: Optional[str] = None) -> dict:
    """Validate a serialized ``graph.apply`` command against the accepted schema."""

    return _check(command_validator(schema_path), value)
