"""Conversations, agent runs and the ordered execution event log.

One run is one user message plus one model answer. Runs execute on worker
threads because the model transport is blocking; the HTTP layer reads events
incrementally from the in-memory log (SSE) and can re-attach after a refresh.
The log is the single source for the running-light lifecycle, so a stale or
late event can never keep the Studio aura alive.

Event envelope (frozen, see ``docs/contracts/agent-execution-events.md``)::

    {eventId, runId, conversationId, sequence, timestamp, type, payload}

``sequence`` starts at 1 and strictly increases per run; terminal events are
``agent.completed``, ``agent.cancelled`` and ``agent.failed``. No event is
appended after a terminal event.
"""

from __future__ import annotations

import datetime as _dt
import re
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Mapping, Optional, Sequence, Tuple

from .contracts import ChatMessage, ModelRequest, ModelUsage, ProfileOptions, ResolvedProfile
from .errors import AgentError
from .prompts import build_system_prompt, user_text_with_attachments
from .providers import create_provider
from .providers.base import ModelProvider

#: Event types M3-01 actually emits.
TERMINAL_EVENTS = frozenset({"agent.completed", "agent.cancelled", "agent.failed"})
RUN_EVENT_TYPES = (
    "agent.started",
    "model.requested",
    "model.delta",
    "model.usage",
    "model.completed",
    "agent.completed",
    "agent.cancelled",
    "agent.failed",
)

#: Reserved names for later M3 tasks. They are documented, never emitted here.
RESERVED_EVENT_TYPES = (
    "plan.created", "node.visited", "node.created", "node.removed",
    "connection.created", "connection.removed", "parameter.changed",
    "subgraph.created", "subgraph.entered", "render.started",
    "render.completed", "analysis.completed", "optimization.started",
    "candidate.created",
)

MAX_EVENTS_PER_RUN = 20_000
MAX_CONVERSATIONS = 50
MAX_RUNS = 100
MAX_HISTORY_MESSAGES = 20
MAX_HISTORY_CHARS = 24_000
MAX_PROMPT_CHARS = 8_000
MAX_ATTACHMENTS = 4


def _now() -> str:
    return _dt.datetime.now(_dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _run_id() -> str:
    return "run-" + uuid.uuid4().hex


def _message_id() -> str:
    return "msg-" + uuid.uuid4().hex[:16]


def _conversation_id() -> str:
    return "conv-" + uuid.uuid4().hex


def _optional_int(value: Any) -> Optional[int]:
    if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
        return value
    return None


@dataclass
class ConversationMessage:
    id: str
    role: str
    text: str
    created_at: str = field(default_factory=_now)
    run_id: Optional[str] = None
    status: str = "completed"
    model: Optional[str] = None
    provider: Optional[str] = None
    #: Provider-supplied reasoning, kept out of ``text`` on purpose.
    reasoning: str = ""
    usage: Optional[ModelUsage] = None
    error: Optional[Dict[str, Any]] = None
    attachments: List[Dict[str, Any]] = field(default_factory=list)
    #: Structured M3-02c draft summary attached to the assistant message (the
    #: code/operations stay in the project history draft record, not the chat).
    draft: Optional[Dict[str, Any]] = None

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "role": self.role,
            "text": self.text,
            "createdAt": self.created_at,
            "runId": self.run_id,
            "status": self.status,
            "model": self.model,
            "provider": self.provider,
            "reasoning": self.reasoning,
            "usage": None if self.usage is None else self.usage.to_dict(),
            "error": self.error,
            "attachments": list(self.attachments),
            "draft": self.draft,
        }


@dataclass
class Conversation:
    id: str
    title: str = ""
    created_at: str = field(default_factory=_now)
    updated_at: str = field(default_factory=_now)
    messages: List[ConversationMessage] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "title": self.title,
            "createdAt": self.created_at,
            "updatedAt": self.updated_at,
            "messages": [message.to_dict() for message in self.messages],
        }

    def summary(self) -> Dict[str, Any]:
        assistant = [message for message in self.messages if message.role == "assistant"]
        return {
            "id": self.id,
            "title": self.title,
            "createdAt": self.created_at,
            "updatedAt": self.updated_at,
            "messageCount": len(self.messages),
            "lastStatus": assistant[-1].status if assistant else None,
        }


