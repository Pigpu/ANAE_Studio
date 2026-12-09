"""Plain SoundGraph example for the ANAE Python SDK (M2.5-07).

One clean Python process:

1. creates an empty project through ``Sdk.create_project``;
2. builds the canonical ``sine -> gain -> output`` graph with one
   ``apply_operations`` call (two nodes, one connection, the output);
3. edits it again through ``apply_operations`` (``parameter.set`` gain 0.2 -> 0.5);
4. saves it under ``examples/python-sdk/out/``;
5. closes the ``Sdk`` and reopens the saved file with a *fresh* ``Sdk``;
6. renders it through the real native DLL, analyses the PCM and exports a WAV.

Run from the migration worktree root:

    python -B examples/python-sdk/plain-graph.py

Editing and project I/O do not need the native DLL; render/export do. The
default library path is ``work/m2-5-native-engine/build/anae-native.dll``
(see README.md for ``library_path`` / ``ANAE_NATIVE_LIBRARY``).
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "packages" / "anae-core" / "python"))

from anae_sdk import create_sdk, unwrap  # noqa: E402

OUT = Path(__file__).resolve().parent / "out"
PROJECT_PATH = OUT / "plain-graph.soundgraph.json"
WAV_PATH = OUT / "plain-graph.wav"
MODULE_CATALOG = ROOT / "tests" / "python-core" / "module-catalog.json"

DURATION_SECONDS = 0.25
SAMPLE_RATE = 48000
BLOCK_FRAMES = 128
CHANNELS = 1
SEED = 42


def check(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def main() -> int:
    modules = json.loads(MODULE_CATALOG.read_text(encoding="utf-8"))
    OUT.mkdir(parents=True, exist_ok=True)

    print("== ANAE Python SDK / plain graph ==")
    print("module catalog :", MODULE_CATALOG.relative_to(ROOT))
    print("registered     :", len(modules), "module definitions")
    print("output dir     :", OUT.relative_to(ROOT))

    sdk = create_sdk(modules)
    library = unwrap(sdk.native_library())  # lazy load: path + sha256 reading
    print("native library :", library["path"])
    print("native sha256  :", library["sha256"])

    # -- 1. create -----------------------------------------------------
    print("\n[1/5] create_project('plain-graph-example', seed=42)")
    session = unwrap(sdk.create_project("plain-graph-example", seed=SEED))
    created_revision = session.revision()
    print("revision       :", json.dumps(created_revision))
    check(created_revision["graphRevision"] == 0, "a new project starts at graphRevision 0")

    # -- 2. build through apply_operations -----------------------------
    print("\n[2/5] apply_operations: node.add x2, connection.add x1, output.set x1")
    built = unwrap(session.apply_operations(
        [
            {"type": "node.add", "node": {
                "id": "osc", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {"frequency": 220}}},
            {"type": "node.add", "node": {
                "id": "amp", "moduleId": "anae.gain", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {"gain": 0.2}}},
            {"type": "connection.add", "connection": {
                "id": "osc-amp",
                "from": {"nodeId": "osc", "portId": "audioOut"},
                "to": {"nodeId": "amp", "portId": "audioIn"}}},
            {"type": "output.set", "output": {"nodeId": "amp", "portId": "audioOut"}},
        ],
        command_id="plain-build",
    ))
    print("command result :", json.dumps({"commandId": "plain-build",
                                         "graphRevision": built["revision"],
                                         "nodes": len(built["nodes"]),
                                         "connections": len(built["connections"])}))
    print("revision       :", json.dumps(session.revision()))
    check(session.revision()["graphRevision"] == 1, "one command = one graph revision")

    # -- 3. parameter change through a second command ------------------
    print("\n[3/5] apply_operations: parameter.set amp.gain 0.2 -> 0.5")
    unwrap(session.apply_operations(
        [{"type": "parameter.set", "nodeId": "amp", "parameterId": "gain", "value": 0.5}],
        command_id="plain-gain",
    ))
    edited_revision = session.revision()
    print("revision       :", json.dumps(edited_revision))
    check(edited_revision["graphRevision"] == 2, "the second command is revision 2")

    # -- 4. save, close, reopen with a fresh Sdk ----------------------
    print("\n[4/5] save, close the Sdk, reopen the saved file with a fresh Sdk")
    saved = unwrap(session.save(PROJECT_PATH))
    print("saved file     :", saved["path"])
    print("file bytes     :", saved["bytes"])
    print("file sha256    :", saved["sha256"])
    sdk.close()

    sdk = create_sdk(modules)  # a fresh process-scoped Sdk, no shared session state
    reopened = unwrap(sdk.open_project(str(PROJECT_PATH)))
    reopened_revision = reopened.revision()
    print("reopened rev   :", json.dumps(reopened_revision))
    check(reopened_revision == edited_revision, "save/reopen preserves the composite revision")

    graph = reopened.read_graph()
    print("graph          :", json.dumps(graph, sort_keys=True))
    node_ids = [node["id"] for node in graph["nodes"]]
    check(node_ids == ["osc", "amp"], "reopened graph has the two nodes in order")
    check(graph["nodes"][0]["parameters"]["frequency"] == 220, "osc.frequency survived the save")
    check(graph["nodes"][1]["parameters"]["gain"] == 0.5, "amp.gain survived the save")
    check(len(graph["connections"]) == 1, "the osc -> amp connection survived the save")
    check(graph["output"] == {"nodeId": "amp", "portId": "audioOut"},
          "the graph output survived the save")

    # -- 5. render / analyse / export ---------------------------------
    print("\n[5/5] render + analyze + export through the native DLL")
    render = unwrap(reopened.render(
        duration_seconds=DURATION_SECONDS, sample_rate=SAMPLE_RATE,
        block_frames=BLOCK_FRAMES, channels=CHANNELS, seed=SEED))
    analysis = unwrap(reopened.analyze(render_result=render))
    exported = unwrap(reopened.export(
        WAV_PATH, duration_seconds=DURATION_SECONDS, sample_rate=SAMPLE_RATE,
        block_frames=BLOCK_FRAMES, channels=CHANNELS, seed=SEED))

    print("render frames  :", render["frames"], "duration(seconds):",
          round(render["durationSeconds"], 6))
    print("render blocks  :", render["blocks"], "allocations:", render["renderAllocations"])
    print("wav bytes      :", render["wavBytes"])
    print("wav sha256     :", render["wavSha256"])
    print("peak           :", analysis["peak"])
    print("rms            :", analysis["rms"])
    print("frequency(Hz)  :", analysis["frequencyEstimateHz"])
    print("export path    :", exported["path"])
    print("export bytes   :", exported["bytes"])
    print("export sha256  :", exported["sha256"])

    check(render["frames"] == int(DURATION_SECONDS * SAMPLE_RATE),
          "render covers exactly the requested 0.25 s at 48 kHz")
    check(render["renderAllocations"] == 0, "the native render path allocates 0 buffers")
    check(render["stats"]["nodes"] == 2.0, "engine stats report the two render nodes")
    check(render["stats"]["overBudget"] == 0.0, "no render block was over budget")
    check(abs(analysis["peak"] - 0.5) < 1e-6, "220 Hz sine at gain 0.5 renders a 0.5 peak")
    check(abs(analysis["frequencyEstimateHz"] - 220.0) < 1.0,
          "the zero-crossing frequency estimate is ~220 Hz")
    check(exported["sha256"] == render["wavSha256"],
          "export writes exactly the rendered WAV bytes")
    check(exported["bytes"] == render["wavBytes"], "export byte count matches the render")

    print("\nrevisions      : created", created_revision["graphRevision"],
          "-> built", built["revision"],
          "-> edited", edited_revision["graphRevision"],
          "-> reopened", reopened_revision["graphRevision"])
    print("graph          : osc(anae.sine 220 Hz) -> amp(anae.gain 0.5) -> output")
    print("wav sha256     :", exported["sha256"])
    print("peak           :", analysis["peak"])

    joined = unwrap(sdk.sessions())
    print("open sessions  :", [item["sessionId"] for item in joined])
    sdk.close()
    print("\nplain-graph: OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
