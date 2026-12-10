"""Ordered session events exposed by the :mod:`anae` script facade.

The log underneath is the accepted ``anae_sdk.ProjectSession`` event stream
(``sequence/type/revision/payload`` envelopes, in-memory for the session). This
module only turns the records into small read-only values and exposes a
resumable iterator.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Iterator, List, Mapping, Optional

from .models import Revision

__all__ = ["Event", "EventStream"]


@dataclass(frozen=True)
class Event:
    """One session/execution event (same envelope as the SDK/HTTP contract)."""

    sequence: int
    type: str
    revision: Revision
    payload: Mapping[str, Any]

    @classmethod
    def from_plain(cls, value: Mapping[str, Any]) -> "Event":
        revision = value.get("revision")
        payload = value.get("payload")
        return cls(
            sequence=int(value.get("sequence", 0) or 0),
            type=str(value.get("type", "")),
            revision=Revision.from_plain(revision if isinstance(revision, Mapping) else {}),
            payload=dict(payload) if isinstance(payload, Mapping) else {"value": payload},
        )


class EventStream:
    """Resumable event page + follow iterator for one open project."""

    def __init__(self, session: Any) -> None:
        self._session = session
        self._cursor = 0

    @property
    def last_sequence(self) -> int:
        return int(self._session.last_sequence())

    def read(self, after_sequence: Optional[int] = None) -> List[Event]:
        cursor = self._cursor if after_sequence is None else int(after_sequence)
        page = self._session.events(cursor)
        if not page.get("ok"):
            from .errors import error_from_result

            raise error_from_result(page)
        value = page.get("value") or {}
        events = [Event.from_plain(record) for record in value.get("events") or []]
        last = value.get("lastSequence")
        self._cursor = int(last) if isinstance(last, int) else cursor
        return events

    def __iter__(self) -> Iterator[Event]:
        return iter(self.read(0))

    def follow(self, after_sequence: Optional[int] = None,
               timeout: Optional[float] = None) -> Iterator[Event]:
        """Yield events from the cursor; blocks until ``timeout`` (None = forever)."""

        cursor = self._cursor if after_sequence is None else int(after_sequence)
        for record in self._session.event_stream(after_sequence=cursor, timeout=timeout):
            event = Event.from_plain(record)
            self._cursor = event.sequence
            yield event