class Run:
    """One execution; its events are immutable once appended."""

    def __init__(self, *, conversation_id: str, profile: ResolvedProfile) -> None:
        self.id = _run_id()
        self.conversation_id = conversation_id
        self.profile_id = profile.id
        self.provider_id = profile.provider_label
        self.kind = profile.config.kind
        self.model = profile.config.model_id
        self.status = "running"
        self.created_at = _now()
        self.finished_at: Optional[str] = None
        self.events: List[Dict[str, Any]] = []
        self.error: Optional[Dict[str, Any]] = None
        self.usage: Optional[ModelUsage] = None
        self.finish_reason: Optional[str] = None
        self.first_token_ms: Optional[int] = None
        self.latency_ms: Optional[int] = None
        self.cancel_event = threading.Event()
        self.condition = threading.Condition(threading.RLock())
        self.text_parts: List[str] = []
        self.reasoning_parts: List[str] = []
        self.cancel_requested = False
        self.stats_recorded = False
        self.assistant_message_id: Optional[str] = None
        self.provider: Optional[ModelProvider] = None

    # -- event log -------------------------------------------------------

    @property
    def terminal(self) -> bool:
        return self.status in ("completed", "cancelled", "failed")

    def append(self, event_type: str, payload: Mapping[str, Any]) -> None:
        with self.condition:
            if self.terminal:
                return
            if event_type not in TERMINAL_EVENTS and len(self.events) >= MAX_EVENTS_PER_RUN:
                return
            sequence = len(self.events) + 1
            event = {
                "eventId": f"{self.id}:{sequence}",
                "runId": self.id,
                "conversationId": self.conversation_id,
                "sequence": sequence,
                "timestamp": _now(),
                "type": event_type,
                "payload": dict(payload),
            }
            self.events.append(event)
            if event_type in TERMINAL_EVENTS:
                self.status = {"agent.completed": "completed",
                               "agent.cancelled": "cancelled",
                               "agent.failed": "failed"}[event_type]
                self.finished_at = event["timestamp"]
            self.condition.notify_all()

    def events_after(self, after: int) -> List[Dict[str, Any]]:
        with self.condition:
            start = max(0, int(after))
            return [dict(event) for event in self.events[start:]]

    def wait_events(self, after: int, timeout: float = 15.0) -> List[Dict[str, Any]]:
        with self.condition:
            if len(self.events) <= max(0, int(after)) and not self.terminal:
                self.condition.wait(timeout)
            return [dict(event) for event in self.events[max(0, int(after)):]]

    def snapshot(self) -> Dict[str, Any]:
        with self.condition:
            return {
                "runId": self.id,
                "conversationId": self.conversation_id,
                "status": self.status,
                "terminal": self.terminal,
                "providerId": self.provider_id,
                "kind": self.kind,
                "profileId": self.profile_id,
                "model": self.model,
                "createdAt": self.created_at,
                "finishedAt": self.finished_at,
                "usage": None if self.usage is None else self.usage.to_dict(),
                "finishReason": self.finish_reason,
                "firstTokenMs": self.first_token_ms,
                "latencyMs": self.latency_ms,
                "reasoning": "".join(self.reasoning_parts),
                "error": self.error,
                "events": [dict(event) for event in self.events],
            }


