"""ANAE HTTP service (M2.5-08).

Thin FastAPI adapter over the formal Python SDK: one process-wide ``Sdk`` owns
the native library and registered module catalog; every open project is exactly
one ``ProjectSession``. The service adds HTTP status/error mapping, JSON
projections (never raw PCM objects) and audio responses on top of the SDK; all
editing, revision, event and rendering rules stay in the SDK/Core.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, Mapping, Optional

from fastapi import Body, FastAPI, Query
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.trustedhost import TrustedHostMiddleware

ROOT = Path(__file__).resolve().parents[2]
CORE_PYTHON = ROOT / "packages" / "anae-core" / "python"
SERVICE_DIR = Path(__file__).resolve().parent
SDK = None  # set lazily by create_app


STATUS = {
    "NOT_FOUND": 404,
    "REVISION_CONFLICT": 409,
    "LOCKED_SCOPE": 423,
    "UNSUPPORTED_CAPABILITY": 422,
    "INVALID_SCHEMA": 422,
    "INVALID_GRAPH": 422,
    "UNKNOWN_MODULE": 422,
    "CANCELLED": 408,
    "INTERNAL": 500,
}


def _failure_status(error: Mapping[str, Any]) -> int:
    return STATUS.get(str(error.get("code")), 422)


def value_response(value: Any, headers: Optional[Mapping[str, str]] = None) -> JSONResponse:
    return JSONResponse({"ok": True, "value": value},
                        headers={"Cache-Control": "no-store", **(headers or {})})


def result_response(result: Mapping[str, Any], headers: Optional[Mapping[str, str]] = None) -> JSONResponse:
    if result.get("ok"):
        return value_response(result.get("value"), headers)
    error = result.get("error") or {"code": "INTERNAL", "message": "unknown service failure"}
    return JSONResponse({"ok": False, "error": error},
                        status_code=_failure_status(error),
                        headers={"Cache-Control": "no-store", **(headers or {})})


def audio_response(wav: bytes, revision: Mapping[str, Any],
                   filename: Optional[str] = None,
                   frames: Optional[int] = None) -> Response:
    headers = {
        "Cache-Control": "no-store",
        **revision_headers(revision),
    }
    headers["X-ANAE-Wav-Sha256"] = hashlib.sha256(wav).hexdigest()
    headers["X-ANAE-Frames"] = str(int(frames) if frames is not None
                                   else max(0, (len(wav) - 44) // 2))
    if filename:
        headers["Content-Disposition"] = f'attachment; filename="{filename}"'
    return Response(wav, media_type="audio/wav", headers=headers)


def revision_headers(revision: Optional[Mapping[str, Any]]) -> dict:
    if not isinstance(revision, Mapping):
        return {}
    return {
        "X-ANAE-Graph-Revision": str(revision.get("graphRevision")),
        "X-ANAE-Definition-Revision": str(revision.get("definitionRevision")),
        "X-ANAE-Graph-Id": str(revision.get("graphId")),
    }


def project_summary(session: Any) -> dict:
    return {
        "sessionId": session.session_id,
        "revision": session.revision(),
        "graphId": session.revision().get("graphId"),
        "path": session.path,
    }


def graph_payload(session: Any) -> dict:
    return {
        "revision": session.revision(),
        "graph": session.read_graph(),
        "modules": session.modules(),
    }


def render_payload(rendered: Mapping[str, Any]) -> dict:
    """JSON projection of a render value (no PCM array / bytes / plan dict)."""

    value = rendered["value"]
    return {
        "revision": value.get("revision"),
        "revisionAfter": value.get("revisionAfter"),
        "sampleRate": value.get("sampleRate"),
        "channels": value.get("channels"),
        "frames": value.get("frames"),
        "durationSeconds": value.get("durationSeconds"),
        "wavBytes": value.get("wavBytes"),
        "wavSha256": value.get("wavSha256"),
        "stats": value.get("stats"),
        "renderAllocations": value.get("renderAllocations"),
        "blocks": value.get("blocks"),
        "elapsedMicroseconds": value.get("elapsedMicroseconds"),
    }


def analysis_payload(analyzed: Mapping[str, Any]) -> dict:
    value = analyzed["value"]
    return {
        "revision": value.get("revision"),
        "frames": value.get("frames"),
        "channels": value.get("channels"),
        "sampleRate": value.get("sampleRate"),
        "durationSeconds": value.get("durationSeconds"),
        "peak": value.get("peak"),
        "peakDbfs": value.get("peakDbfs"),
        "rms": value.get("rms"),
        "rmsDbfs": value.get("rmsDbfs"),
        "frequencyEstimateHz": value.get("frequencyEstimateHz"),
        "zeroCrossings": value.get("zeroCrossings"),
        "wavSha256": value.get("wavSha256"),
        "wavBytes": value.get("wavBytes"),
        "renderAllocations": value.get("renderAllocations"),
    }


def create_app(*, module_catalog_path: Optional[str] = None,
               library_path: Optional[str] = None,
               sessions_root: Optional[str] = None) -> FastAPI:
    import sys

    if str(CORE_PYTHON) not in sys.path:
        sys.path.insert(0, str(CORE_PYTHON))
    if str(SERVICE_DIR) not in sys.path:
        sys.path.insert(0, str(SERVICE_DIR))
    from anae_agent.routes import create_agent_router
    from anae_agent.service import AgentService
    from anae_agent import history as project_history
    from anae_agent import programming as sdk_programming
    from anae_agent.history import HistoryError
    from anae_sdk import create_sdk
    from anae_sdk.module_catalog import DEFAULT_CATALOG, load_module_catalog

    catalog_path = module_catalog_path or os.environ.get("ANAE_MODULE_CATALOG")
    catalog = load_module_catalog(catalog_path)
    catalog_file = Path(catalog_path) if catalog_path else DEFAULT_CATALOG
    # Studio locks are a product capability: node/layer locks must reach Core
    # instead of failing as UNSUPPORTED_CAPABILITY.
    sdk = create_sdk(catalog, library_path=library_path or os.environ.get("ANAE_NATIVE_LIBRARY"),
                     allow_node_lock=True, allow_layer_lock=True)
    root = Path(sessions_root or os.environ.get("ANAE_SESSIONS_DIR", "")).expanduser() if (
        sessions_root or os.environ.get("ANAE_SESSIONS_DIR")) else None
    sessions: dict = {}
    # M3-02c: confirmed-only drafts produced by the SDK programming skill.
    project_drafts: Dict[str, Dict[str, Any]] = {}
    drafts_lock = threading.RLock()
    draft_tasks: Dict[str, Dict[str, Any]] = {}
    draft_tasks_lock = threading.RLock()
    # M2.5-08a: one authoritative open/save session per canonical project path.
    path_owners: Dict[str, str] = {}
    path_locks: Dict[str, threading.RLock] = {}
    app = FastAPI(title="ANAE HTTP API", docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"])
    # Loopback Studio dev servers (Vite) may use the documented `?api=` base
    # without a proxy; browsers preflight because of the JSON content type.
    app.add_middleware(
        CORSMiddleware,
        allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type"],
        expose_headers=["X-ANAE-Graph-Revision", "X-ANAE-Definition-Revision",
                        "X-ANAE-Graph-Id", "X-ANAE-Wav-Sha256", "X-ANAE-Frames",
                        "X-ANAE-Run-Id"],
    )
    app.state.sdk = sdk
    app.state.catalog = catalog
    app.state.sessions = sessions
    # M3-01: one model-provider service per process; settings live outside the
    # project documents and the API key never reaches the browser.
    agent_settings = os.environ.get("ANAE_AGENT_SETTINGS_FILE")
    agent = AgentService(settings_file=Path(agent_settings).expanduser()
                         if agent_settings else None)
    app.state.agent = agent
    app.include_router(create_agent_router(agent))

    # Optional sanitised request log for the agent family. Only method, path,
    # status code and duration are written; bodies, headers and keys never are.
    audit_path = os.environ.get("ANAE_AGENT_AUDIT_LOG", "").strip()
    if audit_path:
        audit_lock = threading.Lock()

        def write_audit(line: dict) -> None:
            try:
                with audit_lock, open(audit_path, "a", encoding="utf-8") as stream:
                    stream.write(json.dumps(line, ensure_ascii=False) + "\n")
            except OSError:
                pass

        @app.middleware("http")
        async def agent_audit(request, call_next):
            if not request.url.path.startswith("/api/anae/v1/agent"):
                return await call_next(request)
            started = time.monotonic()
            try:
                response = await call_next(request)
            except Exception:
                write_audit({"at": time.strftime("%Y-%m-%dT%H:%M:%S"), "method": request.method,
                             "path": request.url.path, "status": 500,
                             "ms": int((time.monotonic() - started) * 1000)})
                raise
            write_audit({"at": time.strftime("%Y-%m-%dT%H:%M:%S"), "method": request.method,
                         "path": request.url.path, "status": response.status_code,
                         "ms": int((time.monotonic() - started) * 1000)})
            return response

    @app.exception_handler(RequestValidationError)
    async def validation_error(_request, _error):
        return result_response({"ok": False, "error": {
            "code": "INVALID_SCHEMA",
            "message": "Malformed request; expected the documented JSON envelope."
            + f" [{_error.errors()}]",
        }})

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_request, error: StarletteHTTPException):
        code = "NOT_FOUND" if error.status_code == 404 else "INVALID_SCHEMA"
        status = 404 if error.status_code == 404 else 422
        return JSONResponse({"ok": False, "error": {
            "code": code,
            "message": str(error.detail) if error.detail else "Request failed.",
        }}, status_code=status, headers={"Cache-Control": "no-store"})

    @app.exception_handler(Exception)
    async def unhandled_error(_request, error: Exception):
        return result_response({"ok": False, "error": {
            "code": "INTERNAL",
            "message": f"{type(error).__name__}: {error}",
        }})

    lock = threading.RLock()

    def canonical_path(path: str) -> str:
        """The process-wide identity of one project file (aliases collapse)."""

        try:
            return os.path.normcase(os.path.realpath(os.fspath(path)))
        except (OSError, ValueError):
            return os.path.normcase(os.path.abspath(os.fspath(path)))

    def path_lock_for(key: str) -> "threading.RLock":
        with lock:
            return path_locks.setdefault(key, threading.RLock())

    def path_owner(key: str) -> Optional[str]:
        with lock:
            return path_owners.get(key)

    def set_path_owner(key: str, session_id: str) -> None:
        with lock:
            path_owners[key] = session_id

    def release_path_owner(key: Optional[str], session_id: str) -> None:
        if not key:
            return
        with lock:
            if path_owners.get(key) == session_id:
                del path_owners[key]

    def locked_scope(message: str) -> JSONResponse:
        return JSONResponse({"ok": False, "error": {
            "code": "LOCKED_SCOPE", "message": message,
        }}, status_code=423, headers={"Cache-Control": "no-store"})

    def session_for(session_id: str):
        with lock:
            entry = sessions.get(session_id)
        return entry

    def remember(session: Any, path: Optional[str] = None,
                 path_key: Optional[str] = None) -> dict:
        with lock:
            sessions[session.session_id] = {"session": session,
                                            "lock": threading.RLock(),
                                            "mutations": {},
                                            "pathKey": path_key}
        summary = project_summary(session)
        summary["path"] = path
        return summary

    def session_lock(entry: dict) -> "threading.RLock":
        return entry.get("lock") or lock

    def mutation_id(body: Mapping[str, Any], key: str,
                    operations: list) -> tuple[Optional[str], str]:
        identifier = body.get(key)
        if not isinstance(identifier, str) or not identifier:
            return None, ""
        digest = hashlib.sha256(json.dumps(
            {"operations": operations,
             "expectedRevision": body.get("expectedRevision"),
             "expectedGraphRevision": body.get("expectedGraphRevision"),
             "expectedDefinitionRevision": body.get("expectedDefinitionRevision")},
            sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()
        return identifier, digest

    def replay_cached(entry: dict, identifier: Optional[str], digest: str) -> Optional[JSONResponse]:
        """Return the stored result for an identical retry, or a conflict."""

        if identifier is None:
            return None
        cached = entry["mutations"].get(identifier)
        if cached is None:
            return None
        if cached["digest"] != digest:
            return result_response({"ok": False, "error": {
                "code": "INVALID_GRAPH",
                "message": f"command/edit id {identifier} was already used with a different payload.",
            }})
        session = entry["session"]
        return value_response({**cached["value"], "replayed": True},
                              revision_headers(cached["value"].get("revision")))

    def remember_mutation(entry: dict, identifier: Optional[str],
                          digest: str, value: Mapping[str, Any]) -> None:
        if identifier is not None:
            entry["mutations"][identifier] = {"digest": digest, "value": dict(value)}

    @app.get("/api/anae/v1/healthz")
    def healthz() -> JSONResponse:
        described = sdk.native_library()
        native: dict = {"loaded": bool(described.get("ok"))}
        if described.get("ok"):
            native.update(described["value"])
            actual = described["value"].get("sha256")
            build_path = ROOT / "work" / "m2-5-native-engine" / "build" / "build.json"
            build_sha = None
            if build_path.exists():
                try:
                    build = json.loads(build_path.read_text(encoding="utf-8-sig"))
                    entry = next((item for item in build.get("artifacts", [])
                                  if item.get("name") == "anae-native.dll"), {})
                    build_sha = entry.get("sha256")
                except (OSError, json.JSONDecodeError):
                    build_sha = None
            native["buildJsonSha256"] = build_sha
            native["matchesBuildFingerprint"] = actual == build_sha
        else:
            native["error"] = described.get("error")
        catalog_sha = None
        try:
            import hashlib
            catalog_sha = hashlib.sha256(catalog_file.read_bytes()).hexdigest()
        except OSError:
            pass
        return value_response({
            "service": "anae-api/1",
            "native": native,
            "moduleCatalog": {"count": len(catalog), "sha256": catalog_sha},
            "sessions": [project_summary(entry["session"])
                         for entry in list(sessions.values())],
        })

    @app.get("/api/anae/v1/modules")
    def list_modules() -> JSONResponse:
        return value_response({"modules": sdk.list_modules()["value"]})

    @app.post("/api/anae/v1/projects")
    def create_project(body: dict = Body(default={})) -> JSONResponse:
        graph_id = body.get("graphId", "http-project")
        seed = body.get("seed", 42)
        if not isinstance(graph_id, str) or not re.match(
                r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$", graph_id):
            return _bad_request("graphId must match the SoundGraph Id pattern.")
        if isinstance(seed, bool) or not isinstance(seed, int):
            return _bad_request("seed must be an integer.")
        try:
            created = sdk.create_project(graph_id, seed=seed)
        except Exception as error:  # noqa: BLE001 - contract envelope, not a 500 body
            return result_response({"ok": False, "error": {
                "code": "INTERNAL", "message": f"{type(error).__name__}: {error}"}})
        if not created.get("ok"):
            return result_response(created)
        session = created["value"]
        return value_response(remember(session), revision_headers(session.revision()))

    def resolve_path(path: str) -> tuple[Optional[str], Optional[JSONResponse]]:
        """Resolve a caller path against the configured sessions root."""

        if root is None:
            return path, None
        target = (root / path).resolve() if not Path(path).is_absolute() else Path(path).resolve()
        if root.resolve() not in target.parents and target != root.resolve():
            return None, _bad_request("path escapes the configured sessions directory.")
        return str(target), None

    @app.post("/api/anae/v1/projects/open")
    def open_project(body: dict = Body(default={})) -> JSONResponse:
        path = body.get("path")
        if not isinstance(path, str) or not path:
            return result_response({"ok": False, "error": {
                "code": "INVALID_SCHEMA", "message": "open needs a project path."}})
        resolved, path_error = resolve_path(path)
        if path_error is not None:
            return path_error
        key = canonical_path(resolved)
        with path_lock_for(key):
            owner_id = path_owner(key)
            if owner_id is not None:
                owner = session_for(owner_id)
                if owner is not None:
                    session = owner["session"]
                    report = project_summary(session)
                    report["path"] = session.path
                    report["reused"] = True
                    report["diagnostics"] = unwrap_ok(session.diagnostics())
                    return value_response(report,
                                          revision_headers(session.revision()))
                release_path_owner(key, owner_id)
            opened = sdk.open_project(resolved)
            if not opened.get("ok"):
                return result_response(opened)
            session = opened["value"]
            report = remember(session, resolved, key)
            report["reused"] = False
            report["diagnostics"] = unwrap_ok(session.diagnostics())
            set_path_owner(key, session.session_id)
            return value_response(report, revision_headers(session.revision()))

    @app.get("/api/anae/v1/projects")
    def list_projects() -> JSONResponse:
        return value_response({"sessions": [
            {**project_summary(entry["session"]), "closed": entry["session"].closed}
            for entry in list(sessions.values())]})

    @app.get("/api/anae/v1/projects/{session_id}")
    def project_info(session_id: str) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        session = entry["session"]
        return value_response({
            **project_summary(session),
            "snapshot": session.snapshot(),
            "diagnostics": unwrap_ok(session.diagnostics()),
            "samples": unwrap_ok(session.samples()),
        }, revision_headers(session.revision()))

    @app.get("/api/anae/v1/projects/{session_id}/graph")
    def project_graph(session_id: str) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        session = entry["session"]
        return value_response(graph_payload(session), revision_headers(session.revision()))

    # -- Python code editor (M2.5-14 candidate) -----------------------------
    # The graph stays authoritative; these routes are the editor backend for
    # generated/user Python over the same ProjectSession.
    from anae import Catalog as FacadeCatalog
    from anae import Project as FacadeProject
    from anae import editor as facade_editor
    from anae.errors import AneError as FacadeError

    def facade_for(session: Any) -> Any:
        return FacadeProject.from_session(session, catalog=FacadeCatalog(catalog))

    def editor_failure(error: BaseException) -> JSONResponse:
        code = getattr(error, "code", "INTERNAL")
        message = getattr(error, "message", str(error)) or str(error)
        path = getattr(error, "path", None)
        return result_response({"ok": False, "error": {
            "code": code, "message": message, **({"path": path} if path else {})}})

    @app.get("/api/anae/v1/projects/{session_id}/code")
    def project_code(session_id: str) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        session = entry["session"]
        try:
            payload = facade_editor.code_payload(facade_for(session))
        except FacadeError as error:
            return editor_failure(error)
        return value_response(payload, revision_headers(session.revision()))

    @app.post("/api/anae/v1/projects/{session_id}/code/validate")
    def validate_project_code(session_id: str, body: dict = Body(default={})) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        source = body.get("source")
        if not isinstance(source, str):
            return _bad_request("code validate needs a `source` string.")
        try:
            payload = facade_editor.diagnose(facade_for(entry["session"]), source)
        except FacadeError as error:
            return editor_failure(error)
        return value_response(payload)

    @app.post("/api/anae/v1/projects/{session_id}/code/complete")
    def complete_project_code(session_id: str, body: dict = Body(default={})) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        source = body.get("source")
        offset = body.get("offset")
        if not isinstance(source, str) or isinstance(offset, bool) or not isinstance(offset, int):
            return _bad_request("code completion needs `source` and an integer `offset`.")
        try:
            payload = facade_editor.complete(facade_for(entry["session"]), source, offset)
        except FacadeError as error:
            return editor_failure(error)
        return value_response(payload)

    @app.post("/api/anae/v1/projects/{session_id}/code/preview")
    def preview_project_code(session_id: str, body: dict = Body(default={})) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        source = body.get("source")
        if not isinstance(source, str):
            return _bad_request("code preview needs a `source` string.")
        try:
            payload = facade_editor.preview(facade_for(entry["session"]), source)
        except FacadeError as error:
            return editor_failure(error)
        return value_response(payload, revision_headers(entry["session"].revision()))

    @app.post("/api/anae/v1/projects/{session_id}/code/apply")
    def apply_project_code(session_id: str, body: dict = Body(default={})) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        source = body.get("source")
        if not isinstance(source, str):
            return _bad_request("code apply needs a `source` string.")
        expected = body.get("expectedRevision")
        if expected is not None and (isinstance(expected, bool) or not isinstance(expected, int)):
            return _bad_request("expectedRevision must be an integer when present.")
        command_id = body.get("commandId")
        if command_id is not None and not isinstance(command_id, str):
            return _bad_request("commandId must be a string when present.")
        session = entry["session"]
        with session_lock(entry):
            try:
                payload = facade_editor.apply_code(
                    facade_for(session), source,
                    expected_revision=expected, command_id=command_id)
            except FacadeError as error:
                return editor_failure(error)
        return value_response(payload, revision_headers(session.revision()))

    @app.get("/api/anae/v1/projects/{session_id}/events")
    def project_events(session_id: str, after: int = Query(default=0)) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        result = entry["session"].events(after)
        return result_response(result, revision_headers(entry["session"].revision()))

    @app.post("/api/anae/v1/projects/{session_id}/commands")
    def apply_command(session_id: str, body: dict = Body(default={})) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        operations = body.get("operations")
        if not isinstance(operations, list) or not operations:
            return _bad_request("commands needs a non-empty operations array.")
        record_history = body.get("recordHistory", True)
        if not isinstance(record_history, bool):
            return _bad_request("recordHistory must be a boolean.")
        session = entry["session"]
        identifier, digest = mutation_id(body, "commandId", operations)
        with session_lock(entry):
            replay = replay_cached(entry, identifier, digest)
            if replay is not None:
                return replay
            applied = session.apply_operations(
                operations,
                command_id=body.get("commandId"),
                expected_revision=body.get("expectedRevision"),
                record_history=record_history,
            )
            if not applied.get("ok"):
                return result_response(applied)
            value = {
                "revision": session.revision(),
                "graph": applied["value"],
                "replayed": False,
                "history": session.history().get("value"),
            }
            remember_mutation(entry, identifier, digest, value)
        return value_response(value, revision_headers(session.revision()))

    @app.post("/api/anae/v1/projects/{session_id}/edits")
    def commit_edit(session_id: str, body: dict = Body(default={})) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        operations = body.get("operations")
        if not isinstance(operations, list) or not operations:
            return _bad_request("edits needs a non-empty operations array.")
        record_history = body.get("recordHistory", True)
        if not isinstance(record_history, bool):
            return _bad_request("recordHistory must be a boolean.")
        session = entry["session"]
        identifier, digest = mutation_id(body, "editId", operations)
        with session_lock(entry):
            replay = replay_cached(entry, identifier, digest)
            if replay is not None:
                return replay
            committed = session.commit_operations(
                operations,
                edit_id=body.get("editId"),
                expected_graph_revision=body.get("expectedGraphRevision"),
                expected_definition_revision=body.get("expectedDefinitionRevision"),
                record_history=record_history,
            )
            if not committed.get("ok"):
                return result_response(committed)
            value = committed["value"]
            result = {
                "revision": value["revision"],
                "graph": value["graph"],
                "definitions": value["definitions"],
                "receipt": value.get("receipt"),
                "replayed": value.get("replayed", False),
                "history": value.get("history"),
            }
            remember_mutation(entry, identifier, digest, result)
        return value_response(result, revision_headers(value["revision"]))

    @app.post("/api/anae/v1/projects/{session_id}/undo")
    def undo(session_id: str, body: dict = Body(default={})) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        session = entry["session"]
        with session_lock(entry):
            entry["mutations"].clear()
            undone = session.undo(
                expected_graph_revision=body.get("expectedGraphRevision"),
                expected_definition_revision=body.get("expectedDefinitionRevision"),
            )
            if not undone.get("ok"):
                return result_response(undone)
            value = undone["value"]
            return value_response({"revision": value["revision"], "graph": value["graph"],
                                   "receipt": value.get("receipt"),
                                   "history": value.get("history")},
                                  revision_headers(value["revision"]))

    @app.post("/api/anae/v1/projects/{session_id}/redo")
    def redo(session_id: str, body: dict = Body(default={})) -> JSONResponse:
        """Re-apply the last undone operation (M2.5-10f-02)."""

        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        session = entry["session"]
        with session_lock(entry):
            entry["mutations"].clear()
            redone = session.redo(
                expected_graph_revision=body.get("expectedGraphRevision"),
                expected_definition_revision=body.get("expectedDefinitionRevision"),
            )
            if not redone.get("ok"):
                return result_response(redone)
            value = redone["value"]
            return value_response({"revision": value["revision"], "graph": value["graph"],
                                   "receipt": value.get("receipt"),
                                   "history": value.get("history")},
                                  revision_headers(value["revision"]))

    @app.get("/api/anae/v1/projects/{session_id}/history")
    def history(session_id: str) -> JSONResponse:
        """How many undo and redo steps this session can take right now."""

        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        session = entry["session"]
        with session_lock(entry):
            result = session.history()
        return result_response(result, revision_headers(session.revision()))

    @app.post("/api/anae/v1/projects/{session_id}/save")
    def save_project(session_id: str, body: dict = Body(default={})) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        path = body.get("path")
        if not isinstance(path, str) or not path:
            return _bad_request("save needs a path.")
        resolved, path_error = resolve_path(path)
        if path_error is not None:
            return path_error
        key = canonical_path(resolved)
        session = entry["session"]
        previous_path = session.path
        with path_lock_for(key):
            owner_id = path_owner(key)
            if owner_id is not None and owner_id != session.session_id:
                return locked_scope(
                    f"project path is already owned by another open session ({owner_id}).")
            with session_lock(entry):
                saved = session.save(resolved)
            if not saved.get("ok"):
                return result_response(saved)
            old_key = entry.get("pathKey")
            raw_path = saved["value"].get("path")
            saved_key = canonical_path(raw_path) if isinstance(raw_path, str) else key
            with lock:
                if old_key and old_key != saved_key and path_owners.get(old_key) == session.session_id:
                    del path_owners[old_key]
                path_owners[saved_key] = session.session_id
                entry["pathKey"] = saved_key
        value = dict(saved["value"])
        # M3-02b: a save-as starts a new project identity; copy the creative
        # history beside the new file too. A failure never rolls back the save.
        if isinstance(previous_path, str) and previous_path and isinstance(raw_path, str) \
                and canonical_path(previous_path) != saved_key:
            graph_id = session.revision().get("graphId")
            try:
                copied = project_history.copy_history(previous_path, raw_path, graph_id)
                value["historyCopied"] = bool(copied.get("copied"))
                value["historyCopyReason"] = copied.get("reason")
            except (HistoryError, OSError) as error:
                value["historyCopied"] = False
                value["historyCopyReason"] = str(getattr(error, "message", error))
        return value_response(value, revision_headers(saved["value"]["revision"]))

    # -- M3-02b: project-side creative history ---------------------------

    def history_failure(error: HistoryError) -> JSONResponse:
        return result_response({"ok": False, "error": error.to_dict()})

    @app.get("/api/anae/v1/projects/{session_id}/project-history")
    def get_project_history(session_id: str) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        session = entry["session"]
        graph_id = session.revision().get("graphId")
        path = session.path
        if not isinstance(path, str) or not path:
            return value_response({
                "bundle": project_history.empty_bundle(str(ROOT / "untitled.soundgraph"),
                                                       graph_id),
                "status": {"state": "unsaved",
                           "message": "this project has not been saved yet",
                           "savedAt": None},
            })
        return value_response(project_history.snapshot_for_api(path, graph_id))

    @app.put("/api/anae/v1/projects/{session_id}/project-history")
    def save_project_history(session_id: str,
                             body: dict = Body(default={})) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        session = entry["session"]
        path = session.path
        if not isinstance(path, str) or not path:
            return history_failure(HistoryError(
                "HISTORY_UNSAVED", "Save the project before saving its history."))
        bundle = body.get("bundle")
        if not isinstance(bundle, dict):
            return _bad_request("history needs a bundle object.")
        expected_saved_at = body.get("expectedSavedAt")
        if expected_saved_at is not None and not isinstance(expected_saved_at, str):
            return _bad_request("expectedSavedAt must be a string or null.")
        graph_id = session.revision().get("graphId")
        try:
            with session_lock(entry):
                written = project_history.write_history(
                    path, graph_id, bundle, expected_saved_at=expected_saved_at)
        except HistoryError as error:
            return history_failure(error)
        return value_response(written)

    @app.delete("/api/anae/v1/projects/{session_id}/project-history")
    def clear_project_history(session_id: str) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        session = entry["session"]
        path = session.path
        if not isinstance(path, str) or not path:
            return value_response({"removed": False})
        try:
            cleared = project_history.clear_history(path)
        except HistoryError as error:
            return history_failure(error)
        return value_response(cleared)

    # -- M3-02c: SDK-programming drafts --------------------------------

    def programming_failure(error: "sdk_programming.ProgrammingError") -> JSONResponse:
        return result_response({"ok": False, "error": error.to_dict()})

    def trim_drafts() -> None:
        with drafts_lock:
            if len(project_drafts) <= 50:
                return
            for draft_id in list(project_drafts)[:len(project_drafts) - 50]:
                project_drafts.pop(draft_id, None)

    # -- progressive draft tasks (real stages, elapsed time, cancellation) --

    def draft_task_event(task: dict, event_type: str, payload: dict) -> None:
        with task["condition"]:
            sequence = len(task["events"]) + 1
            task["events"].append({
                "sequence": sequence,
                "type": event_type,
                "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "payload": payload,
            })
            if event_type in ("draft.completed", "draft.failed", "draft.cancelled"):
                task["status"] = event_type.split(".", 1)[1]
            task["condition"].notify_all()

    def draft_task_failure(task: dict, error: Any) -> None:
        payload = error.to_dict() if callable(getattr(error, "to_dict", None)) else {
            "code": "INTERNAL", "message": str(error)}
        draft_task_event(task, "draft.failed", {
            "error": payload,
            "diagnostics": payload.get("diagnostics") or [],
        })

    def run_draft_task(task: dict, entry: dict, body: dict) -> None:
        session = entry["session"]
        instruction = body["instruction"].strip()
        profile_id = body.get("profileId")
        task["startedAtEpoch"] = time.time()
        try:
            draft_task_event(task, "draft.started", {
                "stage": "started", "label": "准备工程上下文"})
            with session_lock(entry):
                revision = session.revision()
                graph = session.read_graph()
                document = session.read_document()
                catalog = sdk_programming.module_catalog(session)
            draft_task_event(task, "context.prepared", {
                "stage": "context", "label": "已读取真实模块目录与工程",
                "modules": len(catalog), "nodes": len(graph.get("nodes") or []),
                "graphRevision": revision.get("graphRevision")})
            if task["cancel"].is_set():
                raise sdk_programming.ProgrammingError("CANCELLED", "草稿生成已取消。")
            repair_diagnostics = body.get("repairDiagnostics")
            repair_operations = body.get("repairOperations")
            messages = sdk_programming.build_prompt(
                instruction, catalog, graph,
                diagnostics=repair_diagnostics if isinstance(repair_diagnostics, list) else None,
                previous_operations=repair_operations if isinstance(repair_operations, list) else None)
            draft_task_event(task, "model.requested", {
                "stage": "model", "label": "请求模型生成受限图操作"})
            generated = agent.generate_once(
                messages, profile_id=profile_id, max_tokens=2_400, temperature=0.2,
                cancel_event=task["cancel"], provider_ref=task["providerRef"])
            draft_task_event(task, "model.completed", {
                "stage": "model", "label": "模型已返回",
                "model": generated.get("model"), "provider": generated.get("provider"),
                "latencyMs": generated.get("latencyMs"), "usage": generated.get("usage")})
            if task["cancel"].is_set():
                raise sdk_programming.ProgrammingError("CANCELLED", "草稿生成已取消。")
            draft_task_event(task, "validation.started", {
                "stage": "validation", "label": "校验操作、参数与端口"})
            try:
                summary, operations = sdk_programming.parse_envelope(generated["content"])
                diagnostics = sdk_programming.validate_operations(
                    session, catalog, graph, operations)
                if diagnostics:
                    raise sdk_programming.ProgrammingError(
                        "DRAFT_VALIDATION_FAILED",
                        "草稿操作没有通过宿主校验，请按诊断修正。",
                        diagnostics=diagnostics)
            except sdk_programming.ProgrammingError as error:
                draft_task_event(task, "validation.failed", {
                    "error": error.to_dict(),
                    "diagnostics": error.diagnostics,
                    "operations": locals().get("operations") or [],
                    "summary": locals().get("summary") or "",
                })
                draft_task_event(task, "draft.failed", {
                    "error": error.to_dict(),
                    "diagnostics": error.diagnostics,
                    "operations": locals().get("operations") or [],
                    "summary": locals().get("summary") or "",
                })
                return
            draft_task_event(task, "draft.building", {
                "stage": "building", "label": "通过公开 Python SDK 构造草稿"})

            def code_for(draft_session: Any) -> str:
                return facade_for(draft_session).to_code()

            try:
                built = sdk_programming.apply_operations(
                    sdk, document, operations, code_builder=code_for)
            except sdk_programming.ProgrammingError as error:
                draft_task_event(task, "validation.failed", {
                    "error": error.to_dict(), "diagnostics": error.diagnostics,
                    "operations": list(operations), "summary": summary})
                draft_task_event(task, "draft.failed", {
                    "error": error.to_dict(), "diagnostics": error.diagnostics,
                    "operations": list(operations), "summary": summary})
                return
            diff = sdk_programming.graph_diff(graph, built["graph"])
            draft_id = "draft-" + uuid.uuid4().hex[:16]
            created_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            record = {
                "draftId": draft_id, "sessionId": entry["session"].session_id,
                "conversationId": task["conversationId"], "instruction": instruction,
                "summary": summary, "operations": list(operations),
                "operationCount": len(operations), "code": built.get("code"),
                "diff": diff, "baseGraphRevision": revision.get("graphRevision"),
                "draftGraphRevision": (built.get("revision") or {}).get("graphRevision"),
                "model": generated.get("model"), "provider": generated.get("provider"),
                "usage": generated.get("usage"), "latencyMs": generated.get("latencyMs"),
                "createdAt": created_at, "status": "created",
            }
            with drafts_lock:
                project_drafts[draft_id] = record
            trim_drafts()
            conversation = None
            try:
                conversation = agent.record_exchange(
                    task["conversationId"], instruction, summary,
                    draft={"draftId": draft_id, "summary": summary,
                           "operationCount": len(operations),
                           "baseGraphRevision": record["baseGraphRevision"],
                           "status": "created"},
                    model=generated.get("model"), provider=generated.get("provider"),
                    usage=generated.get("usage"))
            except Exception:  # noqa: BLE001 - history linkage must not lose the draft
                conversation = None
            draft_task_event(task, "draft.created", {
                "stage": "created", "label": "草稿已生成",
                "draft": record, "diff": diff, "conversation": conversation})
            draft_task_event(task, "draft.completed", {
                "stage": "completed", "draftId": draft_id,
                "conversationId": task["conversationId"]})
        except sdk_programming.ProgrammingError as error:
            if error.code == "CANCELLED":
                draft_task_event(task, "draft.cancelled", {"stage": "cancelled"})
            else:
                draft_task_failure(task, error)
        except Exception as error:  # noqa: BLE001 - public task envelope
            failure = getattr(error, "to_dict", None)
            if callable(failure):
                payload = failure()
                if payload.get("code") == "CANCELLED":
                    draft_task_event(task, "draft.cancelled", {"stage": "cancelled"})
                else:
                    draft_task_event(task, "draft.failed", {"error": payload,
                                                            "diagnostics": payload.get("diagnostics") or []})
            else:
                draft_task_event(task, "draft.failed", {"error": {
                    "code": "INTERNAL", "message": f"{type(error).__name__}: {error}"},
                    "diagnostics": []})

    @app.post("/api/anae/v1/projects/{session_id}/agent/route")
    def route_agent_message(session_id: str, body: dict = Body(default={})) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        text = body.get("text")
        if not isinstance(text, str) or text.strip() == "":
            return _bad_request("route needs a non-empty text.")
        if len(text) > 8_000:
            return _bad_request("text is too long.")
        conversation_id = body.get("conversationId")
        recent: list = []
        if isinstance(conversation_id, str) and conversation_id:
            try:
                recent = list(agent.conversation(conversation_id).get("messages") or [])
            except Exception:  # noqa: BLE001 - a stale conversation simply has no history
                recent = []
        session = entry["session"]
        try:
            with session_lock(entry):
                summary = sdk_programming.router_project_summary(session)
                messages = sdk_programming.build_router_prompt(text, recent, summary)
        except sdk_programming.ProgrammingError as error:
            return programming_failure(error)
        started = time.monotonic()
        try:
            generated = agent.generate_once(messages, max_tokens=220, temperature=0)
        except Exception as error:  # noqa: BLE001 - AgentError carries the public code
            failure = getattr(error, "to_dict", None)
            if callable(failure):
                return result_response({"ok": False, "error": failure()})
            return result_response({"ok": False, "error": {
                "code": "PROVIDER_ERROR", "message": str(error)}})
        try:
            decision = sdk_programming.parse_router(generated["content"])
        except sdk_programming.ProgrammingError as error:
            # A broken router reply must never trigger an unrequested draft.
            decision = {"action": "chat", "instruction": "",
                        "reason": f"router fallback: {error.message}"}
        context = ""
        if decision["action"] != "draft":
            try:
                context = sdk_programming.context_for_action(session, decision["action"])
            except Exception:  # noqa: BLE001 - context is best effort
                context = ""
        return value_response({
            "action": decision["action"],
            "instruction": decision["instruction"] or text.strip(),
            "reason": decision["reason"],
            "context": context,
            "model": generated.get("model"),
            "provider": generated.get("provider"),
            "usage": generated.get("usage"),
            "latencyMs": generated.get("latencyMs") if generated.get("latencyMs") is not None
            else int((time.monotonic() - started) * 1000),
        })

    @app.post("/api/anae/v1/projects/{session_id}/agent/draft/tasks")
    def start_draft_task(session_id: str, body: dict = Body(default={})) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        instruction = body.get("instruction")
        if not isinstance(instruction, str) or not instruction.strip():
            return _bad_request("agent draft needs a non-empty instruction.")
        if len(instruction) > sdk_programming.MAX_INSTRUCTION_CHARS:
            return _bad_request("instruction is too long.")
        expected = body.get("expectedGraphRevision")
        session = entry["session"]
        with session_lock(entry):
            revision = session.revision()
            if expected is not None and expected != revision.get("graphRevision"):
                return result_response({"ok": False, "error": {
                    "code": "REVISION_CONFLICT",
                    "message": "工程已更新，请基于最新修订重新生成草稿。"}})
        if agent.settings_status().get("configured") is not True:
            return result_response({"ok": False, "error": {
                "code": "PROVIDER_NOT_CONFIGURED",
                "message": "尚未配置模型。"}})
        conversation_id = body.get("conversationId")
        if not isinstance(conversation_id, str) or not conversation_id:
            conversation_id = agent.create_conversation(instruction.strip()[:60])["id"]
        else:
            try:
                agent.conversation(conversation_id)
            except Exception:  # noqa: BLE001 - stale conversation is recreated
                conversation_id = agent.create_conversation(instruction.strip()[:60])["id"]
        task_id = "draft-task-" + uuid.uuid4().hex[:16]
        task = {
            "id": task_id, "sessionId": session_id,
            "conversationId": conversation_id, "status": "running",
            "events": [], "condition": threading.Condition(threading.RLock()),
            "cancel": threading.Event(), "providerRef": {},
            "createdAt": time.time(),
        }
        with draft_tasks_lock:
            draft_tasks[task_id] = task
            while len(draft_tasks) > 30:
                draft_tasks.pop(next(iter(draft_tasks)))
        body_copy = {**body, "instruction": instruction,
                     "conversationId": conversation_id}
        threading.Thread(target=run_draft_task, args=(task, entry, body_copy),
                         daemon=True, name=f"draft-{task_id}").start()
        return value_response({"taskId": task_id,
                               "conversationId": conversation_id,
                               "sessionId": session_id})

    @app.get("/api/anae/v1/projects/{session_id}/agent/draft/tasks/{task_id}/events")
    def draft_task_events(session_id: str, task_id: str,
                          after: int = Query(default=0)) -> Any:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        with draft_tasks_lock:
            task = draft_tasks.get(task_id)
        if task is None or task["sessionId"] != session_id:
            return _not_found(f"draft task {task_id} is not open in this project.")

        def stream() -> Any:
            index = max(0, after)
            while True:
                with task["condition"]:
                    if index >= len(task["events"]):
                        task["condition"].wait(timeout=10)
                    pending = task["events"][index:]
                    terminal = task["status"] != "running"
                for event in pending:
                    index += 1
                    yield "data: " + json.dumps(event, ensure_ascii=False) + "\n\n"
                if terminal and index >= len(task["events"]):
                    break

        return StreamingResponse(stream(), media_type="text/event-stream",
                                 headers={"Cache-Control": "no-store",
                                          "Connection": "keep-alive"})

    @app.post("/api/anae/v1/projects/{session_id}/agent/draft/tasks/{task_id}/cancel")
    def cancel_draft_task(session_id: str, task_id: str) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        with draft_tasks_lock:
            task = draft_tasks.get(task_id)
        if task is None or task["sessionId"] != session_id:
            return _not_found(f"draft task {task_id} is not open in this project.")
        task["cancel"].set()
        cancel_provider = task["providerRef"].get("cancel")
        if callable(cancel_provider):
            try:
                cancel_provider()
            except Exception:  # noqa: BLE001 - best effort cancellation
                pass
        return value_response({"taskId": task_id, "cancelled": True})

    @app.post("/api/anae/v1/projects/{session_id}/agent/draft")
    def create_sound_draft(session_id: str,
                           body: dict = Body(default={})) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        session = entry["session"]
        instruction = body.get("instruction")
        if not isinstance(instruction, str) or instruction.strip() == "":
            return _bad_request("agent draft needs a non-empty instruction.")
        conversation_id = body.get("conversationId")
        if conversation_id is not None and not isinstance(conversation_id, str):
            return _bad_request("conversationId must be a string.")
        profile_id = body.get("profileId")
        if profile_id is not None and not isinstance(profile_id, str):
            return _bad_request("profileId must be a string.")
        expected = body.get("expectedGraphRevision")
        with session_lock(entry):
            revision = session.revision()
            if expected is not None and expected != revision.get("graphRevision"):
                return result_response({"ok": False, "error": {
                    "code": "REVISION_CONFLICT",
                    "message": "工程已更新，请基于最新修订重新生成草稿。"}})
            try:
                messages = sdk_programming.build_prompt(
                    instruction,
                    sdk_programming.module_catalog(session),
                    session.read_graph(),
                    diagnostics=body.get("repairDiagnostics")
                    if isinstance(body.get("repairDiagnostics"), list) else None,
                    previous_operations=body.get("repairOperations")
                    if isinstance(body.get("repairOperations"), list) else None,
                )
            except sdk_programming.ProgrammingError as error:
                return programming_failure(error)
        started_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        try:
            generated = agent.generate_once(
                messages, profile_id=profile_id, max_tokens=2_400, temperature=0.2)
        except Exception as error:  # noqa: BLE001 - AgentError carries the public code
            failure = getattr(error, "to_dict", None)
            if callable(failure):
                return result_response({"ok": False, "error": failure()})
            return result_response({"ok": False, "error": {
                "code": "PROVIDER_ERROR", "message": str(error)}})
        requested_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        try:
            summary, operations = sdk_programming.parse_envelope(generated["content"])
        except sdk_programming.ProgrammingError as error:
            return programming_failure(error)
        diagnostics = sdk_programming.validate_operations(
            session, sdk_programming.module_catalog(session),
            session.read_graph(), operations)
        if diagnostics:
            return programming_failure(sdk_programming.ProgrammingError(
                "DRAFT_VALIDATION_FAILED",
                "草稿操作没有通过宿主校验，请按诊断修正。",
                diagnostics=diagnostics))
        document = session.read_document()

        def code_for(draft_session: Any) -> str:
            return facade_for(draft_session).to_code()

        try:
            built = sdk_programming.apply_operations(sdk, document, operations,
                                                    code_builder=code_for)
        except sdk_programming.ProgrammingError as error:
            return programming_failure(error)
        diff = sdk_programming.graph_diff(session.read_graph(), built["graph"])
        draft_id = "draft-" + uuid.uuid4().hex[:16]
        created_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        record = {
            "draftId": draft_id,
            "sessionId": session_id,
            "conversationId": conversation_id,
            "instruction": instruction,
            "summary": summary,
            "operations": list(operations),
            "operationCount": len(operations),
            "code": built.get("code"),
            "diff": diff,
            "baseGraphRevision": revision.get("graphRevision"),
            "draftGraphRevision": (built.get("revision") or {}).get("graphRevision"),
            "model": generated.get("model"),
            "provider": generated.get("provider"),
            "usage": generated.get("usage"),
            "latencyMs": generated.get("latencyMs"),
            "createdAt": created_at,
            "status": "created",
        }
        with drafts_lock:
            project_drafts[draft_id] = record
        trim_drafts()
        conversation = None
        try:
            if isinstance(conversation_id, str) and conversation_id:
                conversation = agent.record_exchange(
                    conversation_id, instruction.strip(), summary,
                    draft={"draftId": draft_id, "summary": summary,
                           "operationCount": len(operations),
                           "baseGraphRevision": record["baseGraphRevision"],
                           "status": "created"},
                    model=generated.get("model"), provider=generated.get("provider"),
                    usage=generated.get("usage"))
            else:
                created = agent.create_conversation(instruction.strip()[:60])
                conversation = agent.record_exchange(
                    created["id"], instruction.strip(), summary,
                    draft={"draftId": draft_id, "summary": summary,
                           "operationCount": len(operations),
                           "baseGraphRevision": record["baseGraphRevision"],
                           "status": "created"},
                    model=generated.get("model"), provider=generated.get("provider"),
                    usage=generated.get("usage"))
                record["conversationId"] = conversation["id"]
        except Exception:  # noqa: BLE001 - history linkage must not lose the draft
            conversation = None
        events = [
            {"type": "agent.started", "at": started_at,
             "payload": {"sessionId": session_id, "conversationId": record["conversationId"]}},
            {"type": "model.requested", "at": started_at,
             "payload": {"model": generated.get("model"),
                         "provider": generated.get("provider")}},
            {"type": "model.completed", "at": requested_at,
             "payload": {"latencyMs": generated.get("latencyMs"),
                         "usage": generated.get("usage")}},
            {"type": "draft.created", "at": created_at,
             "payload": {"draftId": draft_id, "operationCount": len(operations),
                         "baseGraphRevision": record["baseGraphRevision"]}},
        ]
        return value_response({
            "draft": record,
            "conversation": conversation,
            "events": events,
            "model": generated.get("model"),
            "provider": generated.get("provider"),
            "usage": generated.get("usage"),
            "latencyMs": generated.get("latencyMs"),
            "eventsAt": {"requested": requested_at, "created": created_at},
        })

    @app.post("/api/anae/v1/projects/{session_id}/agent/drafts/{draft_id}/apply")
    def apply_sound_draft(session_id: str, draft_id: str,
                          body: dict = Body(default={})) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        session = entry["session"]
        with drafts_lock:
            record = project_drafts.get(draft_id)
        if record is None or record.get("sessionId") != session_id:
            return _not_found(f"draft {draft_id} is not open in this project.")
        if record.get("status") != "created":
            return result_response({"ok": False, "error": {
                "code": "DRAFT_NOT_PENDING",
                "message": "草稿已经应用或已丢弃。"}})
        expected = body.get("expectedGraphRevision")
        with session_lock(entry):
            current = session.revision()
            if current.get("graphRevision") != record.get("baseGraphRevision"):
                with drafts_lock:
                    record["status"] = "expired"
                return result_response({"ok": False, "error": {
                    "code": "REVISION_CONFLICT",
                    "message": "工程在草稿生成后已更新，本次草稿已过期，不能覆盖最新工程。"}})
            if expected is not None and expected != current.get("graphRevision"):
                return result_response({"ok": False, "error": {
                    "code": "REVISION_CONFLICT",
                    "message": "客户端修订已过期，请刷新后重试。"}})
            applied = session.apply_operations(
                record["operations"],
                command_id=f"agent-draft-{draft_id}",
                expected_revision=current.get("graphRevision"),
                record_history=True,
            )
            if not applied.get("ok"):
                error = applied.get("error") or {}
                return result_response({"ok": False, "error": {
                    "code": error.get("code", "INVALID_GRAPH"),
                    "message": error.get("message", "草稿没有通过工程校验。")}})
            value = applied.get("value") or {}
            revision = session.revision()
            graph = value.get("graph") if isinstance(value, Mapping) and "graph" in value \
                else value
            if not isinstance(graph, Mapping) or "nodes" not in graph:
                graph = session.read_graph()
        with drafts_lock:
            record["status"] = "applied"
            record["appliedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            record["appliedGraphRevision"] = revision.get("graphRevision")
        return value_response({
            "draftId": draft_id,
            "status": "applied",
            "revision": revision,
            "graph": graph,
            "receipt": value.get("receipt"),
            "history": value.get("history"),
        }, revision_headers(revision))

    @app.delete("/api/anae/v1/projects/{session_id}/agent/drafts/{draft_id}")
    def discard_sound_draft(session_id: str, draft_id: str) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        with drafts_lock:
            record = project_drafts.get(draft_id)
            if record is None or record.get("sessionId") != session_id:
                return _not_found(f"draft {draft_id} is not open in this project.")
            if record.get("status") == "created":
                record["status"] = "discarded"
        return value_response({"draftId": draft_id, "status": record["status"]})

    def _native_dialog(kind: str, suggested: str | None = None) -> tuple[str | None, dict | None]:
        """Ask the local desktop for a path. The service runs on the user's machine."""
        try:
            import tkinter as tk
            from tkinter import filedialog
        except Exception:  # pragma: no cover - depends on the host Python build
            return None, {"code": "UNSUPPORTED_CAPABILITY",
                          "message": "The local Python build has no tkinter; pass a path instead."}

        def run() -> str:
            root = tk.Tk()
            root.withdraw()
            try:
                root.attributes("-topmost", True)
            except Exception:
                pass
            try:
                filetypes = [
                    ("ANAE SoundGraph", "*.soundgraph *.soundgraph.json"),
                    ("ANAE project JSON", "*.json"),
                    ("All files", "*.*"),
                ]
                if kind == "open":
                    return filedialog.askopenfilename(title="打开 ANAE 工程", filetypes=filetypes)
                return filedialog.asksaveasfilename(
                    title="保存 ANAE 工程",
                    initialfile=suggested or "untitled.soundgraph",
                    defaultextension=".soundgraph",
                    filetypes=filetypes,
                )
            finally:
                root.destroy()

        from concurrent.futures import ThreadPoolExecutor
        from concurrent.futures import TimeoutError as FutureTimeout
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(run)
            try:
                selected = future.result(timeout=300)
            except FutureTimeout:  # pragma: no cover - user left the dialog open
                return None, {"code": "TIMEOUT", "message": "the file dialog timed out."}
            except Exception as error:  # pragma: no cover - host GUI failure
                return None, {"code": "INTERNAL", "message": f"the file dialog failed: {error}"}
        return (selected or None), None

    @app.post("/api/anae/v1/dialogs/open")
    def dialog_open() -> JSONResponse:
        path, error = _native_dialog("open")
        if error is not None:
            return result_response({"ok": False, "error": error})
        return value_response({"path": path, "cancelled": path is None})

    @app.post("/api/anae/v1/dialogs/save")
    def dialog_save(body: dict = Body(default={})) -> JSONResponse:
        suggested = body.get("suggestedName")
        if not isinstance(suggested, str) or suggested.strip() == "":
            suggested = "untitled.soundgraph"
        path, error = _native_dialog("save", suggested)
        if error is not None:
            return result_response({"ok": False, "error": error})
        return value_response({"path": path, "cancelled": path is None})

    @app.post("/api/anae/v1/projects/{session_id}/render")
    def render_project(session_id: str, body: dict = Body(default={})) -> Response:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        session = entry["session"]
        try:
            options = _render_options(body)
        except ValueError as error:
            return _bad_request(str(error))
        rendered = session.render(**options)
        if not rendered.get("ok"):
            return result_response(rendered)
        value = rendered["value"]
        return audio_response(value["wav"], value["revision"],
                              f'anae-{value["revision"]["graphRevision"]}.wav',
                              value["frames"])

    @app.post("/api/anae/v1/projects/{session_id}/render/metadata")
    def render_metadata(session_id: str, body: dict = Body(default={})) -> JSONResponse:
        """JSON projection of a render (for pages that need hashes/readings)."""

        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        try:
            options = _render_options(body)
        except ValueError as error:
            return _bad_request(str(error))
        rendered = entry["session"].render(**options)
        if not rendered.get("ok"):
            return result_response(rendered)
        return value_response(render_payload(rendered), revision_headers(rendered["value"]["revision"]))

    @app.post("/api/anae/v1/projects/{session_id}/preview")
    def preview_project(session_id: str, body: dict = Body(default={})) -> Response:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        duration = body.get("durationSeconds", 0.5)
        sample_rate = body.get("sampleRate", 48000)
        channels = body.get("channels", 1)
        if isinstance(duration, bool) or not isinstance(duration, (int, float)):
            return _bad_request("durationSeconds must be a number.")
        if isinstance(sample_rate, bool) or not isinstance(sample_rate, int) or sample_rate <= 0:
            return _bad_request("sampleRate must be a positive integer.")
        if isinstance(channels, bool) or not isinstance(channels, int) or channels not in (1, 2):
            return _bad_request("channels must be 1 or 2.")
        if not (0 < duration <= 60):
            return _bad_request("durationSeconds must be in (0, 60].")
        rendered = entry["session"].preview(
            duration_seconds=duration,
            sample_rate=sample_rate,
            channels=channels,
        )
        if not rendered.get("ok"):
            return result_response(rendered)
        value = rendered["value"]
        return audio_response(value["wav"], value["revision"], frames=value["frames"])

    @app.post("/api/anae/v1/projects/{session_id}/analyze")
    def analyze_project(session_id: str, body: dict = Body(default={})) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        try:
            options = _render_options(body)
        except ValueError as error:
            return _bad_request(str(error))
        rendered = entry["session"].render(**options)
        if not rendered.get("ok"):
            return result_response(rendered)
        analyzed = entry["session"].analyze(render_result=rendered)
        if not analyzed.get("ok"):
            return result_response(analyzed)
        return value_response(analysis_payload(analyzed),
                              revision_headers(analyzed["value"]["revision"]))

    @app.post("/api/anae/v1/projects/{session_id}/close")
    def close_project(session_id: str) -> JSONResponse:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        session = entry["session"]
        revision = session.revision()
        path_key = entry.get("pathKey")
        with path_lock_for(path_key or ""):
            with lock:
                sessions.pop(session_id, None)
            release_path_owner(path_key, session_id)
            session.close()
        return value_response({"sessionId": session_id, "closed": True},
                              revision_headers(revision))

    @app.get("/api/anae/v1/projects/{session_id}/download")
    def download_wav(session_id: str, durationSeconds: float = 1.0,
                     sampleRate: int = 48000, channels: int = 1) -> Response:
        entry = session_for(session_id)
        if entry is None:
            return _not_found(f"session {session_id} is not open.")
        if not (0 < durationSeconds <= 600) or sampleRate <= 0 or channels not in (1, 2):
            return _bad_request("download needs durationSeconds in (0, 600], "
                                "a positive sampleRate and channels 1 or 2.")
        rendered = entry["session"].render(duration_seconds=durationSeconds,
                                           sample_rate=sampleRate, channels=channels)
        if not rendered.get("ok"):
            return result_response(rendered)
        value = rendered["value"]
        return audio_response(value["wav"], value["revision"],
                              f'anae-{value["revision"]["graphRevision"]}.wav',
                              value["frames"])

    ui_dir = os.environ.get("ANAE_API_UI_DIR")
    if ui_dir and Path(ui_dir).is_dir():
        from fastapi.responses import FileResponse
        from fastapi.staticfiles import StaticFiles

        @app.get("/migration.html", include_in_schema=False)
        def migration_alias():
            """Alias for the earlier 08 evidence page; same Python Studio app."""

            return FileResponse(Path(ui_dir) / "index.html",
                                headers={"Cache-Control": "no-store"})

        @app.get("/", include_in_schema=False)
        def studio_index():
            """Always hand out the current build, so a stale tab cannot keep an
            old bundle (and old error text) after a rebuild."""

            return FileResponse(Path(ui_dir) / "index.html",
                                headers={"Cache-Control": "no-store"})

        app.mount("/", StaticFiles(directory=ui_dir, html=True), name="ui")
    return app


