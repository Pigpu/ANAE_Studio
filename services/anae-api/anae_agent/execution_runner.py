"""Trusted execution runner for Agent script execution (M3-03).

This file is copied into the execution staging directory and launched by
``anae_agent.sandbox`` in a separate, low-privilege process. It is **trusted
host code**: the model never writes or edits it, and it never evaluates model
text. It only interprets a versioned task document produced and validated by the
host, using the public Python SDK/Core graph APIs.

Protocol (``anae-execution/1``): read ``task.json``, apply the allowed
operations to the base document, write ``result.json`` with the candidate
document/graph, its revision, readable Python and structured diagnostics. The
host re-validates everything it receives; a result is only a candidate.
"""

from __future__ import annotations

import json
import sys
import time
import traceback
from pathlib import Path

SCHEMA = "anae-execution/1"
MAX_TASK_BYTES = 8 * 1024 * 1024


def _write_result(path: Path, payload: dict, max_bytes: int) -> None:
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(encoded) > max_bytes:
        payload = {
            "schema": SCHEMA,
            "taskId": payload.get("taskId"),
            "status": "failed",
            "diagnostics": [{
                "severity": "error",
                "code": "EXECUTION_RESULT_TOO_LARGE",
                "message": f"result is larger than {max_bytes} bytes",
                "repairable": False,
            }],
            "resources": payload.get("resources") or {},
        }
        encoded = json.dumps(payload, ensure_ascii=False,
                             separators=(",", ":")).encode("utf-8")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(encoded)


def _diagnostic(code: str, message: str, *, path: str | None = None,
                operation_index: int | None = None, repairable: bool = True) -> dict:
    return {
        "severity": "error",
        "code": code,
        "message": message,
        **({"path": path} if path else {}),
        **({"operationIndex": operation_index} if operation_index is not None else {}),
        "repairable": repairable,
    }


def _operation_index(path: str | None) -> int | None:
    if not path:
        return None
    marker = "operations["
    start = path.find(marker)
    if start < 0:
        return None
    rest = path[start + len(marker):]
    digits = ""
    for char in rest:
        if char.isdigit():
            digits += char
        else:
            break
    return int(digits) if digits else None


def _failure(code: str, message: str, *, path: str | None = None,
             operation_index: int | None = None, repairable: bool = True) -> dict:
    return {
        "schema": SCHEMA,
        "status": "failed",
        "diagnostics": [_diagnostic(code, message, path=path,
                                    operation_index=operation_index,
                                    repairable=repairable)],
    }


