"""Transport-neutral value objects shared by providers, runs and routes.

Everything here is plain Python data that can be serialised with
``dataclasses.asdict``. The JSON names are fixed by
``docs/contracts/agent-model-provider.md``; do not rename fields casually.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Dict, List, Literal, Optional

ProviderKind = Literal["cloud", "local", "mock"]
MessageRole = Literal["system", "user", "assistant"]
FinishReason = Literal[
    "stop", "length", "content_filter", "tool_calls", "cancelled", "error", "unknown",
]

#: Parameters a request may ask for. A provider adapter only sends the ones its
#: negotiated capabilities list; unsupported parameters are dropped, never sent
#: blindly (see ``ModelCapabilities.supported_parameters``).
SUPPORTED_PARAMETERS = ("temperature", "top_p", "max_tokens")


@dataclass(frozen=True)
class ModelCapabilities:
    """What the adapter can actually do for the selected model/profile."""

    streaming: bool = True
    tools: bool = False
    json_mode: bool = False
    usage_reporting: bool = True
    model_listing: bool = True
    #: The adapter surfaces provider-supplied reasoning text (when the service
    #: returns it) in a separate channel, never mixed into the answer.
    reasoning: bool = True
    max_context_tokens: Optional[int] = None
    supported_parameters: tuple = SUPPORTED_PARAMETERS
    #: Providers that expose hidden reasoning streams exist; this build never
    #: forwards such text to the chat transcript.
    hidden_reasoning_ignored: bool = True

    def to_dict(self) -> Dict[str, Any]:
        value = asdict(self)
        value["supported_parameters"] = list(self.supported_parameters)
        return value


@dataclass(frozen=True)
class ModelInfo:
    id: str
    owned_by: Optional[str] = None
    context_tokens: Optional[int] = None

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class ModelUsage:
    """Token usage as reported by the provider.

    Missing counters stay ``None``: the host never invents token counts or
    prices. ``synthetic`` marks the mock provider's deterministic figures so no
    UI can present them as a real bill.
    """

    input_tokens: Optional[int] = None
    output_tokens: Optional[int] = None
    total_tokens: Optional[int] = None
    reported: bool = False
    synthetic: bool = False

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    @property
    def known(self) -> bool:
        return self.reported and self.total_tokens is not None


@dataclass(frozen=True)
class ChatMessage:
    role: MessageRole
    content: str

    def to_dict(self) -> Dict[str, str]:
        return {"role": self.role, "content": self.content}


@dataclass(frozen=True)
class ToolDefinition:
    """Reserved for M3-02. M3-01 never sends tools."""

    name: str
    description: str = ""
    parameters: Optional[Dict[str, Any]] = None


@dataclass(frozen=True)
class ModelRequest:
    model: str
    messages: List[ChatMessage]
    system: Optional[str] = None
    temperature: Optional[float] = None
    top_p: Optional[float] = None
    max_tokens: Optional[int] = None
    stream: bool = False
    tools: Optional[List[ToolDefinition]] = None
    response_format: Optional[Dict[str, Any]] = None
    request_id: Optional[str] = None
    timeout_ms: int = 120_000
    #: Ask the service to enable/disable its thinking mode. ``None`` sends no
    #: thinking parameter at all.
    thinking: Optional[bool] = None

    def to_dict(self) -> Dict[str, Any]:
        return {
            "model": self.model,
            "messages": [message.to_dict() for message in self.messages],
            "system": self.system,
            "temperature": self.temperature,
            "top_p": self.top_p,
            "max_tokens": self.max_tokens,
            "stream": self.stream,
            "tools": None if self.tools is None else [asdict(tool) for tool in self.tools],
            "response_format": self.response_format,
            "request_id": self.request_id,
            "timeout_ms": self.timeout_ms,
            "thinking": self.thinking,
        }


@dataclass(frozen=True)
class ModelResponse:
    model: str
    content: str
    finish_reason: FinishReason = "stop"
    usage: Optional[ModelUsage] = None
    latency_ms: int = 0
    first_token_ms: Optional[int] = None
    provider: str = ""
    #: Provider-supplied reasoning text, kept separate from ``content``.
    reasoning: str = ""

    def to_dict(self) -> Dict[str, Any]:
        value = asdict(self)
        value["usage"] = None if self.usage is None else self.usage.to_dict()
        return value


@dataclass(frozen=True)
class StreamEvent:
    """Events the provider adapter yields to the run worker.

    These are provider-level; the agent event contract
    (``agent.started``/``model.delta``/...) is produced by the run manager so
    the two layers can evolve independently.
    """

    type: Literal["start", "delta", "reasoning", "usage", "end"]
    text: str = ""
    model: Optional[str] = None
    usage: Optional[ModelUsage] = None
    finish_reason: Optional[FinishReason] = None


@dataclass(frozen=True)
class ConnectionTest:
    ok: bool
    message: str
    model: Optional[str] = None
    latency_ms: Optional[int] = None
    detail: Optional[str] = None

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class ProfileOptions:
    """Optional advanced request parameters for one profile."""

    temperature: Optional[float] = None
    top_p: Optional[float] = None
    max_output_tokens: Optional[int] = None
    timeout_ms: Optional[int] = None
    #: Send the service's thinking switch when the preset supports one.
    thinking: Optional[bool] = None

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class ProfileConfig:
    """One saved BYOK configuration. The API key is deliberately absent.

    Secrets live in ``ResolvedProfile`` only, inside the service process.
    """

    id: str
    name: str
    kind: ProviderKind
    preset: str
    base_url: str
    model_id: str
    has_api_key: bool = False
    masked_key: Optional[str] = None
    options: ProfileOptions = field(default_factory=ProfileOptions)
    read_only: bool = False
    created_at: str = ""

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "kind": self.kind,
            "preset": self.preset,
            "baseUrl": self.base_url,
            "modelId": self.model_id,
            "hasApiKey": self.has_api_key,
            "maskedKey": self.masked_key,
            "options": self.options.to_dict(),
            "readOnly": self.read_only,
            "createdAt": self.created_at,
        }


@dataclass(frozen=True)
class ResolvedProfile:
    """A profile plus its secret, used only to construct a provider."""

    config: ProfileConfig
    api_key: str = ""

    @property
    def id(self) -> str:
        return self.config.id

    @property
    def provider_label(self) -> str:
        return "mock" if self.config.kind == "mock" else "openai-compatible"
