"""Render-quality analysis for the seven acceptance projects (M2.5-10i)."""

from __future__ import annotations

import argparse
import json
import math
import struct
import sys
from pathlib import Path
from typing import Any, Dict, List

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "packages" / "anae-core" / "python"))

import anae  # noqa: E402


def analyze_samples(samples: List[float], channels: int, sample_rate: int) -> Dict[str, Any]:
    total = len(samples)
    if total == 0:
        return {"frames": 0, "channels": channels, "silent": True}
    finite = [value for value in samples if math.isfinite(value)]
    non_finite = total - len(finite)
    peak = max(abs(value) for value in finite) if finite else 0.0
    full_scale = sum(1 for value in finite if abs(value) >= 1.0)
    longest_run = 0
    current_run = 0
    for value in finite:
        if abs(value) >= 1.0:
            current_run += 1
            longest_run = max(longest_run, current_run)
        else:
            current_run = 0
    frames = total // channels
    dc = []
    rms_channels = []
    for channel in range(channels):
        values = finite[channel::channels]
        dc.append(round(sum(values) / len(values), 6) if values else 0.0)
        rms_channels.append(round(math.sqrt(sum(value * value for value in values) / len(values)), 6)
                          if values else 0.0)
    rms = math.sqrt(sum(value * value for value in finite) / len(finite)) if finite else 0.0
    silent = sum(1 for value in finite if abs(value) <= 1e-5)
    return {
        "frames": frames,
        "channels": channels,
        "sampleRate": sample_rate,
        "samplePeak": round(peak, 6),
        "fullScaleSamples": full_scale,
        "clipRatio": round(full_scale / total, 6),
        "longestFullScaleRun": longest_run,
        "rms": round(rms, 6),
        "rmsDbfs": round(20 * math.log10(rms), 3) if rms > 0 else None,
        "dcOffset": dc,
        "channelRms": rms_channels,
        "silentRatio": round(silent / total, 6),
        "nonFiniteSamples": non_finite,
        "clipping": peak >= 1.0,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--projects", default="work/m2-5-closeout/10i/three-entry/sessions/projects")
    parser.add_argument("--out", default="work/m2-5-closeout/10i/audio/quality.json")
    arguments = parser.parse_args()
    projects_dir = (ROOT / arguments.projects).resolve()
    out_path = (ROOT / arguments.out).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    rows: List[Dict[str, Any]] = []
    for path in sorted(projects_dir.glob("*.soundgraph.json")):
        project = anae.open(path)
        try:
            graph = project.session.read_graph()
            stereo = any(node.get("moduleId") == "anae.pan" for node in graph.get("nodes", []))
            options = {
                "duration": 0.5 if stereo else 0.25,
                "sample_rate": 48000,
                "channels": 2 if stereo else 1,
                "seed": graph.get("seed", 42),
                "block_frames": 128,
            }
            first = project.render(**options)
            second = project.render(**options)
            metrics = analyze_samples(list(first.samples), options["channels"], options["sample_rate"])
            raw = project.session.render(**options)
            wav_bytes = raw["value"]["wav"] if raw.get("ok") else b""
            if wav_bytes:
                count = (len(wav_bytes) - 44) // 2
                ints = struct.unpack_from(f"<{count}h", wav_bytes, 44)
                metrics["wavAbsPeak"] = max(abs(value) for value in ints)
                metrics["wavFullScaleSamples"] = sum(1 for value in ints if abs(value) >= 32767)
                metrics["wavNegativeFullScale"] = sum(1 for value in ints if value == -32768)
            row = {
                "project": path.stem.replace(".soundgraph", ""),
                "file": str(path.relative_to(ROOT)),
                "deterministic": first.wav_sha256 == second.wav_sha256,
                "wavSha256": first.wav_sha256,
                "stats": dict(first.stats or {}),
                **metrics,
            }
            rows.append(row)
            print(json.dumps({key: row[key] for key in (
                "project", "frames", "channels", "samplePeak", "fullScaleSamples",
                "longestFullScaleRun", "rmsDbfs", "dcOffset", "clipping",
                "wavAbsPeak", "wavFullScaleSamples", "deterministic")},
                ensure_ascii=False))
        finally:
            project.close()

    payload = {"projects": rows,
               "fullScaleProjects": [row["project"] for row in rows if row.get("clipping")],
               "ok": all(row.get("deterministic") for row in rows)}
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return 0 if payload["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
