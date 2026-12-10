"""Small value objects shared by the :mod:`anae` script facade."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping, Optional

__all__ = ["Layer", "Revision", "Sample", "SaveInfo"]


@dataclass(frozen=True)
class Revision:
    """The authoritative revision triple reported by the Core session."""

    graph_id: str
    graph_revision: int
    definition_revision: int

    @classmethod
    def from_plain(cls, value: Mapping[str, Any]) -> "Revision":
        return cls(
            graph_id=str(value.get("graphId", "")),
            graph_revision=int(value.get("graphRevision", 0) or 0),
            definition_revision=int(value.get("definitionRevision", 0) or 0),
        )

    def as_dict(self) -> dict:
        return {
            "graphId": self.graph_id,
            "graphRevision": self.graph_revision,
            "definitionRevision": self.definition_revision,
        }

    def __str__(self) -> str:
        return (f"{self.graph_id} rev {self.graph_revision} "
                f"(definitions {self.definition_revision})")


@dataclass(frozen=True)
class Layer:
    """One graph layer (``graph.add_layer`` / project document layer)."""

    id: str
    name: str
    locked: bool = False

    def __str__(self) -> str:
        return self.id


@dataclass(frozen=True)
class Sample:
    """One embedded PCM16 WAV asset imported into the project."""

    asset_id: str
    name: str
    sample_rate: int
    channels: int
    duration_seconds: float
    frames: int = 0
    mime_type: str = "audio/wav"

    @classmethod
    def from_plain(cls, value: Mapping[str, Any]) -> "Sample":
        return cls(
            asset_id=str(value.get("assetId", "")),
            name=str(value.get("name", "")),
            sample_rate=int(value.get("sampleRate", 0) or 0),
            channels=int(value.get("channels", 0) or 0),
            duration_seconds=float(value.get("durationSeconds", 0.0) or 0.0),
            frames=int(value.get("frames", 0) or 0),
            mime_type=str(value.get("mimeType", "audio/wav")),
        )

    def as_binding(self) -> dict:
        return {
            "assetId": self.asset_id,
            "name": self.name,
            "sampleRate": self.sample_rate,
            "durationSeconds": self.duration_seconds,
            "channels": self.channels,
        }


@dataclass(frozen=True)
class SaveInfo:
    """The receipt returned by ``Project.save`` (revision actually written)."""

    path: Path
    bytes: int
    sha256: str
    revision: Revision

    @classmethod
    def from_plain(cls, value: Mapping[str, Any]) -> "SaveInfo":
        revision = value.get("revision")
        return cls(
            path=Path(str(value.get("path", ""))),
            bytes=int(value.get("bytes", 0) or 0),
            sha256=str(value.get("sha256", "")),
            revision=Revision.from_plain(revision if isinstance(revision, Mapping) else {}),
        )
