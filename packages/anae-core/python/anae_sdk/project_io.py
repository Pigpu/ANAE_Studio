"""Project file I/O and default-document construction for the Python SDK.

The accepted v4 project reader/writer stays in ``anae_core.project_v4``; the SDK
only does three things on top of it:

* build the canonical empty document for ``Sdk.create_project`` (the same shape
  the Studio and the accepted fixtures use);
* read v4 text through the strict wrapper reader, never by feeding raw JSON to
  ``create_subgraph_workspace_from_project`` (that would skip wrapper
  validation);
* write text atomically (temp file + ``os.replace``) so a failed save leaves the
  previous file untouched.
"""

from __future__ import annotations

import hashlib
import os
import tempfile
from pathlib import Path
from typing import Any, Dict, Optional, Sequence

from anae_core import project_v4

from .errors import internal_error, invalid_schema, sdk_failure


def default_document(graph_id: str, seed: int = 42,
                     layers: Optional[Sequence[dict]] = None) -> dict:
    """The canonical empty authored document (one unlocked layer, null output)."""

    layer_list = (
        [dict(layer) for layer in layers]
        if layers is not None
        else [{"id": "main", "name": "Main", "locked": False}]
    )
    return {
        "graph": {
            "schemaVersion": "0.2.0",
            "graphId": graph_id,
            "revision": 0,
            "seed": seed,
            "layers": layer_list,
            "nodes": [],
            "connections": [],
            "timeline": [],
            "output": None,
        },
        "subgraphDefinitions": [],
        "assets": [],
        "layout": {},
        "nodeNames": {},
        "sampleBindings": {},
    }


def read_project_text(path: os.PathLike | str) -> dict:
    """Read a project file as UTF-8 text."""

    try:
        file_path = Path(path)
        text = file_path.read_text(encoding="utf-8")
        return {"ok": True, "value": {"path": str(file_path), "text": text,
                                      "bytes": len(text.encode("utf-8"))}}
    except FileNotFoundError as error:
        return sdk_failure("NOT_FOUND", f"project file does not exist: {error.filename}")
    except OSError as error:
        return internal_error("read_project", error)


def document_from_project_text(text: Any, modules: Sequence[dict]) -> dict:
    """Strict v4 wrapper read → authored document (with diagnostics)."""

    if not isinstance(text, str) or text.strip() == "":
        return invalid_schema("open_project", "the project text is empty.")
    parsed = project_v4.parse_v4_project(text, modules)
    if not parsed["ok"]:
        return parsed
    project = parsed["value"]["project"]
    document = project_v4.v4_project_to_document(project)
    return {
        "ok": True,
        "value": {
            "document": document,
            "diagnostics": parsed["value"].get("diagnostics", []),
        },
    }


def serialize_document(document: dict, modules: Optional[Sequence[dict]] = None) -> dict:
    """Serialize an authored document to v4 text through the accepted writer."""

    return project_v4.serialize_v4_project(document, modules)


def write_text_atomic(path: os.PathLike | str, text: Any) -> dict:
    """Atomically write UTF-8 text; returns ``{path, bytes, sha256}``."""

    if not isinstance(text, str):
        return invalid_schema("save_project", "the serialized project must be text.")
    target = Path(path)
    directory = target.parent
    try:
        directory.mkdir(parents=True, exist_ok=True)
        handle, temporary = tempfile.mkstemp(prefix=target.name + ".", suffix=".tmp",
                                             dir=str(directory))
        try:
            with os.fdopen(handle, "w", encoding="utf-8", newline="\n") as stream:
                stream.write(text)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary, target)
        except BaseException:
            try:
                os.unlink(temporary)
            except OSError:
                pass
            raise
    except OSError as error:
        return internal_error("save_project", error)
    data = text.encode("utf-8")
    return {
        "ok": True,
        "value": {
            "path": str(target),
            "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
        },
    }
