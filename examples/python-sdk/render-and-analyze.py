"""Render, analyse and WAV round-trip example for the ANAE Python SDK (M2.5-07).

One clean Python process:

1. creates a short project through the public SDK (sine 440 Hz -> gain 0.25 ->
   output) and applies the graph in one ``apply_operations`` command;
2. renders 0.5 s through the real native DLL with a ``progress`` callback,
   showing that the callback is called once per engine block and ends at
   fraction 1.0;
3. runs ``analyze`` on the render result and prints objective readings: peak,
   RMS, zero-crossing frequency estimate and the PCM16 WAV digest;
4. exports the WAV under ``examples/python-sdk/out/`` and runs ``analyze_pcm`` on
   the exported bytes, showing the WAV round-trip readings and the same sha256.

Run from the migration worktree root:

    python -B examples/python-sdk/render-and-analyze.py
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "packages" / "anae-core" / "python"))

from anae_sdk import create_sdk, unwrap  # noqa: E402

OUT = Path(__file__).resolve().parent / "out"
WAV_PATH = OUT / "render-and-analyze.wav"
MODULE_CATALOG = ROOT / "tests" / "python-core" / "module-catalog.json"

DURATION_SECONDS = 0.5
SAMPLE_RATE = 48000
BLOCK_FRAMES = 128
CHANNELS = 1
SEED = 7
FREQUENCY_HZ = 440
GAIN = 0.25


def check(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def main() -> int:
    modules = json.loads(MODULE_CATALOG.read_text(encoding="utf-8"))
    OUT.mkdir(parents=True, exist_ok=True)

    print("== ANAE Python SDK / render + analyze + WAV round trip ==")
    sdk = create_sdk(modules)
    library = unwrap(sdk.native_library())
    print("native library :", library["path"])
    print("native sha256  :", library["sha256"])

    print("\n[1/5] create a 0.5 s sine -> gain -> output project")
    session = unwrap(sdk.create_project("render-and-analyze", seed=SEED))
    unwrap(session.apply_operations(
        [
            {"type": "node.add", "node": {
                "id": "osc", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {"frequency": FREQUENCY_HZ}}},
            {"type": "node.add", "node": {
                "id": "amp", "moduleId": "anae.gain", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {"gain": GAIN}}},
            {"type": "connection.add", "connection": {
                "id": "osc-amp",
                "from": {"nodeId": "osc", "portId": "audioOut"},
                "to": {"nodeId": "amp", "portId": "audioIn"}}},
            {"type": "output.set", "output": {"nodeId": "amp", "portId": "audioOut"}},
        ],
        command_id="analysis-build",
    ))
    print("revision       :", json.dumps(session.revision()))

    # -- 2. render with a progress callback ---------------------------
    print("\n[2/5] render with a progress callback")
    progress: list = []
    render = unwrap(session.render(
        duration_seconds=DURATION_SECONDS, sample_rate=SAMPLE_RATE,
        block_frames=BLOCK_FRAMES, channels=CHANNELS, seed=SEED,
        progress=progress.append,
    ))
    print("frames         :", render["frames"])
    print("blocks         :", render["blocks"], "progress callbacks:", len(progress))
    print("first callback :", json.dumps(progress[0]))
    print("last callback  :", json.dumps(progress[-1]))
    print("renderTime(us) :", render["elapsedMicroseconds"],
          "allocations:", render["renderAllocations"])
    check(len(progress) == render["blocks"],
          "the progress callback fires once per rendered block")
    check(progress[-1]["renderedFrames"] == render["frames"],
          "the last callback reports every rendered frame")
    check(progress[-1]["fraction"] == 1.0, "the last callback reports fraction 1.0")
    check(render["renderAllocations"] == 0, "the native render path allocates 0 buffers")

    # -- 3. analyze the render result ---------------------------------
    print("\n[3/5] analyze() the render result")
    analysis = unwrap(session.analyze(render_result=render))
    print("peak           :", analysis["peak"])
    print("peakDbfs       :", round(analysis["peakDbfs"], 6))
    print("rms            :", analysis["rms"])
    print("frequency(Hz)  :", analysis["frequencyEstimateHz"])
    print("zeroCrossings  :", analysis["zeroCrossings"], "dcOffset:", analysis["dcOffset"])
    print("wav sha256     :", analysis["wavSha256"])
    check(abs(analysis["peak"] - GAIN) < 1e-6,
          "a 440 Hz sine at gain 0.25 has a 0.25 peak")
    check(abs(analysis["frequencyEstimateHz"] - FREQUENCY_HZ) < 1.0,
          "the zero-crossing estimate recovers 440 Hz")
    expected_rms = GAIN / math.sqrt(2.0)
    check(abs(analysis["rms"] - expected_rms) < 0.01,
          "RMS is close to amplitude/sqrt(2)")
    check(analysis["wavSha256"] == render["wavSha256"],
          "analyze() reports the same WAV digest as render()")

    # -- 4. export the WAV --------------------------------------------
    print("\n[4/5] export() the WAV")
    exported = unwrap(session.export(
        WAV_PATH, duration_seconds=DURATION_SECONDS, sample_rate=SAMPLE_RATE,
        block_frames=BLOCK_FRAMES, channels=CHANNELS, seed=SEED))
    print("export path    :", exported["path"])
    print("export bytes   :", exported["bytes"])
    print("export sha256  :", exported["sha256"])
    check(exported["sha256"] == render["wavSha256"],
          "export writes exactly the rendered WAV bytes")
    check(exported["bytes"] == render["wavBytes"], "export byte count matches the render")
    check(WAV_PATH.is_file(), "the exported WAV exists on disk")

    # -- 5. analyze_pcm on the exported bytes -------------------------
    print("\n[5/5] analyze_pcm() the exported WAV bytes")
    exported_bytes = WAV_PATH.read_bytes()
    parsed = unwrap(session.analyze_pcm(exported_bytes))
    print("frames         :", parsed["frames"], "pcm16Frames:", parsed["pcm16Frames"])
    print("sampleRate     :", parsed["sampleRate"], "channels:", parsed["channels"])
    print("peak           :", parsed["peak"])
    print("rms            :", parsed["rms"])
    print("frequency(Hz)  :", parsed["frequencyEstimateHz"])
    print("wav sha256     :", parsed["wavSha256"])
    check(parsed["wavSha256"] == exported["sha256"],
          "analyze_pcm() reports the same digest as export()")
    check(parsed["frames"] == render["frames"], "the WAV round trip keeps every frame")
    check(parsed["sampleRate"] == SAMPLE_RATE and parsed["channels"] == CHANNELS,
          "the WAV round trip keeps the sample rate and channel count")
    check(abs(parsed["peak"] - GAIN) < 1e-3,
          "PCM16 quantisation keeps the peak within one LSB-scale tolerance")
    check(abs(parsed["frequencyEstimateHz"] - FREQUENCY_HZ) < 1.0,
          "the exported WAV still estimates 440 Hz")

    print("\nreadings       : peak", analysis["peak"], "rms", round(analysis["rms"], 6),
          "freq", analysis["frequencyEstimateHz"])
    print("wav sha256     :", exported["sha256"])
    sdk.close()
    print("\nrender-and-analyze: OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
