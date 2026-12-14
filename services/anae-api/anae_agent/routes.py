"""FastAPI routes for the M3-01 Model Provider.

Everything lives under ``/api/anae/v1/agent``. JSON responses reuse the service
envelope (``{"ok": true, "value": ...}`` / ``{"ok": false, "error": {...}}``);
run events are delivered as Server-Sent Events at ``GET /runs/{runId}/events``.
Secrets never appear in a response: profile payloads are redacted by
``SettingsStore`` and no request body is echoed back.
"""

from __future__ import annotations

import json
from typing import Any, Dict, Iterator, Mapping, Optional

from fastapi import APIRouter, Body, Query
from fastapi.responses import JSONResponse, StreamingResponse

from .errors import AgentError, ERROR_STATUS
from .service import AgentService

PREFIX = "/api/anae/v1/agent"


def value_response(value: Any, status: int = 200) -> JSONResponse:
    return JSONResponse({"ok": True, "value": value}, status_code=status,
                        headers={"Cache-Control": "no-store"})


def error_response(error: AgentError) -> JSONResponse:
    return JSONResponse({"ok": False, "error": error.to_dict()},
                        status_code=error.status,
                        headers={"Cache-Control": "no-store"})


def _body_dict(body: Any) -> Mapping[str, Any]:
    if body is None:
        return {}
    if not isinstance(body, Mapping):
        raise AgentError("INVALID_REQUEST", "请求体必须是 JSON 对象。")
    return body


def _guard(callable_, *args: Any, **kwargs: Any) -> JSONResponse:
    try:
        return value_response(callable_(*args, **kwargs))
    except AgentError as error:
        return error_response(error)
    except Exception as error:  # noqa: BLE001 - stable envelope, no stack to the browser
        return error_response(AgentError(
            "INTERNAL", "服务内部错误，请重试。",
            detail=f"{type(error).__name__}: {error}"))


def create_agent_router(service: AgentService) -> APIRouter:
    router = APIRouter(prefix=PREFIX)

    # -- providers and settings -----------------------------------------

    @router.get("/providers")
    def list_providers() -> JSONResponse:
        return _guard(service.providers)

    @router.get("/settings")
    def get_settings() -> JSONResponse:
        return _guard(service.settings_status)

    @router.post("/settings/profiles")
    def create_profile(body: Any = Body(default=None)) -> JSONResponse:
        return _guard(lambda: service.save_profile(_body_dict(body)))

    @router.patch("/settings/profiles/{profile_id}")
    def update_profile(profile_id: str, body: Any = Body(default=None)) -> JSONResponse:
        return _guard(lambda: service.save_profile(_body_dict(body), profile_id))

    @router.delete("/settings/profiles/{profile_id}")
    def delete_profile(profile_id: str) -> JSONResponse:
        return _guard(service.delete_profile, profile_id)

    @router.post("/settings/active")
    def activate_profile(body: Any = Body(default=None)) -> JSONResponse:
        payload = _body_dict(body)

        def activate() -> Dict[str, Any]:
            identifier = payload.get("profileId")
            if not isinstance(identifier, str) or not identifier:
                raise AgentError("INVALID_REQUEST", "profileId 不能为空。")
            return service.activate_profile(identifier)

        return _guard(activate)

    @router.delete("/settings/active/secret")
    def clear_active_secret() -> JSONResponse:
        return _guard(service.clear_active_secret)

    @router.post("/settings/test")
    def test_connection(body: Any = Body(default=None)) -> JSONResponse:
        return _guard(lambda: service.test_connection(_body_dict(body)))

    @router.get("/models")
    def list_models(profileId: Optional[str] = Query(default=None)) -> JSONResponse:
        return _guard(service.list_models, profileId)

    @router.post("/models")
    def list_models_for_candidate(body: Any = Body(default=None)) -> JSONResponse:
        return _guard(lambda: service.list_models_for_candidate(_body_dict(body)))

    @router.get("/capabilities")
    def capabilities(profileId: Optional[str] = Query(default=None)) -> JSONResponse:
        return _guard(service.capabilities, profileId)

    # -- conversations and runs -----------------------------------------

    @router.post("/conversations")
    def create_conversation(body: Any = Body(default=None)) -> JSONResponse:
        payload = _body_dict(body)
        title = payload.get("title", "")
        if not isinstance(title, str):
            raise AgentError("INVALID_REQUEST", "title 必须是字符串。")
        return _guard(service.create_conversation, title)

    @router.post("/conversations/import")
    def import_conversation(body: Any = Body(default=None)) -> JSONResponse:
        return _guard(service.import_conversation, _body_dict(body))

    @router.get("/conversations")
    def list_conversations() -> JSONResponse:
        return _guard(lambda: {"conversations": service.list_conversations()})

    @router.get("/conversations/{conversation_id}")
    def get_conversation(conversation_id: str) -> JSONResponse:
        return _guard(service.conversation, conversation_id)

    @router.post("/conversations/{conversation_id}/messages")
    def send_message(conversation_id: str, body: Any = Body(default=None)) -> JSONResponse:
        return _guard(lambda: service.send_message(conversation_id, _body_dict(body)))

    @router.post("/runs/{run_id}/cancel")
    def cancel_run(run_id: str) -> JSONResponse:
        return _guard(service.cancel_run, run_id)

    @router.get("/runs/{run_id}")
    def run_snapshot(run_id: str) -> JSONResponse:
        return _guard(service.run_snapshot, run_id)

    @router.get("/runs/{run_id}/events")
    def run_events(run_id: str, after: int = Query(default=0)) -> StreamingResponse:
        # Validate the run once so a bad id is a JSON error, not an empty stream.
        try:
            run = service.runs.run(run_id)
        except AgentError as error:
            return error_response(error)  # type: ignore[return-value]
        if after < 0:
            after = 0
        return StreamingResponse(
            _event_stream(service, run_id, after),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-store",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
                "X-ANAE-Run-Id": run.id,
                "X-ANAE-Contract": "anae-agent/1",
            },
        )

    @router.get("/stats")
    def stats() -> JSONResponse:
        return _guard(service.stats)

    return router


TERMINAL_TYPES = frozenset({"agent.completed", "agent.cancelled", "agent.failed"})


def _event_stream(service: AgentService, run_id: str,
                  after: int) -> Iterator[bytes]:
    """SSE frames: ``id: <sequence>`` + ``data: <event JSON>``.

    The loop is the only place that decides when the stream ends: after a
    terminal event, or when the client disconnects. A ping frame keeps proxies
    from closing an idle connection; it is not an agent event.
    """

    cursor = max(0, int(after))
    try:
        while True:
            try:
                events = service.runs.wait_events(run_id, cursor, timeout=10.0)
            except AgentError:
                return
            for event in events:
                sequence = int(event["sequence"])
                if sequence <= cursor:
                    continue
                payload = json.dumps(event, ensure_ascii=False, separators=(",", ":"))
                yield f"id: {sequence}\ndata: {payload}\n\n".encode("utf-8")
                cursor = sequence
                if event["type"] in TERMINAL_TYPES:
                    return
            try:
                run = service.runs.run(run_id)
            except AgentError:
                return
            if run.terminal:
                # A run may turn terminal between the wait and this check; it
                # can still owe us events that were appended after *cursor*.
                # Deliver those before closing the stream.
                if run.events_after(cursor):
                    continue
                return
            yield b": ping\n\n"
    except GeneratorExit:  # client closed the connection; the run keeps going
        return
