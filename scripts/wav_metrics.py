"""PCM16 WAV parsing and render-quality metrics (M2.5-10k-02).

The parser walks the RIFF chunk list instead of assuming a 44-byte header, so a
LIST/fact/JUNK chunk before ``data`` (some encoders add one) is handled. The
metrics keep the old acceptance口径 (``abs(sample) >= 32767``) next to the
positive/negative full-scale split, because the previous report used that
number and the two must stay comparable.
"""

from __future__ import annotations

import hashlib
import math
import struct
from typing import Any, Dict, List, Mapping, Optional, Sequence

FULL_SCALE_POSITIVE = 32767
FULL_SCALE_NEGATIVE = -32768


class WavParseError(ValueError):
    """The bytes are not a readable PCM16 RIFF/WAVE file."""


def parse_wav(data: bytes) -> Dict[str, Any]:
    """Walk the RIFF chunks and return the fmt/data facts plus int16 samples."""

    if len(data) < 12 or data[0:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise WavParseError("not a RIFF/WAVE file")
    offset = 12
    fmt: Optional[Dict[str, Any]] = None
    data_bytes: Optional[bytes] = None
    chunks: List[str] = []
    while offset + 8 <= len(data):
        chunk_id = data[offset:offset + 4]
        size = struct.unpack_from("<I", data, offset + 4)[0]
        body = offset + 8
        if body + size > len(data):
            size = max(0, len(data) - body)
        chunks.append(chunk_id.decode("ascii", "replace"))
        if chunk_id == b"fmt " and size >= 16:
            audio_format, channels, sample_rate, _byte_rate, _align, bits = \
                struct.unpack_from("<HHIIHH", data, body)
            fmt = {"format": audio_format, "channels": channels,
                   "sampleRate": sample_rate, "bits": bits}
        elif chunk_id == b"data":
            data_bytes = data[body:body + size]
        offset = body + size + (size % 2)
    if fmt is None:
        raise WavParseError("missing fmt chunk")
    if data_bytes is None:
        raise WavParseError("missing data chunk")
    if fmt["format"] != 1 or fmt["bits"] != 16:
        raise WavParseError(f"expected PCM16, got format {fmt['format']} / {fmt['bits']} bits")
    if fmt["channels"] < 1 or fmt["channels"] > 8:
        raise WavParseError(f"unsupported channel count {fmt['channels']}")
    usable = len(data_bytes) - (len(data_bytes) % (2 * fmt["channels"]))
    count = usable // 2
    samples = list(struct.unpack_from(f"<{count}h", data_bytes, 0))
    frames = count // fmt["channels"]
    return {
        "sha256": hashlib.sha256(data).hexdigest(),
        "bytes": len(data),
        "chunks": chunks,
        "format": fmt["format"],
        "bits": fmt["bits"],
        "channels": fmt["channels"],
        "sampleRate": fmt["sampleRate"],
        "frames": frames,
        "sampleCount": count,
        "durationSeconds": round(frames / fmt["sampleRate"], 6),
        "samples": samples,
    }


def _longest_run(flags: Sequence[bool]) -> int:
    longest = 0
    current = 0
    for flag in flags:
        if flag:
            current += 1
            longest = max(longest, current)
        else:
            current = 0
    return longest


def int16_metrics(parsed: Mapping[str, Any]) -> Dict[str, Any]:
    """Metrics of the PCM16 samples, including the old ``abs >= 32767``口径."""

    samples: List[int] = list(parsed["samples"])
    channels = int(parsed["channels"])
    total = len(samples)
    if total == 0:
        return {"frames": int(parsed["frames"]), "channels": channels, "silent": True}
    peak = max(abs(value) for value in samples)
    positive_full = sum(1 for value in samples if value >= FULL_SCALE_POSITIVE)
    negative_full = sum(1 for value in samples if value == FULL_SCALE_NEGATIVE)
    abs_full_old = sum(1 for value in samples if abs(value) >= FULL_SCALE_POSITIVE)
    per_channel_runs = []
    per_channel_dc = []
    per_channel_rms = []
    for channel in range(channels):
        values = samples[channel::channels]
        per_channel_runs.append(_longest_run(
            [abs(value) >= FULL_SCALE_POSITIVE for value in values]))
        per_channel_dc.append(round(sum(values) / len(values) / 32768.0, 6))
        per_channel_rms.append(round(math.sqrt(
            sum((value / 32768.0) ** 2 for value in values) / len(values)), 6))
    overall_rms = math.sqrt(sum((value / 32768.0) ** 2 for value in samples) / total)
    silent = sum(1 for value in samples if abs(value) <= 1)
    return {
        "frames": int(parsed["frames"]),
        "channels": channels,
        "sampleRate": int(parsed["sampleRate"]),
        "durationSeconds": parsed["durationSeconds"],
        "samplePeak": peak,
        "positivePeak": max(samples),
        "negativePeak": min(samples),
        "positiveFullScaleSamples": positive_full,
        "negativeFullScaleSamples": negative_full,
        "fullScaleSamplesOldMetric": abs_full_old,
        "fullScaleRatioOldMetric": round(abs_full_old / total, 6),
        "longestFullScaleRun": _longest_run(
            [abs(value) >= FULL_SCALE_POSITIVE for value in samples]),
        "longestFullScaleRunPerChannel": per_channel_runs,
        "rms": round(overall_rms, 6),
        "rmsDbfs": round(20 * math.log10(overall_rms), 3) if overall_rms > 0 else None,
        "dcOffset": per_channel_dc,
        "channelRms": per_channel_rms,
        "silentRatio": round(silent / total, 6),
        "clippingOldMetric": abs_full_old > 0,
    }


def float_metrics(samples: Sequence[float], channels: int) -> Dict[str, Any]:
    """Metrics of the engine's float samples: headroom above 1.0 is visible."""

    finite = [value for value in samples if math.isfinite(value)]
    non_finite = len(samples) - len(finite)
    total = len(finite)
    if total == 0:
        return {"samples": len(samples), "nonFiniteSamples": non_finite}
    peak = max(abs(value) for value in finite)
    above_one = sum(1 for value in finite if abs(value) > 1.0)
    at_one = sum(1 for value in finite if abs(value) == 1.0)
    runs = []
    for channel in range(channels):
        values = finite[channel::channels]
        runs.append(_longest_run([abs(value) >= 1.0 for value in values]))
    return {
        "samples": len(samples),
        "nonFiniteSamples": non_finite,
        "samplePeak": round(peak, 6),
        "samplesAboveFullScale": above_one,
        "samplesAtFullScale": at_one,
        "longestFullScaleRun": max(runs) if runs else 0,
        "longestFullScaleRunPerChannel": runs,
        "dcOffset": [round(sum(finite[channel::channels]) / max(1, len(finite[channel::channels])), 6)
                     for channel in range(channels)],
    }


def validate_render(record: Mapping[str, Any], download: Mapping[str, Any],
                    rendered: Mapping[str, Any],
                    float_frames: int) -> Dict[str, Any]:
    """Check one project's audio evidence: window, channels, hash, determinism."""

    problems: List[str] = []
    options = record.get("options") or {}
    expected_frames = int(round(float(options.get("durationSeconds", 0)) * int(options.get("sampleRate", 0))))
    expected_channels = int(options.get("channels", 0))
    if download.get("frames") != expected_frames:
        problems.append(f"download frames {download.get('frames')} != expected {expected_frames}")
    if download.get("channels") != expected_channels:
        problems.append(f"download channels {download.get('channels')} != expected {expected_channels}")
    if rendered.get("frames") != expected_frames:
        problems.append(f"independent render frames {rendered.get('frames')} != expected {expected_frames}")
    if rendered.get("channels") != expected_channels:
        problems.append(f"independent render channels {rendered.get('channels')} != expected {expected_channels}")
    if download.get("sha256") != rendered.get("wavSha256"):
        problems.append("download sha256 != independent render sha256")
    if download.get("sha256") != (record.get("download") or {}).get("sha256"):
        problems.append("download sha256 != recorded download sha256")
    if download.get("sha256") != (record.get("studioEdited") or {}).get("wavSha256"):
        problems.append("download sha256 != Studio session render sha256")
    if float_frames != download.get("frames"):
        problems.append(f"float samples cover {float_frames} frames, WAV has {download.get('frames')}")
    return {"ok": not problems, "problems": problems,
            "expectedFrames": expected_frames, "expectedChannels": expected_channels}
