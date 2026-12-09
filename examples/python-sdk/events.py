"""Ordered, resumable event stream example for the ANAE Python SDK (M2.5-07).

Every successful mutation of a ``ProjectSession`` appends one SDK event
(``graph.committed`` for graph commands, ``project.committed`` for document
transactions) and render/export/analysis operations append execution events
(``render.started`` / ``render.completed`` / ``export.completed`` ...). This
example shows the single monotonic cursor that a Studio/FastAPI client (card 08)
resumes from with ``events(after_sequence=...)`` and ``event_stream(...)``.

Run from the migration worktree root:

    python -B examples/python-sdk/events.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "packages" / "anae-core" / "python"))

from anae_sdk import create_sdk, unwrap  # noqa: E402

OUT = Path(__file__).resolve().parent / "out"
WAV_PATH = OUT / "events.wav"
MODULE_CATALOG = ROOT / "tests" / "python-core" / "module-catalog.json"


def check(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def print_events(events: list) -> None:
    for event in events:
        revision = event["revision"]
        print(f"  #{event['sequence']:>2}  {event['type']:<18} "
              f"graphRevision={revision['graphRevision']} "
              f"definitionRevision={revision['definitionRevision']}")


def main() -> int:
    modules = json.loads(MODULE_CATALOG.read_text(encoding="utf-8"))
    OUT.mkdir(parents=True, exist_ok=True)

    print("== ANAE Python SDK / event stream ==")
    sdk = create_sdk(modules)
    session = unwrap(sdk.create_project("event-stream-example", seed=11))
    print("created        :", json.dumps(session.revision()))

    # -- graph command: one graph.committed event ----------------------
    print("\n[1/5] apply_operations -> graph.committed")
    unwrap(session.apply_operations(
        [
            {"type": "node.add", "node": {
                "id": "osc", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {"frequency": 330}}},
            {"type": "node.add", "node": {
                "id": "amp", "moduleId": "anae.gain", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {"gain": 0.3}}},
            {"type": "connection.add", "connection": {
                "id": "osc-amp",
                "from": {"nodeId": "osc", "portId": "audioOut"},
                "to": {"nodeId": "amp", "portId": "audioIn"}}},
            {"type": "output.set", "output": {"nodeId": "amp", "portId": "audioOut"}},
        ],
        command_id="events-build",
    ))

    # -- document transaction: one project.committed event -------------
    print("[2/5] commit_operations(metadata.set) -> project.committed")
    committed = unwrap(session.commit_operations(
        [{"type": "metadata.set", "nodeNames": {"osc": "Oscillator", "amp": "Gain"}}]))
    print("edit receipt   :", json.dumps(committed["receipt"]))

    # -- execution events ---------------------------------------------
    print("[3/5] render -> render.started + render.completed")
    render = unwrap(session.render(duration_seconds=0.1, sample_rate=48000,
                                   block_frames=128, channels=1, seed=11))
    print("render wav     :", render["wavSha256"], "frames:", render["frames"])

    exported = unwrap(session.export(WAV_PATH, duration_seconds=0.1, sample_rate=48000,
                                     block_frames=128, channels=1, seed=11))
    print("[4/5] export -> export.completed:", exported["sha256"])

    # -- full log ------------------------------------------------------
    full = unwrap(session.events())
    print("\n[5/5] events(after_sequence=0) -> the whole log")
    print_events(full["events"])
    print("lastSequence   :", full["lastSequence"])
    types = [event["type"] for event in full["events"]]
    check("project.created" in types, "create_project published project.created")
    check("graph.committed" in types, "apply_operations published graph.committed")
    check("project.committed" in types, "commit_operations published project.committed")
    check("render.started" in types and "render.completed" in types,
          "render published render.started + render.completed")
    check("export.completed" in types, "export published export.completed")
    sequences = [event["sequence"] for event in full["events"]]
    check(sequences == list(range(1, len(sequences) + 1)),
          "event sequences are monotonic and gap-free")

    # -- resumable cursor: only events after the cursor -----------------
    cursor = full["lastSequence"]
    unwrap(session.apply_operations(
        [{"type": "parameter.set", "nodeId": "amp", "parameterId": "gain", "value": 0.1}],
        command_id="events-resume"))
    resumed = unwrap(session.events(after_sequence=cursor))
    print("\nevents(after_sequence=%d) ->" % cursor)
    print_events(resumed["events"])
    check(len(resumed["events"]) == 1, "the cursor returns only events after it")
    check(resumed["events"][0]["sequence"] == cursor + 1,
          "the resumable cursor continues at the next sequence")
    check(resumed["events"][0]["type"] == "graph.committed",
          "the resumed event is the parameter edit")

    # -- live iterator --------------------------------------------------
    stream_cursor = unwrap(session.events())["lastSequence"]
    unwrap(session.apply_operations(
        [{"type": "parameter.set", "nodeId": "osc", "parameterId": "frequency", "value": 340}],
        command_id="events-stream"))
    streamed = list(session.event_stream(after_sequence=stream_cursor, timeout=0.25))
    print("\nevent_stream(after_sequence=%d) ->" % stream_cursor)
    print_events(streamed)
    check(len(streamed) == 1, "event_stream yields exactly the new event")
    check(streamed[0]["sequence"] == stream_cursor + 1, "event_stream starts after the cursor")

    render_event = next(event for event in full["events"]
                        if event["type"] == "render.completed")
    print("\nrender.completed payload:",
          json.dumps({key: render_event["payload"][key]
                      for key in ("frames", "durationSeconds", "wavBytes",
                                  "wavSha256", "renderAllocations")}))
    print("log size       :", len(unwrap(session.events())["events"]),
          "events, lastSequence:", session.last_sequence())
    sdk.close()
    print("\nevents: OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
