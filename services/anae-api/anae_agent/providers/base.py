"""The provider-independent interface every adapter implements.

Business code (conversations, routes, tests) talks to this interface only; it
never parses a vendor response. M3-02..M3-12 reuse the same interface.
"""

from __future__ import annotations

from typing import Callable, Protocol, runtime_checkable

from ..contracts import (
    ConnectionTest,
    ModelCapabilities,
    ModelInfo,
    ModelRequest,
    ModelResponse,
    StreamEvent,
)

StreamCallback = Callable[[StreamEvent], None]


@runtime_checkable
class ModelProvider(Protocol):
    provider_id: str
    kind: str

    def list_models(self) -> list[ModelInfo]:
        """List models when the service supports it; raise UNSUPPORTED_CAPABILITY."""

    def test_connection(self) -> ConnectionTest:
        """One explicit user-triggered round-trip; never called automatically."""

    def get_capabilities(self) -> ModelCapabilities:
        """What this adapter will actually send and parse for this profile."""

    def generate(self, request: ModelRequest) -> ModelResponse:
        """Non-streaming completion."""

    def stream(self, request: ModelRequest, on_event: StreamCallback) -> ModelResponse:
        """Streaming completion; ``on_event`` receives start/delta/usage/end."""

    def cancel(self) -> None:
        """Abort the request currently in flight on this provider instance."""
