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
from pathlib import Path
from typing import Any, Dict, Mapping, Optional

from fastapi import Body, FastAPI, Query
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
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
            "message": "Malformed request; expected the documented JSON envelope.",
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
        return value_response(saved["value"], revision_headers(saved["value"]["revision"]))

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
