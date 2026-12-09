"""Subgraph + public parameter + embedded sample example (M2.5-07).

Opens the accepted handoff fixture
``tests/fixtures/handoff/v4-pilot.soundgraph.json`` 鈥?a real v4 project with a
subgraph definition, public parameters on two call nodes and an embedded PCM16
WAV sample 鈥?and drives it through the public Python SDK:

1. open the fixture and read ``revision()``, ``definitions()``, ``samples()``
   (and the declared sample bindings / asset payload);
2. render the unmodified project (baseline WAV digest);
3. append a gate after the mix and add two timeline ``trigger`` events that open
   and close it (``timeline.add`` on event input ports);
4. change the public parameter ``pulse-a.pitchHz`` 550 -> 660 through the
   accepted route for a subgraph call parameter: a ``graph.apply`` command with
   ``parameter.set`` targeting the call node;
5. save the project, close the ``Sdk`` and reopen the saved file with a fresh
   ``Sdk``; render and export the WAV again.

The document transaction route does *not* accept ``parameter.set`` (the Core
rejects it with ``UNSUPPORTED_CAPABILITY``); the graph command route below is the
accepted one. Timeline ``parameter.set`` is likewise rejected by the accepted
graph rules 鈥?use envelopes for automation and trigger events for events.

Run from the migration worktree root:

    python -B examples/python-sdk/subgraph-sample-project.py

Readings are reproducible for a given native DLL build (renders are seeded and
deterministic). The script asserts relations between runs, not hard-coded
digests; README.md records the digests observed for the delivered build.
"""

from __future__ import annotations

import base64
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "packages" / "anae-core" / "python"))

from anae_sdk import create_sdk, unwrap  # noqa: E402

OUT = Path(__file__).resolve().parent / "out"
PROJECT_PATH = OUT / "subgraph-sample-project.soundgraph.json"
WAV_PATH = OUT / "subgraph-sample-project.wav"
MODULE_CATALOG = ROOT / "tests" / "python-core" / "module-catalog.json"
FIXTURE = ROOT / "tests" / "fixtures" / "handoff" / "v4-pilot.soundgraph.json"

DURATION_SECONDS = 0.5
SAMPLE_RATE = 48000
BLOCK_FRAMES = 128
CHANNELS = 2  # the fixture reference WAV is 48 kHz stereo


