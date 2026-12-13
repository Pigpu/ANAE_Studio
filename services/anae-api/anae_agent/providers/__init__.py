"""Provider adapters behind one interface (openai-compatible, local, mock)."""

from __future__ import annotations

from .base import ModelProvider
from .mock import MockProvider
from .openai_compatible import OpenAICompatibleProvider
from .registry import (
    PRESETS,
    create_provider,
    preset,
    preset_capabilities,
    preset_catalog,
)

__all__ = [
    "ModelProvider",
    "MockProvider",
    "OpenAICompatibleProvider",
    "PRESETS",
    "create_provider",
    "preset",
    "preset_capabilities",
    "preset_catalog",
]