class ConversationRuns:
    """Owns conversations, runs, cancellation and per-provider statistics."""

    def __init__(self, settings: Any, *,
                 provider_factory: Callable[[ResolvedProfile], ModelProvider] = create_provider,
                 system_prompt: Optional[str] = None) -> None:
        self._settings = settings
        self._factory = provider_factory
        self._system_prompt = system_prompt
        self._lock = threading.RLock()
        self._conversations: Dict[str, Conversation] = {}
        self._order: List[str] = []
        self._runs: Dict[str, Run] = {}
        self._run_order: List[str] = []
        self._stats: Dict[str, Dict[str, Any]] = {}
        self._stats_runs = {"total": 0, "completed": 0, "cancelled": 0,
                            "failed": 0, "usageReported": 0, "usageUnknown": 0}
        self._since = _now()

    # -- conversations ---------------------------------------------------

    def create_conversation(self, title: str = "") -> Dict[str, Any]:
        conversation = Conversation(id=_conversation_id(), title=title.strip()[:120])
        with self._lock:
            self._conversations[conversation.id] = conversation
            self._order.append(conversation.id)
            while len(self._order) > MAX_CONVERSATIONS:
                removed = self._order.pop(0)
                self._conversations.pop(removed, None)
        return conversation.to_dict()

    def import_conversation(self, payload: Mapping[str, Any]) -> Dict[str, Any]:
        """Restore a saved conversation into this process (M3-02b).

        Persisted history is the only source; the caller has already validated
        the bundle. Messages are display data: importing never re-runs a model.
        """

        if not isinstance(payload, Mapping):
            raise AgentError("INVALID_REQUEST", "导入的对话必须是对象。")
        messages = payload.get("messages")
        if not isinstance(messages, list):
            raise AgentError("INVALID_REQUEST", "导入的对话需要 messages 数组。")
        if len(messages) > 200:
            raise AgentError("INVALID_REQUEST", "导入的对话超过 200 条消息。")
        conversation_id = payload.get("id")
        if not isinstance(conversation_id, str) or not re.match(
                r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$", conversation_id):
            conversation_id = _conversation_id()
        with self._lock:
            if conversation_id in self._conversations:
                conversation_id = _conversation_id()
            conversation = Conversation(
                id=conversation_id,
                title=str(payload.get("title") or "")[:120],
                created_at=str(payload.get("createdAt") or _now()),
                updated_at=str(payload.get("updatedAt") or _now()),
            )
            for item in messages:
                if not isinstance(item, Mapping):
                    raise AgentError("INVALID_REQUEST", "导入的消息必须是对象。")
                role = item.get("role")
                text = item.get("text")
                if role not in ("user", "assistant") or not isinstance(text, str):
                    raise AgentError("INVALID_REQUEST", "导入的消息需要 role 与 text。")
                usage = None
                if isinstance(item.get("usage"), Mapping):
                    raw_usage = item["usage"]
                    usage = ModelUsage(
                        input_tokens=_optional_int(raw_usage.get("inputTokens")),
                        output_tokens=_optional_int(raw_usage.get("outputTokens")),
                        total_tokens=_optional_int(raw_usage.get("totalTokens")),
                        reported=True,
                    )
                conversation.messages.append(ConversationMessage(
                    id=str(item.get("id") or _message_id()),
                    role=role,
                    text=text,
                    created_at=str(item.get("createdAt") or _now()),
                    run_id=item.get("runId") if isinstance(item.get("runId"), str) else None,
                    status=str(item.get("status") or "completed"),
                    model=item.get("model") if isinstance(item.get("model"), str) else None,
                    provider=item.get("provider") if isinstance(item.get("provider"), str) else None,
                    usage=usage,
                    error=None,
                    attachments=list(item.get("attachments") or []),
                    draft=dict(item["draft"]) if isinstance(item.get("draft"), Mapping) else None,
                ))
            self._conversations[conversation.id] = conversation
            self._order.append(conversation.id)
            while len(self._order) > MAX_CONVERSATIONS:
                removed = self._order.pop(0)
                self._conversations.pop(removed, None)
            return conversation.to_dict()

    def record_exchange(self, conversation_id: str, user_text: str,
                        assistant_text: str, *,
                        draft: Optional[Mapping[str, Any]] = None,
                        model: Optional[str] = None,
                        provider: Optional[str] = None,
                        usage: Optional[Mapping[str, Any]] = None) -> Dict[str, Any]:
        """Append a completed user/assistant exchange produced by a host task."""

        with self._lock:
            conversation = self._conversations.get(conversation_id)
            if conversation is None:
                raise AgentError("CONVERSATION_NOT_FOUND",
                                 f"找不到对话 {conversation_id}，可能服务已重启。")
            parsed_usage = None
            if isinstance(usage, Mapping):
                parsed_usage = ModelUsage(
                    input_tokens=_optional_int(usage.get("inputTokens")),
                    output_tokens=_optional_int(usage.get("outputTokens")),
                    total_tokens=_optional_int(usage.get("totalTokens")),
                    reported=True,
                )
            conversation.messages.append(ConversationMessage(
                id=_message_id(), role="user", text=user_text, status="completed"))
            conversation.messages.append(ConversationMessage(
                id=_message_id(), role="assistant", text=assistant_text,
                status="completed", model=model, provider=provider,
                usage=parsed_usage,
                draft=dict(draft) if draft is not None else None))
            conversation.updated_at = _now()
            if not conversation.title and user_text:
                conversation.title = user_text.strip()[:60]
            return conversation.to_dict()

    def conversation(self, conversation_id: str) -> Dict[str, Any]:
        with self._lock:
            conversation = self._conversations.get(conversation_id)
            if conversation is None:
                raise AgentError("CONVERSATION_NOT_FOUND",
                                 f"找不到对话 {conversation_id}，可能服务已重启。")
            return conversation.to_dict()

    def list_conversations(self) -> List[Dict[str, Any]]:
        with self._lock:
            return [self._conversations[item].summary()
                    for item in reversed(self._order) if item in self._conversations]

    # -- runs ------------------------------------------------------------

    def start_run(self, conversation_id: str, text: str,
                  attachments: Optional[Sequence[Mapping[str, Any]]] = None,
                  profile_id: Optional[str] = None,
                  thinking: Optional[bool] = None,
                  context: Optional[str] = None) -> Dict[str, Any]:
        instruction = (text or "").strip()
        if not instruction:
            raise AgentError("INVALID_REQUEST", "消息不能为空。")
        if len(instruction) > MAX_PROMPT_CHARS:
            raise AgentError("INVALID_REQUEST",
                             f"消息不能超过 {MAX_PROMPT_CHARS} 个字符。")
        cleaned_attachments = _clean_attachments(attachments)
        profile = self._settings.resolve(profile_id)
        provider = self._factory(profile)
        with self._lock:
            conversation = self._conversations.get(conversation_id)
            if conversation is None:
                raise AgentError("CONVERSATION_NOT_FOUND",
                                 f"找不到对话 {conversation_id}，可能服务已重启。")
            for other in self._runs.values():
                if other.conversation_id == conversation_id and other.status == "running":
                    raise AgentError("RUN_ACTIVE",
                                     "这个对话正在生成中；请先停止或等待当前回复结束。")
            user_message = ConversationMessage(
                id=_message_id(), role="user",
                text=instruction if not cleaned_attachments else
                user_text_with_attachments(instruction, cleaned_attachments),
                run_id=None, status="sent", attachments=cleaned_attachments,
            )
            conversation.messages.append(user_message)
            if not conversation.title:
                conversation.title = instruction[:120]
            conversation.updated_at = _now()
            conversation.messages[-1].run_id = None
            run = Run(conversation_id=conversation_id, profile=profile)
            user_message.run_id = run.id
            run.provider = provider
            self._runs[run.id] = run
            self._run_order.append(run.id)
            while len(self._run_order) > MAX_RUNS:
                oldest = self._run_order.pop(0)
                old = self._runs.get(oldest)
                if old is not None and old.status != "running":
                    self._runs.pop(oldest, None)
            self._stats_runs["total"] += 1
        thread = threading.Thread(target=self._execute, args=(run, conversation, provider,
                                                              profile, thinking, context),
                                  name=f"anae-agent-{run.id}", daemon=True)
        thread.start()
        return {
            "runId": run.id,
            "conversationId": conversation_id,
            "userMessageId": user_message.id,
            "providerId": run.provider_id,
            "kind": run.kind,
            "model": run.model,
        }

    def run(self, run_id: str) -> Run:
        with self._lock:
            run = self._runs.get(run_id)
        if run is None:
            raise AgentError("RUN_NOT_FOUND", f"找不到运行 {run_id}。")
        return run

    def snapshot(self, run_id: str) -> Dict[str, Any]:
        return self.run(run_id).snapshot()

    def cancel(self, run_id: str) -> Dict[str, Any]:
        run = self.run(run_id)
        with run.condition:
            if run.terminal:
                return {"runId": run.id, "status": run.status,
                        "cancelled": run.status == "cancelled", "requested": False}
            run.cancel_requested = True
            run.cancel_event.set()
            provider = run.provider
        if provider is not None:
            try:
                provider.cancel()
            except Exception:  # noqa: BLE001 - cancel is best-effort
                pass
        self._finish(run, cancelled=True)
        return {"runId": run.id, "status": run.status, "cancelled": True,
                "requested": True}

    def events_after(self, run_id: str, after: int = 0) -> List[Dict[str, Any]]:
        return self.run(run_id).events_after(after)

    def wait_events(self, run_id: str, after: int = 0,
                    timeout: float = 15.0) -> List[Dict[str, Any]]:
        return self.run(run_id).wait_events(after, timeout)

    # -- statistics ------------------------------------------------------

    def stats(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "since": self._since,
                "runs": dict(self._stats_runs),
                "providers": {key: dict(value) for key, value in self._stats.items()},
                "conversations": len(self._conversations),
            }

    def _record_stats(self, run: Run) -> None:
        with self._lock:
            if run.stats_recorded:
                return
            run.stats_recorded = True
            key = f"{run.provider_id}:{run.kind}"
            entry = self._stats.setdefault(key, {
                "provider": run.provider_id, "kind": run.kind,
                "runs": 0, "completed": 0, "cancelled": 0, "failed": 0,
                "inputTokens": 0, "outputTokens": 0, "totalTokens": 0,
                "usageReported": 0, "usageUnknown": 0,
                "firstTokenMsTotal": 0, "firstTokenSamples": 0,
                "latencyMsTotal": 0,
            })
            entry["runs"] += 1
            entry[run.status if run.status in ("completed", "cancelled", "failed") else "failed"] += 1
            if run.status == "completed":
                self._stats_runs["completed"] += 1
            elif run.status == "cancelled":
                self._stats_runs["cancelled"] += 1
            else:
                self._stats_runs["failed"] += 1
            usage = run.usage
            if usage is not None and usage.reported and usage.total_tokens is not None:
                if usage.synthetic:
                    self._stats_runs["usageUnknown"] += 1
                    entry["usageUnknown"] += 1
                else:
                    self._stats_runs["usageReported"] += 1
                    entry["usageReported"] += 1
                    entry["inputTokens"] += usage.input_tokens or 0
                    entry["outputTokens"] += usage.output_tokens or 0
                    entry["totalTokens"] += usage.total_tokens or 0
            else:
                self._stats_runs["usageUnknown"] += 1
                entry["usageUnknown"] += 1
            if run.first_token_ms is not None:
                entry["firstTokenMsTotal"] += run.first_token_ms
                entry["firstTokenSamples"] += 1
            if run.latency_ms is not None:
                entry["latencyMsTotal"] += run.latency_ms

    # -- worker ----------------------------------------------------------

    def _execute(self, run: Run, conversation: Conversation, provider: ModelProvider,
                 profile: ResolvedProfile, thinking: Optional[bool] = None,
                 context: Optional[str] = None) -> None:
        started = time.monotonic()
        try:
            options: ProfileOptions = profile.config.options
            run.append("agent.started", {
                "conversationId": run.conversation_id,
                "providerId": run.provider_id,
                "kind": run.kind,
                "profileId": run.profile_id,
                "model": run.model,
                "mock": run.kind == "mock",
            })
            context_messages, context_info = build_context(conversation.messages, run.id)
            system = build_system_prompt(self._system_prompt)
            if context:
                system = (system or "") + (
                    "\n\n当前工程只读上下文（供回答参考，不写入对话）：\n" + context)
            request = ModelRequest(
                model=run.model,
                messages=context_messages,
                system=system,
                temperature=options.temperature,
                top_p=options.top_p,
                max_tokens=options.max_output_tokens,
                stream=True,
                request_id=run.id,
                timeout_ms=options.timeout_ms or 120_000,
                thinking=thinking if thinking is not None else options.thinking,
            )
            run.append("model.requested", {
                "providerId": run.provider_id,
                "kind": run.kind,
                "model": run.model,
                "messageCount": len(context_messages),
                "context": context_info,
                "stream": True,
                "parameters": _parameter_payload(request),
            })

            def on_event(event: Any) -> None:
                if event.type == "delta" and event.text:
                    if run.first_token_ms is None:
                        run.first_token_ms = int((time.monotonic() - started) * 1000)
                    run.text_parts.append(event.text)
                    run.append("model.delta", {"text": event.text})
                elif event.type == "reasoning" and event.text:
                    if run.first_token_ms is None:
                        run.first_token_ms = int((time.monotonic() - started) * 1000)
                    run.reasoning_parts.append(event.text)
                    run.append("model.reasoning", {"text": event.text})
                elif event.type == "start" and event.model:
                    if run.model == "":
                        run.model = event.model
                elif event.type == "usage" and event.usage is not None:
                    run.usage = event.usage
                    run.append("model.usage", event.usage.to_dict())
                elif event.type == "end":
                    if event.model:
                        run.model = event.model
                    if event.finish_reason:
                        run.finish_reason = event.finish_reason
                    if event.usage is not None and run.usage is None:
                        run.usage = event.usage
                        run.append("model.usage", event.usage.to_dict())

            response = provider.stream(request, on_event)
            if run.terminal:
                return
            run.model = response.model or run.model
            run.finish_reason = response.finish_reason
            run.latency_ms = response.latency_ms
            if run.first_token_ms is None:
                run.first_token_ms = response.first_token_ms
            if response.usage is not None and run.usage is None:
                run.usage = response.usage
            if response.reasoning and not run.reasoning_parts:
                run.reasoning_parts.append(response.reasoning)
            text = "".join(run.text_parts)
            message = self._store_assistant(conversation, run, text, "completed")
            run.assistant_message_id = message.id
            run.append("model.completed", {
                "finishReason": run.finish_reason,
                "latencyMs": run.latency_ms,
                "firstTokenMs": run.first_token_ms,
                "usage": None if run.usage is None else run.usage.to_dict(),
            })
            run.append("agent.completed", {
                "messageId": message.id,
                "usage": None if run.usage is None else run.usage.to_dict(),
                "finishReason": run.finish_reason,
                "latencyMs": run.latency_ms,
            })
            self._record_stats(run)
        except AgentError as error:
            if run.terminal:
                return
            if error.code == "CANCELLED" or run.cancel_requested:
                self._finish(run, cancelled=True)
                return
            self._finish(run, error=error)
        except Exception as error:  # noqa: BLE001 - surface as INTERNAL, never crash the thread
            if run.terminal:
                return
            if run.cancel_requested or run.cancel_event.is_set():
                # The caller cancelled while the transport was being closed; the
                # read error is the expected path, not an internal failure.
                self._finish(run, cancelled=True)
                return
            self._finish(run, error=AgentError(
                "INTERNAL", "生成过程中出现内部错误，请重试。",
                detail=f"{type(error).__name__}: {error}"))
        finally:
            with run.condition:
                if not run.terminal:
                    self._finish(run, cancelled=True)
                run.condition.notify_all()

    # -- terminal transitions -------------------------------------------

    def _finish(self, run: Run, *, cancelled: bool = False,
                error: Optional[AgentError] = None) -> None:
        with run.condition:
            if run.terminal:
                return
        conversation = self._conversation_for(run)
        text = "".join(run.text_parts)
        if cancelled:
            if conversation is not None:
                message = self._store_assistant(conversation, run, text, "cancelled")
                run.assistant_message_id = message.id
            run.append("agent.cancelled", {
                "reason": "user" if run.cancel_requested else "host",
                "partialText": text,
                "messageId": run.assistant_message_id,
            })
        else:
            assert error is not None
            payload = error.to_dict()
            run.error = payload
            if conversation is not None:
                message = self._store_assistant(conversation, run, text, "failed",
                                                error=payload)
                run.assistant_message_id = message.id
            run.append("agent.failed", {"error": payload,
                                        "messageId": run.assistant_message_id,
                                        "partialText": text})
        self._record_stats(run)

    def _conversation_for(self, run: Run) -> Optional[Conversation]:
        with self._lock:
            return self._conversations.get(run.conversation_id)

    def _store_assistant(self, conversation: Conversation, run: Run, text: str,
                         status: str,
                         error: Optional[Mapping[str, Any]] = None) -> ConversationMessage:
        message = ConversationMessage(
            id=_message_id(), role="assistant", text=text, run_id=run.id,
            status=status, model=run.model, provider=run.provider_id,
            reasoning="".join(run.reasoning_parts),
            usage=run.usage,
            error=dict(error) if error is not None else None,
        )
        with self._lock:
            conversation.messages.append(message)
            conversation.updated_at = _now()
        return message


# ---------------------------------------------------------------------------
# Pure helpers (unit-tested without threads)
# ---------------------------------------------------------------------------


def build_context(messages: Sequence[ConversationMessage], run_id: str,
                  *, max_messages: int = MAX_HISTORY_MESSAGES,
                  max_chars: int = MAX_HISTORY_CHARS) -> Tuple[List[ChatMessage], Dict[str, Any]]:
    """Recent conversation history within a character budget.

    The current run's user message is the last user message and is included.
    Failed or empty assistant turns are skipped; the host never rewrites history.
    """

    history = [
        message for message in messages
        if message.text.strip()
        and message.role in ("user", "assistant")
        and not (message.role == "assistant" and message.status == "failed")
    ]
    selected = history[-max_messages:]
    trimmed = len(history) - len(selected)
    total = sum(len(message.text) for message in selected)
    while total > max_chars and len(selected) > 1:
        removed = selected.pop(0)
        total -= len(removed.text)
        trimmed += 1
    context = [ChatMessage(role=message.role, content=message.text)  # type: ignore[arg-type]
               for message in selected if message.role in ("user", "assistant")]
    return context, {
        "messages": len(context),
        "characters": total,
        "trimmedMessages": trimmed,
        "historyLimitMessages": max_messages,
        "historyLimitCharacters": max_chars,
    }


def _parameter_payload(request: ModelRequest) -> Dict[str, Any]:
    parameters: Dict[str, Any] = {}
    if request.temperature is not None:
        parameters["temperature"] = request.temperature
    if request.top_p is not None:
        parameters["topP"] = request.top_p
    if request.max_tokens is not None:
        parameters["maxOutputTokens"] = request.max_tokens
    if request.thinking is not None:
        parameters["thinking"] = request.thinking
    return parameters


def _clean_attachments(attachments: Optional[Sequence[Mapping[str, Any]]]) -> List[Dict[str, Any]]:
    cleaned: List[Dict[str, Any]] = []
    if not attachments:
        return cleaned
    for item in list(attachments)[:MAX_ATTACHMENTS]:
        if not isinstance(item, Mapping):
            continue
        kind = item.get("kind")
        if kind not in ("image", "audio"):
            continue
        name = item.get("name")
        if not isinstance(name, str) or not name.strip():
            name = "attachment"
        cleaned.append({"kind": kind, "name": name.strip()[:120]})
    return cleaned