def main(argv: list[str]) -> int:
    started = time.monotonic()
    if len(argv) < 3:
        print("execution runner needs task and result paths", file=sys.stderr)
        return 2
    task_path = Path(argv[1])
    result_path = Path(argv[2])
    core_path = None
    catalog_path = None
    max_result_bytes = 2 * 1024 * 1024
    index = 3
    while index < len(argv):
        if argv[index] == "--core" and index + 1 < len(argv):
            core_path = argv[index + 1]
            index += 2
        elif argv[index] == "--catalog" and index + 1 < len(argv):
            catalog_path = argv[index + 1]
            index += 2
        elif argv[index] == "--max-result-bytes" and index + 1 < len(argv):
            try:
                max_result_bytes = int(argv[index + 1])
            except ValueError:
                pass
            index += 2
        else:
            index += 1
    try:
        if not task_path.is_file() or task_path.stat().st_size > MAX_TASK_BYTES:
            _write_result(result_path,
                          _failure("EXECUTION_TASK_INVALID",
                                   "task document is missing or too large",
                                   repairable=False),
                          max_result_bytes)
            return 0
        task = json.loads(task_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
        _write_result(result_path,
                      _failure("EXECUTION_TASK_INVALID",
                               f"task document could not be read: {error}",
                               repairable=False),
                      max_result_bytes)
        return 0
    task_id = task.get("taskId")
    schema = task.get("schema")
    if schema != SCHEMA:
        _write_result(result_path,
                      {"schema": SCHEMA, "taskId": task_id, "status": "failed",
                       "diagnostics": [_diagnostic(
                           "EXECUTION_TASK_INVALID",
                           f"unsupported execution schema {schema!r}",
                           repairable=False)]},
                      max_result_bytes)
        return 0
    if core_path:
        sys.path.insert(0, core_path)
    try:
        from anae import Catalog as FacadeCatalog
        from anae import Project as FacadeProject
        from anae_sdk import create_sdk
        from anae_sdk.module_catalog import DEFAULT_CATALOG, load_module_catalog

        catalog_file = Path(catalog_path) if catalog_path else DEFAULT_CATALOG
        catalog = load_module_catalog(catalog_file)
        sdk = create_sdk(catalog, allow_node_lock=True, allow_layer_lock=True)
        document = task.get("baseDocument")
        operations = task.get("operations")
        if not isinstance(document, dict) or not isinstance(operations, list):
            raise ValueError("task has no baseDocument/operations")
        created = sdk.create_session(document)
        if not created.get("ok"):
            error = created.get("error") or {}
            _write_result(result_path, {
                "schema": SCHEMA, "taskId": task_id, "status": "failed",
                "diagnostics": [_diagnostic(
                    str(error.get("code") or "EXECUTION_BUILD_FAILED"),
                    str(error.get("message") or "session could not be created"))],
            }, max_result_bytes)
            return 0
        session = created["value"]
        try:
            applied = session.apply_operations(list(operations))
            if not applied.get("ok"):
                error = applied.get("error") or {}
                raw = error.get("diagnostics")
                diagnostics = []
                if isinstance(raw, list):
                    for item in raw:
                        if not isinstance(item, dict):
                            continue
                        diagnostics.append(_diagnostic(
                            str(item.get("code") or "DRAFT_INVALID"),
                            str(item.get("message") or "SDK validation failed"),
                            path=item.get("path"),
                            operation_index=_operation_index(item.get("path")),
                        ))
                if not diagnostics:
                    diagnostics = [_diagnostic(
                        str(error.get("code") or "DRAFT_INVALID"),
                        str(error.get("message") or "SDK validation failed"))]
                _write_result(result_path, {
                    "schema": SCHEMA, "taskId": task_id, "status": "failed",
                    "diagnostics": diagnostics,
                }, max_result_bytes)
                return 0
            graph = session.read_graph()
            draft_document = session.read_document()
            revision = session.revision()
            code = None
            try:
                code = FacadeProject.from_session(
                    session, catalog=FacadeCatalog(catalog)).to_code()
            except Exception as error:  # noqa: BLE001 - host projection failure
                _write_result(result_path, {
                    "schema": SCHEMA, "taskId": task_id, "status": "failed",
                    "diagnostics": [_diagnostic(
                        "EXECUTION_CODE_FAILED",
                        f"readable Python could not be generated: "
                        f"{type(error).__name__}: {error}", repairable=False)],
                }, max_result_bytes)
                return 0
            elapsed_ms = int((time.monotonic() - started) * 1000)
            _write_result(result_path, {
                "schema": SCHEMA,
                "taskId": task_id,
                "status": "ok",
                "revision": revision,
                "graph": graph,
                "document": draft_document,
                "code": code,
                "diagnostics": [],
                "resources": {"wallMs": elapsed_ms},
            }, max_result_bytes)
            return 0
        finally:
            try:
                sdk.close_session(session.session_id)
            except Exception:  # pragma: no cover - close must never mask the result
                pass
    except MemoryError:
        _write_result(result_path, {
            "schema": SCHEMA, "taskId": task_id, "status": "failed",
            "diagnostics": [_diagnostic("LIMIT_MEMORY_EXCEEDED",
                                        "execution ran out of memory",
                                        repairable=False)],
        }, max_result_bytes)
        return 0
    except BaseException as error:  # noqa: BLE001 - report, never hang the host
        detail = traceback.format_exc(limit=3)
        _write_result(result_path, {
            "schema": SCHEMA, "taskId": task_id, "status": "failed",
            "diagnostics": [_diagnostic(
                "EXECUTION_INTERNAL",
                f"{type(error).__name__}: {error}", repairable=False,
            )],
            "stderr": detail[-4000:],
        }, max_result_bytes)
        return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
