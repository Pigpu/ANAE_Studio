"""Render-quality analysis of the real Studio downloads (M2.5-10k-02).

The analysis now reads the WAV file the Studio actually exported, validates its
window (frames/channels) and SHA-256 against an independent render with the same
parameters, and only then computes metrics. Float and integer metrics therefore
describe the same audio.

Usage::

    .venv/Scripts/python.exe -B scripts/analyze-render-quality.py \
        --records work/m2-5-closeout/10k/three-entry \
        --downloads work/m2-5-closeout/10k/three-entry/browser/downloads \
        --out work/m2-5-closeout/10k/audio/quality.json
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path
from typing import Any, Dict, List, Mapping

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "packages" / "anae-core" / "python"))
sys.path.insert(0, str(ROOT / "scripts"))

import anae  # noqa: E402

import wav_metrics  # noqa: E402


def render_reading(path: Path, options: Mapping[str, Any]) -> Dict[str, Any]:
    """One independent render through the SDK with the recorded parameters."""

    project = anae.open(path)
    try:
        audio = project.render(
            duration_seconds=options["durationSeconds"],
            sample_rate=options["sampleRate"],
            channels=options["channels"],
            seed=options["seed"],
            block_frames=options["blockFrames"],
        )
        second = project.render(
            duration_seconds=options["durationSeconds"],
            sample_rate=options["sampleRate"],
            channels=options["channels"],
            seed=options["seed"],
            block_frames=options["blockFrames"],
        )
        samples = list(audio.samples)
        return {
            "wavSha256": audio.wav_sha256,
            "frames": audio.frames,
            "channels": audio.channels,
            "sampleCount": len(samples),
            "samples": samples,
            "deterministic": audio.wav_sha256 == second.wav_sha256,
            "secondSha256": second.wav_sha256,
        }
    finally:
        project.close()


def analyze_project(record_path: Path, downloads: Path) -> Dict[str, Any]:
    record = json.loads(record_path.read_text(encoding="utf-8"))
    name = record["name"]
    download_name = (record.get("download") or {}).get("path")
    if not download_name:
        raise AssertionError(f"{name}: the record has no download path")
    download_path = downloads / download_name
    if not download_path.is_file():
        raise AssertionError(f"{name}: download {download_path} is missing")
    raw = download_path.read_bytes()
    parsed = wav_metrics.parse_wav(raw)
    options = record["options"]
    saved_path = record_path.parent / "sessions" / "projects" / f"{name}.soundgraph.json"
    if not saved_path.is_file():
        raise AssertionError(f"{name}: saved project {saved_path} is missing")
    rendered = render_reading(saved_path, options)
    validation = wav_metrics.validate_render(record, parsed, rendered,
                                             len(rendered["samples"]) // rendered["channels"])
    int_metrics = wav_metrics.int16_metrics(parsed)
    float_stats = wav_metrics.float_metrics(rendered["samples"], rendered["channels"])
    return {
        "project": name,
        "download": {"file": download_name, "bytes": parsed["bytes"],
                     "sha256": parsed["sha256"], "chunks": parsed["chunks"]},
        "render": {"sha256": rendered["wavSha256"], "frames": rendered["frames"],
                   "channels": rendered["channels"], "deterministic": rendered["deterministic"]},
        "validation": validation,
        "int16": int_metrics,
        "float": float_stats,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--records", default="work/m2-5-closeout/10k/three-entry")
    parser.add_argument("--downloads",
                        default="work/m2-5-closeout/10k/three-entry/browser/downloads")
    parser.add_argument("--out", default="work/m2-5-closeout/10k/audio/quality.json")
    arguments = parser.parse_args()
    records_dir = (ROOT / arguments.records).resolve()
    downloads = (ROOT / arguments.downloads).resolve()
    out_path = (ROOT / arguments.out).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    rows: List[Dict[str, Any]] = []
    problems: List[str] = []
    for record_path in sorted(records_dir.glob("*.record.json")):
        try:
            row = analyze_project(record_path, downloads)
        except Exception as error:  # noqa: BLE001 - recorded per project
            problems.append(f"{record_path.name}: {type(error).__name__}: {error}")
            print(f"FAIL {record_path.name}: {error}")
            continue
        rows.append(row)
        if not row["validation"]["ok"]:
            problems.extend(f"{row['project']}: {problem}"
                            for problem in row["validation"]["problems"])
        print(json.dumps({
            "project": row["project"],
            "frames": row["int16"]["frames"],
            "channels": row["int16"]["channels"],
            "samplePeak": row["int16"]["samplePeak"],
            "positiveFullScale": row["int16"]["positiveFullScaleSamples"],
            "negativeFullScale": row["int16"]["negativeFullScaleSamples"],
            "oldMetric": row["int16"]["fullScaleSamplesOldMetric"],
            "longestRun": row["int16"]["longestFullScaleRun"],
            "rmsDbfs": row["int16"]["rmsDbfs"],
            "floatPeak": row["float"].get("samplePeak"),
            "floatAboveOne": row["float"].get("samplesAboveFullScale"),
            "nonFinite": row["float"].get("nonFiniteSamples"),
            "ok": row["validation"]["ok"],
        }, ensure_ascii=False))

    payload = {
        "projects": rows,
        "problems": problems,
        "ok": not problems and len(rows) > 0,
        "environment": {"python": sys.version.split()[0]},
    }
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"ok": payload["ok"], "projects": len(rows),
                      "problems": problems}, ensure_ascii=False))
    return 0 if payload["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
