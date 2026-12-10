"""Small value objects shared by the :mod:`anae` script facade."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping, Optional

__all__ = ["Revision", "SaveInfo"]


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
