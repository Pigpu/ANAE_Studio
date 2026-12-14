"""Mock provider: deterministic, offline, and clearly labelled as a test mode.

It exists for automated tests and UI development. The host never falls back to
it when no real model is configured (requirement 5.2): a run without a usable
profile fails with ``PROVIDER_NOT_CONFIGURED``. Usage numbers are synthetic and
marked ``synthetic: true`` so no UI can present them as a real bill.
"""

from __future__ import annotations

import threading
import time
from typing import List, Optional

from ..contracts import (
    ConnectionTest,
    FinishReason,
    ModelCapabilities,
    ModelInfo,
    ModelRequest,
    ModelResponse,
    ModelUsage,
    StreamEvent,
)
from ..errors import AgentError
from ..mock_tasks import structured_reply
from .base import StreamCallback


def _request_text(request: ModelRequest) -> str:
    """System plus user text of one request, for structured-task detection."""

    parts = []
    system = getattr(request, "system", None)
    if isinstance(system, str) and system:
        parts.append(system)
    for message in request.messages:
        parts.append(str(message.content or ""))
    return "\n".join(parts)

MOCK_MODEL = "mock-echo"
MOCK_LABEL = "Mock（测试模式，不连接真实模型）"


class MockProvider:
    provider_id = "mock"
    kind = "mock"

    def __init__(self, *, model: str = MOCK_MODEL, chunk_delay_ms: int = 18,
                 chunk_size: int = 10) -> None:
        self.model = model or MOCK_MODEL
        self._delay = max(0, int(chunk_delay_ms)) / 1000
        self._chunk = max(1, int(chunk_size))
        self._cancel = threading.Event()

    def get_capabilities(self) -> ModelCapabilities:
        return ModelCapabilities(
            streaming=True, tools=False, json_mode=False,
            usage_reporting=True, model_listing=False,
            max_context_tokens=None,
            supported_parameters=("temperature", "top_p", "max_tokens"),
        )

    def list_models(self) -> List[ModelInfo]:
        raise AgentError("UNSUPPORTED_CAPABILITY",
                         "Mock Provider 不提供模型列表，请直接使用 mock-echo。")

    def test_connection(self) -> ConnectionTest:
        return ConnectionTest(ok=True, message="Mock Provider 可用（测试模式，不连接网络）。",
                              model=self.model, latency_ms=0)

    def generate(self, request: ModelRequest) -> ModelResponse:
        self._cancel = threading.Event()
        text = self._reply_text(request)
        return ModelResponse(model=self.model, content=text, finish_reason="stop",
                             usage=self._usage(text), latency_ms=1,
                             first_token_ms=1, provider=self.provider_id)

    def stream(self, request: ModelRequest, on_event: StreamCallback) -> ModelResponse:
        self._cancel = threading.Event()
        started = time.monotonic()
        text = self._reply_text(request)
        on_event(StreamEvent("start", model=self.model))
        pieces: List[str] = []
        first_ms: Optional[int] = None
        for index in range(0, len(text), self._chunk):
            if self._cancel.is_set():
                raise AgentError("CANCELLED", "已停止生成。")
            if self._delay:
                time.sleep(self._delay)
            piece = text[index:index + self._chunk]
            if first_ms is None:
                first_ms = int((time.monotonic() - started) * 1000)
            pieces.append(piece)
            on_event(StreamEvent("delta", text=piece))
        usage = self._usage("".join(pieces))
        on_event(StreamEvent("usage", usage=usage))
        on_event(StreamEvent("end", model=self.model, finish_reason="stop", usage=usage))
        return ModelResponse(model=self.model, content="".join(pieces),
                             finish_reason="stop", usage=usage,
                             latency_ms=int((time.monotonic() - started) * 1000),
                             first_token_ms=first_ms, provider=self.provider_id)

    def cancel(self) -> None:
        self._cancel.set()

    # -- helpers ---------------------------------------------------------

    def _reply_text(self, request: ModelRequest) -> str:
        # M3-04: planning and plan-driven generation are structured host tasks.
        # Answer them deterministically from the real catalog/plan the host put
        # in the prompt instead of echoing it back. The mock stays a test double
        # and is never a fallback for a real model.
        structured = structured_reply(_request_text(request))
        if structured is not None:
            return structured
        instruction = ""
        for message in reversed(request.messages):
            if message.role == "user":
                instruction = message.content.strip()
                break
        short = instruction[:80]
        return (
            f"{MOCK_LABEL}。\n"
            f"我收到的消息是：{short or '（空）'}。\n"
            "这是一次用于界面与自动化测试的流式回复；它不会修改工程，也不会生成音频。"
        )

    def _usage(self, text: str) -> ModelUsage:
        output = max(1, len(text) // 4)
        return ModelUsage(input_tokens=16, output_tokens=output,
                          total_tokens=16 + output, reported=True, synthetic=True)
