"""Ordered session event log (M2.5-07, concurrency fixed in M2.5-07a).

Every successful mutation of a :class:`~anae_sdk.session.ProjectSession`
publishes exactly one record with a monotonically increasing ``sequence``; a
replayed command/edit publishes nothing. Graph commands reserve their revision
before the Core call (M2.5-07b): if an undo or document commit overlaps the
publication window it first publishes the authoritative Core receipt, so the
``graph.committed`` record is emitted exactly once and before the overlapping
event. Execution events (render/preview/export/plan export/sample import) use the
same envelope, so a FastAPI/Studio client (card 08) has one resumable cursor for
the whole project.

A read of ``ProjectSession.events(after_sequence)`` returns the event page and
its resumable cursor from one read: the cursor is the last event of the returned
page, or the requested cursor when the page is empty. It is never a separately
read "current sequence", so a commit that lands between two reads cannot be
skipped. The cursor is valid for the lifetime of the session (the log is
in-memory and not persisted across a service restart).

Envelope::

    {"sequence": 3,
     "type": <see the full list below>,
     "revision": {"graphId", "graphRevision", "definitionRevision"},
     "payload": {...}}

Event types actually emitted by M2.5-07: ``project.created``,
``project.opened``, ``project.diagnostics``, ``project.saved``,
``project.committed``, ``graph.committed``, ``graph.undone``,
``session.closed``, ``sample.imported``, ``plan.exported``,
``render.started``/``render.completed``, ``preview.started``/
``preview.completed``, ``export.completed``. ``started`` records are not
guaranteed to be followed by a terminal record (a failed or cancelled render
returns its failure without a ``*.completed`` event), and the stream is an
in-memory, non-persistent log: the cursor is valid for the lifetime of the
``ProjectSession`` only.

The payload of a ``graph.committed`` record is the accepted Core event verbatim
(``graphId``/``revision``/``commandId``/``operations``...; note its inner
``sequence`` is the Core's own fixed value 1, not this log's cursor); a
``project.committed`` record carries the workspace commit receipt. Both types
are SDK-local envelopes around existing Core/workspace values: no JSON Schema or
TypeScript contract type is added in M2.5-07.
"""

from __future__ import annotations

import copy
import threading
from typing import Any, Callable, Dict, Iterator, List, Optional


class EventLog:
    """A bounded-by-caller ordered log; each session owns one instance."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._events: List[Dict[str, Any]] = []
        self._sequence = 0

    def append(self, event_type: str, revision: Dict[str, Any], payload: Any) -> Dict[str, Any]:
        with self._lock:
            self._sequence += 1
            record = {
                "sequence": self._sequence,
                "type": str(event_type),
                "revision": copy.deepcopy(revision),
                "payload": copy.deepcopy(payload),
            }
            self._events.append(record)
            return copy.deepcopy(record)

    def since(self, after_sequence: int = 0) -> List[Dict[str, Any]]:
        with self._lock:
            if not isinstance(after_sequence, int) or isinstance(after_sequence, bool):
                after_sequence = 0
            return copy.deepcopy(
                [event for event in self._events if event["sequence"] > after_sequence]
            )

    @property
    def last_sequence(self) -> int:
        with self._lock:
            return self._sequence

    def clear(self) -> None:
        with self._lock:
            self._events.clear()
            self._sequence = 0

    def stream(self, after_sequence: int = 0, timeout: Optional[float] = None,
               poll_interval: float = 0.01,
               stop: Optional[Callable[[], bool]] = None) -> Iterator[Dict[str, Any]]:
        """Yield events after a cursor; a simple in-process iterator.

        ``timeout`` bounds the whole iteration (``None`` waits forever); ``stop``
        is polled so a server can close the stream on shutdown.
        """

        import time

        cursor = after_sequence if isinstance(after_sequence, int) else 0
        deadline = None if timeout is None else time.monotonic() + max(0.0, float(timeout))
        while True:
            pending = self.since(cursor)
            for event in pending:
                cursor = event["sequence"]
                yield event
            if stop is not None and stop():
                return
            if deadline is not None and time.monotonic() >= deadline:
                return
            if not pending:
                time.sleep(max(0.001, float(poll_interval)))