def unwrap_ok(result: Mapping[str, Any]) -> Any:
    return result.get("value") if result.get("ok") else None


def _render_options(body: Mapping[str, Any]) -> dict:
    """Map/validate the public render options; raises ValueError on misuse."""

    options: dict = {}
    allowed = {"durationSeconds", "sampleRate", "blockFrames", "channels", "seed",
               "expectedRevision"}
    unknown = set(body) - allowed
    if "frames" in body:
        raise ValueError("frames is not a public render option; use durationSeconds.")
    if unknown:
        raise ValueError(f"unknown render option(s): {', '.join(sorted(unknown))}")

    def numeric(key: str, *, integer: bool = False, minimum: float | None = None,
                maximum: float | None = None) -> Any:
        if key not in body:
            return None
        value = body[key]
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError(f"{key} must be a {'integer' if integer else 'number'}.")
        if integer and int(value) != value:
            raise ValueError(f"{key} must be an integer.")
        if minimum is not None and value < minimum:
            raise ValueError(f"{key} must be >= {minimum}.")
        if maximum is not None and value > maximum:
            raise ValueError(f"{key} must be <= {maximum}.")
        return int(value) if integer else value

    if "durationSeconds" in body:
        options["duration_seconds"] = numeric("durationSeconds", minimum=0.000001,
                                              maximum=600.0)
    if "sampleRate" in body:
        options["sample_rate"] = numeric("sampleRate", integer=True, minimum=8000,
                                         maximum=192000)
    if "blockFrames" in body:
        options["block_frames"] = numeric("blockFrames", integer=True, minimum=1,
                                          maximum=8192)
    if "channels" in body:
        channels = numeric("channels", integer=True, minimum=1, maximum=2)
        options["channels"] = channels
    if "seed" in body:
        options["seed"] = numeric("seed", integer=True)
    if "expectedRevision" in body:
        options["expected_revision"] = numeric("expectedRevision", integer=True,
                                               minimum=0)
    return options


def _not_found(message: str) -> JSONResponse:
    return JSONResponse({"ok": False, "error": {"code": "NOT_FOUND", "message": message}},
                        status_code=404, headers={"Cache-Control": "no-store"})


def _bad_request(message: str) -> JSONResponse:
    return JSONResponse({"ok": False, "error": {"code": "INVALID_SCHEMA", "message": message}},
                        status_code=422, headers={"Cache-Control": "no-store"})


app = create_app() if os.environ.get("ANAE_API_EAGER") else None
