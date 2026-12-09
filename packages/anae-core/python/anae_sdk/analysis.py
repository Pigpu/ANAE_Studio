"""PCM/WAV analysis for the Python SDK (M2.5-07).

The SDK's analysis entry is deliberately small and SDK-local: it reads the
rendered PCM (interleaved float32), returns objective readings and the PCM16 WAV
digest used for repeatability checks. It is not a port of the TypeScript
``analyzeGraphDuration``/``analyzeExportDuration`` helpers (those belong to the
Studio path); the plan render window is already fixed by the prepared plan.
"""

from __future__ import annotations

import hashlib
import math
import struct
from array import array
from typing import Any, Dict, List, Sequence

from .errors import invalid_schema, sdk_failure


def encode_wav_bytes(samples: Sequence[float], sample_rate: int, channels: int) -> bytes:
    """Encode PCM16 WAV with the runner/binding rounding rule (M2.5-06)."""

    from anae_core.native_binding import encode_pcm16_wav

    return encode_pcm16_wav(samples, sample_rate, channels)


def _interleaved_channels(samples: Sequence[float], channels: int) -> List[List[float]]:
    count = len(samples) // channels
    return [
        [float(samples[frame * channels + channel]) for frame in range(count)]
        for channel in range(channels)
    ]


def _channel_readings(channel: Sequence[float], sample_rate: int) -> Dict[str, Any]:
    count = len(channel)
    if count == 0:
        return {"peak": 0.0, "rms": 0.0, "peakDbfs": None, "dcOffset": 0.0,
                "zeroCrossings": 0, "frequencyEstimateHz": None}
    peak = max(abs(value) for value in channel)
    energy = math.fsum(value * value for value in channel)
    rms = math.sqrt(energy / count)
    mean = math.fsum(channel) / count
    crossings = 0
    previous = channel[0]
    if previous > 0.0:
        crossings += 1
    for value in channel[1:]:
        if previous <= 0.0 < value:
            crossings += 1
        previous = value
    duration = count / float(sample_rate)
    return {
        "peak": peak,
        "peakDbfs": (20.0 * math.log10(peak)) if peak > 0.0 else None,
        "rms": rms,
        "rmsDbfs": (20.0 * math.log10(rms)) if rms > 0.0 else None,
        "dcOffset": mean,
        "zeroCrossings": crossings,
        "frequencyEstimateHz": (crossings / duration) if duration > 0.0 else None,
    }


def analyze_samples(samples: Sequence[float], sample_rate: int, channels: int,
                    stats: Dict[str, Any] | None = None,
                    render_allocations: int | None = None,
                    wav_bytes: bytes | None = None) -> Dict[str, Any]:
    """Objective readings for rendered interleaved float32 PCM."""

    if not isinstance(sample_rate, int) or sample_rate <= 0:
        return invalid_schema("analyze", "sample rate must be a positive integer.")
    if not isinstance(channels, int) or channels <= 0:
        return invalid_schema("analyze", "channels must be a positive integer.")
    if len(samples) % channels != 0:
        return invalid_schema("analyze", "the PCM length is not a multiple of the channel count.")
    frames = len(samples) // channels
    readings = _channel_readings(samples, sample_rate)
    lanes = _interleaved_channels(samples, channels)
    per_channel = [_channel_readings(lane, sample_rate) for lane in lanes]
    wav = wav_bytes if wav_bytes is not None else encode_wav_bytes(samples, sample_rate, channels)
    return {
        "ok": True,
        "value": {
            "frames": frames,
            "channels": channels,
            "sampleRate": sample_rate,
            "durationSeconds": frames / float(sample_rate),
            "peak": readings["peak"],
            "peakDbfs": readings["peakDbfs"],
            "rms": readings["rms"],
            "rmsDbfs": readings["rmsDbfs"],
            "dcOffset": readings["dcOffset"],
            "zeroCrossings": readings["zeroCrossings"],
            "frequencyEstimateHz": readings["frequencyEstimateHz"],
            "channelsDetail": per_channel,
            "wavBytes": len(wav),
            "wavSha256": hashlib.sha256(wav).hexdigest(),
            "stats": stats,
            "renderAllocations": render_allocations,
        },
    }


# ---------------------------------------------------------------------------
# Minimal PCM16 WAV reader (analysis of exported/preview bytes)
# ---------------------------------------------------------------------------


def _read_wav_layout(data: bytes) -> dict:
    """Return ``{sampleRate, channels, pcm}`` for a PCM16 WAV, or a failure."""

    if not isinstance(data, (bytes, bytearray)) or len(data) < 44:
        return invalid_schema("analyze_pcm", "expected PCM16 WAV bytes.")
    try:
        if data[0:4] != b"RIFF" or data[8:12] != b"WAVE":
            return invalid_schema("analyze_pcm", "the bytes are not a RIFF/WAVE file.")
        offset = 12
        fmt = None
        pcm = None
        while offset + 8 <= len(data):
            chunk_id = bytes(data[offset:offset + 4])
            chunk_size = struct.unpack("<I", data[offset + 4:offset + 8])[0]
            body = offset + 8
            if chunk_id == b"fmt ":
                if chunk_size < 16:
                    return invalid_schema("analyze_pcm", "the fmt chunk is too short.")
                audio_format, channels, sample_rate = struct.unpack("<HHI", data[body:body + 8])
                bits = struct.unpack("<H", data[body + 14:body + 16])[0]
                fmt = (audio_format, channels, sample_rate, bits)
            elif chunk_id == b"data":
                pcm = data[body:body + chunk_size]
            offset = body + chunk_size + (chunk_size % 2)
        if fmt is None or pcm is None:
            return invalid_schema("analyze_pcm", "the WAV is missing its fmt or data chunk.")
        audio_format, channels, sample_rate, bits = fmt
        if audio_format != 1 or bits != 16:
            return invalid_schema("analyze_pcm", "only PCM16 WAV files are supported.")
        if channels not in (1, 2):
            return invalid_schema("analyze_pcm", "only mono or stereo WAV files are supported.")
        return {"ok": True, "value": {
            "sampleRate": sample_rate, "channels": channels,
            "pcm": bytes(pcm[: len(pcm) - (len(pcm) % 2)]),
        }}
    except (struct.error, ValueError, IndexError) as error:  # malformed bytes
        return sdk_failure("INVALID_SCHEMA", f"analyze_pcm: unreadable WAV ({error}).")


def decode_pcm16_samples(data: bytes) -> dict:
    """Decode PCM16 WAV bytes to interleaved float samples in [-1, 1)."""

    layout = _read_wav_layout(data)
    if not layout["ok"]:
        return layout
    channels = layout["value"]["channels"]
    pcm = layout["value"]["pcm"]
    samples = array("h")
    samples.frombytes(pcm)
    floats = [value / 32768.0 for value in samples]
    return {"ok": True, "value": {
        "sampleRate": layout["value"]["sampleRate"],
        "channels": channels,
        "frames": len(samples) // channels,
        "samples": floats,
    }}


def parse_pcm16_wav(data: bytes) -> dict:
    """Parse a mono/stereo PCM16 RIFF WAV; returns a public Result."""

    decoded = decode_pcm16_samples(data)
    if not decoded["ok"]:
        return decoded
    result = analyze_samples(decoded["value"]["samples"],
                             decoded["value"]["sampleRate"],
                             decoded["value"]["channels"],
                             wav_bytes=bytes(data))
    if not result["ok"]:
        return result
    result["value"]["pcm16Frames"] = decoded["value"]["frames"]
    return result
