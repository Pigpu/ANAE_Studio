"""Offline render/preview/export orchestration for the Python SDK (M2.5-07).

The SDK renders through exactly the existing path: the authored document is
turned into an ``anae-native-plan/1`` prepared plan by
``anae_core.native_plan.build_native_plan`` (the same call the Core/Studio path
uses), then driven block-by-block through ``NativeEngine``. The render thread
only sees a prepared plan and preallocated buffers; the engine reports
``renderAllocations = 0``.

Nothing here parses a project file, holds the project state lock during a long
render, or mutates the workspace.
"""

from __future__ import annotations

import hashlib
import time
from array import array
from typing import Any, Callable, Dict, Mapping, Optional, Sequence

from anae_core import native_plan
from anae_core.errors import ERROR_CODES
from anae_core.native_binding import AneNativeError, NativeEngine

from .analysis import encode_wav_bytes
from .errors import internal_error, invalid_schema, sdk_failure

DEFAULT_SAMPLE_RATE = 48000
DEFAULT_BLOCK_FRAMES = 128
DEFAULT_CHANNELS = 1


def _normalise_plan_options(options: Mapping[str, Any]) -> dict:
    result: Dict[str, Any] = {}
    for key in ("durationSeconds", "frames", "sampleRate", "blockFrames", "channels",
                "seed", "limits", "sampleAssets"):
        if key in options and options[key] is not None:
            result[key] = options[key]
    return result


def build_plan(document: Mapping[str, Any], modules: Sequence[dict],
               options: Optional[Mapping[str, Any]] = None) -> dict:
    """Build an ``anae-native-plan/1`` plan from an authored document."""

    if not isinstance(document, Mapping):
        return invalid_schema("prepare_plan", "the authored document must be an object.")
    plan_options = _normalise_plan_options(options or {})
    plan_options["modules"] = modules
    return native_plan.build_native_plan(document, plan_options)


def _render_error(operation: str, error: BaseException) -> dict:
    if isinstance(error, AneNativeError):
        return error.as_result()
    if isinstance(error, FileNotFoundError):
        return sdk_failure(
            "INTERNAL",
            f"{operation} needs the native engine library; build it with "
            "`powershell -File packages/native-engine/build.ps1` or set "
            "ANAE_NATIVE_LIBRARY. (" + str(error) + ")",
        )
    if isinstance(error, OSError):
        return internal_error(operation, error)
    return internal_error(operation, error)


def render_plan(plan: Mapping[str, Any], library: Any, *,
                operation: str = "render",
                progress: Optional[Callable[[dict], None]] = None,
                cancel: Optional[Callable[[], bool]] = None) -> dict:
    """Render a prepared plan block-by-block and return interleaved PCM + stats."""

    started = time.monotonic()
    try:
        with NativeEngine(plan, library=library) as engine:
            info = engine.plan_info()
            sample_rate = int(info["sampleRate"])
            channels = int(info["channels"])
            block_frames = int(info["blockFrames"])
            total_frames = int(info["frames"])
            if total_frames < 0:
                total_frames = 0
            buffer = array("f", bytes(4 * block_frames * channels))
            samples = array("f")
            blocks = 0
            rendered = 0
            while rendered < total_frames:
                if cancel is not None and cancel():
                    return sdk_failure("CANCELLED", f"{operation} was cancelled.")
                count = min(block_frames, total_frames - rendered)
                engine.render(count, buffer)
                samples.extend(buffer[: count * channels])
                rendered += count
                blocks += 1
                if progress is not None:
                    progress({
                        "operation": operation,
                        "block": blocks,
                        "renderedFrames": rendered,
                        "totalFrames": total_frames,
                        "fraction": (rendered / total_frames) if total_frames else 1.0,
                    })
            stats = engine.stats()
            allocations = engine.render_allocations()
            total_frames = rendered
        elapsed_us = (time.monotonic() - started) * 1e6
        return {
            "ok": True,
            "value": {
                "sampleRate": sample_rate,
                "channels": channels,
                "blockFrames": block_frames,
                "frames": total_frames,
                "durationSeconds": total_frames / float(sample_rate) if sample_rate else 0.0,
                "samples": samples,
                "stats": stats,
                "renderAllocations": allocations,
                "blocks": blocks,
                "elapsedMicroseconds": round(elapsed_us, 3),
            },
        }
    except (AneNativeError, FileNotFoundError, OSError) as error:
        return _render_error(operation, error)


def wav_bytes_for_render(render: Mapping[str, Any]) -> bytes:
    """PCM16 WAV bytes for a render result (binding-exact rounding)."""

    return encode_wav_bytes(render["samples"], render["sampleRate"], render["channels"])


def wav_sha256(render: Mapping[str, Any]) -> str:
    return hashlib.sha256(wav_bytes_for_render(render)).hexdigest()