def check(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def render_options(seed: int) -> dict:
    return {
        "duration_seconds": DURATION_SECONDS,
        "sample_rate": SAMPLE_RATE,
        "block_frames": BLOCK_FRAMES,
        "channels": CHANNELS,
        "seed": seed,
    }


def main() -> int:
    modules = json.loads(MODULE_CATALOG.read_text(encoding="utf-8"))
    OUT.mkdir(parents=True, exist_ok=True)

    print("== ANAE Python SDK / subgraph + public parameter + embedded sample ==")
    print("fixture        :", FIXTURE.relative_to(ROOT))

    sdk = create_sdk(modules)
    library = unwrap(sdk.native_library())
    print("native library :", library["path"])
    print("native sha256  :", library["sha256"])

    # -- 1. open and inspect -------------------------------------------
    print("\n[1/6] open the v4-pilot fixture and read its public facts")
    session = unwrap(sdk.open_project(str(FIXTURE)))
    opened_revision = session.revision()
    graph = session.read_graph()
    seed = graph["seed"]
    print("revision       :", json.dumps(opened_revision))
    print("graphId        :", graph["graphId"], "seed:", seed)
    print("nodes          :", [node["id"] for node in graph["nodes"]])
    print("output         :", json.dumps(graph["output"]))

    diagnostics = unwrap(session.diagnostics())["diagnostics"]
    print("diagnostics    :", json.dumps(diagnostics))
    check(diagnostics == [], "the accepted fixture opens without diagnostics")

    definitions = session.definitions()
    print("definitions    :", len(definitions))
    for definition in definitions:
        public = definition.get("parameters") or definition.get("publicParameters") or []
        print("  definition   :", f"{definition.get('id')}@{definition.get('version')}")
        for parameter in public:
            print("    parameter  :", parameter.get("id"),
                  "unit:", parameter.get("unit"),
                  "min:", parameter.get("minimum"),
                  "max:", parameter.get("maximum"),
                  "default:", parameter.get("default"),
                  "targets:", parameter.get("targets"))
    check(len(definitions) == 1, "the fixture carries one subgraph definition")

    samples = unwrap(session.samples())
    assets = session.assets()
    bindings = session.metadata().get("sampleBindings", {})

    def sample_summary(asset: dict) -> dict:
        channels = asset.get("channels")
        return {
            "assetId": asset.get("assetId"),
            "name": asset.get("name"),
            "mimeType": asset.get("mimeType"),
            "bytes": asset.get("bytes"),
            "sampleRate": asset.get("sampleRate"),
            "durationSeconds": asset.get("durationSeconds"),
            "channels": len(channels) if isinstance(channels, list) else channels,
            "handle": asset.get("handle"),
        }

    print("samples()      :", json.dumps({
        "assets": [sample_summary(asset) for asset in samples["assets"]],
        "sampleBindings": list(samples["sampleBindings"]),
    }))
    print("declared assets:", [
        {"assetId": asset["assetId"], "name": asset.get("name"),
         "mimeType": asset.get("mimeType"),
         "base64Chars": len(asset.get("bytes") or "")}
        for asset in assets])
    print("sample bindings:", json.dumps(bindings))
    check(bindings, "the fixture binds the embedded sample to sample-main")
    check(samples["assets"], "samples() lists the embedded asset")
    check(samples["assets"][0]["sampleRate"] == 48000,
          "samples() reports the embedded sample rate")
    declared_asset = assets[0]
    embedded_audio = unwrap(session.sample_audio(declared_asset["assetId"]))
    print("sample_audio   :", json.dumps({
        "assetId": embedded_audio["assetId"][:12] + "...",
        "sampleRate": embedded_audio["sampleRate"],
        "channels": embedded_audio["channels"],
        "frames": embedded_audio["frames"],
        "decodedBytes": len(base64.b64decode(declared_asset["bytes"])),
    }))
    check(embedded_audio["frames"] > 0, "the embedded PCM16 asset decodes to frames")

    print("timeline       :", json.dumps(graph["timeline"]))
    check(graph["timeline"] == [], "the fixture has no timeline events yet")

    # -- 2. baseline render --------------------------------------------
    print("\n[2/6] render the unmodified fixture")
    before = unwrap(session.render(**render_options(seed)))
    before_analysis = unwrap(session.analyze(render_result=before))
    print("wav sha256     :", before["wavSha256"])
    print("frames         :", before["frames"], "allocations:", before["renderAllocations"])
    print("peak/rms/freq  :", before_analysis["peak"], "/",
          round(before_analysis["rms"], 6), "/", before_analysis["frequencyEstimateHz"])

    # -- 3. gate + timeline events -------------------------------------
    print("\n[3/6] add a gate after the mix and two timeline trigger events")
    gate = unwrap(session.apply_operations(
        [
            {"type": "node.add", "node": {
                "id": "gate-main", "moduleId": "anae.gate", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {}}},
            {"type": "connection.add", "connection": {
                "id": "mix-gate",
                "from": {"nodeId": "mix", "portId": "audioOut"},
                "to": {"nodeId": "gate-main", "portId": "audioIn"}}},
            {"type": "output.set", "output": {"nodeId": "gate-main", "portId": "audioOut"}},
            {"type": "timeline.add", "event": {
                "id": "gate-open", "type": "trigger", "timeSeconds": 0.05,
                "target": {"nodeId": "gate-main", "portId": "open"}}},
            {"type": "timeline.add", "event": {
                "id": "gate-close", "type": "trigger", "timeSeconds": 0.30,
                "target": {"nodeId": "gate-main", "portId": "close"}}},
        ],
        command_id="subgraph-gate",
    ))
    gate_revision = session.revision()
    print("revision       :", json.dumps(gate_revision))
    print("timeline       :", json.dumps(session.read_graph()["timeline"]))
    check(gate["revision"] == gate_revision["graphRevision"],
          "the gate command returned the new graph revision")
    check(len(session.read_graph()["timeline"]) == 2, "two trigger events were added")

    gated = unwrap(session.render(**render_options(seed)))
    gated_analysis = unwrap(session.analyze(render_result=gated))
    print("wav sha256     :", gated["wavSha256"])
    print("peak/rms/freq  :", gated_analysis["peak"], "/",
          round(gated_analysis["rms"], 6), "/", gated_analysis["frequencyEstimateHz"])

    # -- 4. public parameter change on the call node -------------------
    print("\n[4/6] parameter.set pulse-a.pitchHz 550 -> 660 (graph.apply route)")
    pulse_a = next(node for node in session.read_graph()["nodes"] if node["id"] == "pulse-a")
    print("before         :", "pulse-a parameters =", json.dumps(pulse_a["parameters"]))
    check(pulse_a["parameters"]["pitchHz"] == 550, "the fixture starts at pitchHz 550")

    unwrap(session.apply_operations(
        [{"type": "parameter.set", "nodeId": "pulse-a",
          "parameterId": "pitchHz", "value": 660}],
        command_id="subgraph-pitch",
    ))
    pitch_revision = session.revision()
    pulse_a = next(node for node in session.read_graph()["nodes"] if node["id"] == "pulse-a")
    print("after          :", "pulse-a parameters =", json.dumps(pulse_a["parameters"]))
    print("revision       :", json.dumps(pitch_revision))
    check(pulse_a["parameters"]["pitchHz"] == 660, "the public parameter change committed")

    after = unwrap(session.render(**render_options(seed)))
    after_analysis = unwrap(session.analyze(render_result=after))
    print("wav sha256     :", after["wavSha256"])
    print("peak/rms/freq  :", after_analysis["peak"], "/",
          round(after_analysis["rms"], 6), "/", after_analysis["frequencyEstimateHz"])
    check(after["wavSha256"] != before["wavSha256"], "the gate/trigger timeline changed the audio")
    check(after["wavSha256"] != gated["wavSha256"], "the pitchHz edit changed the audio")

    # -- 5. save ---------------------------------------
    print("\n[5/6] save, close the Sdk, reopen the saved project with a fresh Sdk")
    saved = unwrap(session.save(PROJECT_PATH))
    print("saved file     :", saved["path"])
    print("file bytes     :", saved["bytes"])
    print("file sha256    :", saved["sha256"])
    revision_before_save = session.revision()
    sdk.close()

    sdk = create_sdk(modules)
    reopened = unwrap(sdk.open_project(str(PROJECT_PATH)))
    reopened_revision = reopened.revision()
    print("reopened rev   :", json.dumps(reopened_revision))
    check(reopened_revision == revision_before_save,
          "save/reopen preserves the composite revision")

    reopened_graph = reopened.read_graph()
    check(len(reopened.definitions()) == len(definitions),
          "the subgraph definition survived the save")
    check(len(reopened.read_graph()["timeline"]) == 2,
          "the two timeline events survived the save")
    reopened_pulse_a = next(node for node in reopened_graph["nodes"] if node["id"] == "pulse-a")
    check(reopened_pulse_a["parameters"]["pitchHz"] == 660,
          "the changed public parameter survived the save")
    check(len(reopened.assets()) == len(assets), "the embedded sample survived the save")

    # -- 6. rerender + export after reopen -----------------------------
    print("\n[6/6] render and export the reopened project")
    reopened_render = unwrap(reopened.render(**render_options(seed)))
    reopened_analysis = unwrap(reopened.analyze(render_result=reopened_render))
    exported = unwrap(reopened.export(WAV_PATH, **render_options(seed)))
    print("reopened wav   :", reopened_render["wavSha256"])
    print("reopened peak  :", reopened_analysis["peak"],
          "rms:", round(reopened_analysis["rms"], 6),
          "freq:", reopened_analysis["frequencyEstimateHz"])
    print("export path    :", exported["path"])
    print("export bytes   :", exported["bytes"])
    print("export sha256  :", exported["sha256"])
    check(reopened_render["wavSha256"] == after["wavSha256"],
          "the reopened project renders the same WAV as before the save")
    check(exported["sha256"] == reopened_render["wavSha256"],
          "export writes exactly the rendered WAV bytes")
    check(reopened_render["renderAllocations"] == 0,
          "the native render path allocates 0 buffers")

    print("\nrevisions      : opened", opened_revision["graphRevision"],
          "-> gate+timeline", gate_revision["graphRevision"],
          "-> pitchHz", pitch_revision["graphRevision"],
          "-> reopened", reopened_revision["graphRevision"])
    print("wav before     :", before["wavSha256"])
    print("wav after gate :", gated["wavSha256"])
    print("wav after pitch:", after["wavSha256"])
    print("wav exported   :", exported["sha256"])
    print("peak           :", after_analysis["peak"])
    sdk.close()
    print("\nsubgraph-sample-project: OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
