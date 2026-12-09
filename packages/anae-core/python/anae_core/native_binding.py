"""Thin Python binding for the ANAE native engine (M2.5-06).

The binding loads the Windows shared library built from
``packages/native-engine/`` and drives the C ABI declared in
``packages/native-engine/include/anae_native.h``. It is a transport only: the
plan comes from the Python Core (``anae_core.native_plan``), the C++ engine
renders the PCM, and Python never runs inside the audio callback.

Boundaries this module keeps:

* **Control side** — creating an engine from a plan, publishing a replacement
  plan and destroying the engine. These may allocate and parse.
* **Render side** — :meth:`NativeEngine.render` writes into a caller-supplied
  buffer. It passes no Python callbacks, allocates nothing, takes no Python
  lock, and the engine is documented not to allocate either.

Errors map onto the project's stable contract codes. The engine reports a
code-prefixed message such as ``UNSUPPORTED_CAPABILITY: ...``; the binding
turns that into :class:`AneNativeError` carrying the same code, and anything
unrecognised becomes ``INTERNAL``.
"""

from __future__ import annotations

import array
import ctypes
import json
import math
import os
import struct
import sys
from pathlib import Path
from typing import Any, Mapping, Optional, Sequence

from .errors import ERROR_CODES, failure

# Contract codes the binding can surface. Keep in sync with anae_core.errors.
INVALID_SCHEMA = "INVALID_SCHEMA"
INVALID_GRAPH = "INVALID_GRAPH"
UNSUPPORTED_CAPABILITY = "UNSUPPORTED_CAPABILITY"
INTERNAL = "INTERNAL"

# Binding-level argument failure. It is deliberately outside the Core contract
# codes: a bad buffer or a frame count above the plan's block size is a caller
# mistake in this transport, not a graph/schema decision.
INVALID_ARGUMENT = "INVALID_ARGUMENT"

KNOWN_CODES = frozenset({
    INVALID_SCHEMA, INVALID_GRAPH, "UNKNOWN_MODULE", "NOT_FOUND",
    "REVISION_CONFLICT", "LOCKED_SCOPE", UNSUPPORTED_CAPABILITY, "CANCELLED", INTERNAL,
})

# Codes frozen in the 0.2.0 public contract (packages/contracts/src/index.ts).
CONTRACT_CODES = KNOWN_CODES

# Binding-local failures keep their precise local code on the exception, but a
# public ``Result`` may only carry a contract code. A rejected render argument is
# a malformed request for this transport, so it maps onto ``INVALID_SCHEMA`` -
# the same code the Core uses for a command or document whose shape is wrong.
# The message keeps the operation, the requested value and the allowed range.
PUBLIC_CODE_FOR_LOCAL = {
    "INVALID_ARGUMENT": INVALID_SCHEMA,
}

PACKAGE_DIR = Path(__file__).resolve().parent
REPO_ROOT = PACKAGE_DIR.parents[3]
DEFAULT_LIBRARY = REPO_ROOT / "work" / "m2-5-native-engine" / "build" / "anae-native.dll"
ENV_LIBRARY = "ANAE_NATIVE_LIBRARY"

# Stats order fixed by the C ABI.
STATS_FIELDS = (
    "nodes", "connections", "renderedBlocks", "maxBlockUs", "overBudget", "swaps",
)
PLAN_INFO_FIELDS = ("sampleRate", "blockFrames", "channels", "frames")


class AneNativeError(RuntimeError):
    """A native engine call failed.

    ``code`` is the local or native code the call reported (``INVALID_ARGUMENT``
    for a rejected render argument, or a contract code forwarded by the engine).
    ``message`` is the diagnostic text; ``operation`` names the call that failed.
    """

    def __init__(self, code: str, message: str, operation: str) -> None:
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message
        self.operation = operation

    @property
    def public_code(self) -> str:
        """The contract code this failure is exposed as (M2.5-06b).

        Native failures already use contract codes and pass through unchanged.
        A binding-local code is translated through :data:`PUBLIC_CODE_FOR_LOCAL`;
        anything unknown becomes ``INTERNAL`` rather than leaking a code the
        public contract does not define.
        """

        mapped = PUBLIC_CODE_FOR_LOCAL.get(self.code, self.code)
        return mapped if mapped in CONTRACT_CODES else INTERNAL

    def as_result(self) -> dict:
        """The failure as a public ``Result`` built by the Core error builder.

        The object carries only the fields the public contract defines:
        ``code`` (a contract code) and ``message`` (the diagnostic, which keeps
        the operation, the requested value and the allowed range for argument
        rejections), plus an optional ``path`` when the Core builder is given
        one. ``anae_core.errors.failure`` validates the code and builds the exact
        shape that ``docs/contracts/anae-0.2.0.schema.json#/$defs/Error``
        accepts, so no binding-local field ever leaks into the public result.

        The binding-local code stays on the exception (``AneNativeError.code``)
        and in :meth:`diagnostic` for binding-level logging; it is intentionally
        not part of the public error object.
        """

        return failure(self.public_code, self.message)

    def diagnostic(self) -> dict:
        """Binding-side detail for logs, never placed in a public ``Result``."""

        return {
            "code": self.public_code,
            "localCode": self.code,
            "operation": self.operation,
            "message": self.message,
        }


def _split_error(text: str, operation: str) -> AneNativeError:
    raw = (text or "").strip()
    if not raw:
        return AneNativeError(INTERNAL, f"{operation} failed without a message.", operation)
    head, sep, rest = raw.partition(":")
    if sep and head in KNOWN_CODES:
        return AneNativeError(head, rest.strip(), operation)
    return AneNativeError(INTERNAL, raw, operation)


def _argument_error(operation: str, detail: str) -> AneNativeError:
    """A rejected call argument, named by operation, before touching the engine."""

    return AneNativeError(INVALID_ARGUMENT, detail, operation)


def _frame_count(frames: Any, operation: str = "render") -> int:
    """Validate a block length before it can reach the C ABI or allocate."""

    if isinstance(frames, bool):
        raise _argument_error(operation, f"{operation} frames must be an integer, got a boolean.")
    if isinstance(frames, int):
        count = frames
    elif isinstance(frames, float):
        if not frames.is_integer():
            raise _argument_error(
                operation,
                f"{operation} frames must be a whole number, got {frames!r}.",
            )
        count = int(frames)
    else:
        raise _argument_error(
            operation,
            f"{operation} frames must be an integer, got {type(frames).__name__}.",
        )
    if count <= 0:
        raise _argument_error(operation, f"{operation} frames must be positive, got {count}.")
    return count


class NativeLibrary:
    """Loaded shared library with the C ABI signatures bound."""

    def __init__(self, path: Optional[os.PathLike | str] = None) -> None:
        resolved = Path(path or os.environ.get(ENV_LIBRARY) or DEFAULT_LIBRARY)
        if not resolved.exists():
            raise FileNotFoundError(
                f"The native engine library was not found at {resolved}. "
                "Build it with packages/native-engine/build.ps1 or set "
                f"{ENV_LIBRARY}."
            )
        self.path = resolved
        self._lib = ctypes.CDLL(str(resolved))
        self._bind()

    def _bind(self) -> None:
        lib = self._lib
        lib.ane_engine_create.argtypes = [ctypes.c_char_p, ctypes.c_size_t]
        lib.ane_engine_create.restype = ctypes.c_void_p
        lib.ane_engine_render.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_float), ctypes.c_int]
        lib.ane_engine_render.restype = ctypes.c_int
        lib.ane_engine_swap.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_size_t]
        lib.ane_engine_swap.restype = ctypes.c_int
        lib.ane_engine_stats.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_double), ctypes.c_int]
        lib.ane_engine_stats.restype = None
        lib.ane_engine_destroy.argtypes = [ctypes.c_void_p]
        lib.ane_engine_destroy.restype = None
        lib.ane_engine_last_error.argtypes = []
        lib.ane_engine_last_error.restype = ctypes.c_char_p
        lib.ane_engine_render_allocations.argtypes = [ctypes.c_void_p]
        lib.ane_engine_render_allocations.restype = ctypes.c_uint
        lib.ane_engine_plan_info.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_double), ctypes.c_int]
        lib.ane_engine_plan_info.restype = ctypes.c_int

    def last_error(self) -> AneNativeError:
        text = self._lib.ane_engine_last_error()
        return _split_error(text.decode("utf-8", "replace") if text else "", "native call")

    def create(self, plan_json: bytes) -> int:
        handle = self._lib.ane_engine_create(plan_json, len(plan_json))
        if not handle:
            raise self.last_error()
        return handle

    def render(self, handle: int, buffer: "array.array", frames: int) -> int:
        pointer = ctypes.cast(buffer.buffer_info()[0], ctypes.POINTER(ctypes.c_float))
        return self._lib.ane_engine_render(handle, pointer, frames)

    def swap(self, handle: int, plan_json: bytes) -> int:
        return self._lib.ane_engine_swap(handle, plan_json, len(plan_json))

    def stats(self, handle: int) -> dict:
        buffer = (ctypes.c_double * len(STATS_FIELDS))()
        self._lib.ane_engine_stats(handle, buffer, len(STATS_FIELDS))
        return dict(zip(STATS_FIELDS, (float(value) for value in buffer)))

    def plan_info(self, handle: int) -> dict:
        buffer = (ctypes.c_double * len(PLAN_INFO_FIELDS))()
        status = self._lib.ane_engine_plan_info(handle, buffer, len(PLAN_INFO_FIELDS))
        if status != 0:
            raise self.last_error()
        return dict(zip(PLAN_INFO_FIELDS, (int(value) for value in buffer)))

    def render_allocations(self, handle: int) -> int:
        return int(self._lib.ane_engine_render_allocations(handle))

    def destroy(self, handle: int) -> None:
        self._lib.ane_engine_destroy(handle)


def load_library(path: Optional[os.PathLike | str] = None) -> NativeLibrary:
    """Load the native library, raising ``FileNotFoundError`` when it is absent."""

    return NativeLibrary(path)


def plan_bytes(plan: Mapping[str, Any] | str) -> bytes:
    """Serialize a plan the way the engine parses it."""

    if isinstance(plan, str):
        return plan.encode("utf-8")
    return json.dumps(plan, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


class NativeEngine:
    """One native engine instance bound to a prepared plan.

    Control-side operations (constructor, :meth:`swap`, :meth:`close`) may run on
    the caller's control thread. :meth:`render` must run on a single render
    thread and must not be called concurrently with :meth:`close`.
    """

    def __init__(self, plan: Mapping[str, Any] | str, library: Optional[NativeLibrary] = None,
                 library_path: Optional[os.PathLike | str] = None) -> None:
        self._library = library if library is not None else load_library(library_path)
        self._handle = self._library.create(plan_bytes(plan))
        self._closed = False
        self._refresh_plan_info()

    # -- metadata --------------------------------------------------------

    def _refresh_plan_info(self) -> None:
        """Read the active plan's geometry from the engine (control side only)."""

        info = self._library.plan_info(self._require_open("plan_info"))
        self.sample_rate = info["sampleRate"]
        self.block_frames = info["blockFrames"]
        self.channels = info["channels"]
        self.total_frames = info["frames"]

    def plan_info(self) -> dict:
        """The native plan geometry, queried from the engine right now."""

        return self._library.plan_info(self._require_open("plan_info"))

    @property
    def duration_seconds(self) -> float:
        """Length of the active plan, following the M2.5-05b ABI visibility rule."""

        return self.total_frames / self.sample_rate if self.sample_rate else 0.0

    @property
    def closed(self) -> bool:
        return self._closed

    def _require_open(self, operation: str) -> int:
        if self._closed:
            raise AneNativeError(INTERNAL, f"The engine is closed; {operation} is not allowed.",
                                 operation)
        return self._handle

    def stats(self) -> dict:
        return self._library.stats(self._require_open("stats"))

    def render_allocations(self) -> int:
        return self._library.render_allocations(self._require_open("render_allocations"))

    # -- rendering -------------------------------------------------------

    def _validate_buffer(self, buffer: Any, samples: int) -> "array.array":
        """Reject anything that is not a writable float32 buffer of capacity."""

        if not isinstance(buffer, array.array):
            raise _argument_error(
                "render",
                "render buffer must be a writable array('f'), "
                f"got {type(buffer).__name__}.",
            )
        if buffer.typecode != "f":
            raise _argument_error(
                "render",
                "render buffer must be float32 (array('f')), "
                f"got array('{buffer.typecode}').",
            )
        if len(buffer) < samples:
            raise _argument_error(
                "render",
                f"render buffer capacity is {len(buffer)} samples but "
                f"{samples} are needed for this block.",
            )
        return buffer

    def render(self, frames: Optional[int] = None,
               buffer: Optional["array.array"] = None) -> "array.array":
        """Render one block into ``buffer`` and return it.

        Every argument is validated before anything is allocated or handed to
        the C ABI. A rejected call leaves the buffer untouched and does not
        advance the rendered-block counter.

        ``frames`` defaults to the plan's block size and may not exceed it. The
        buffer must be a writable ``array('f')`` holding at least
        ``frames * channels`` samples; a ``array('f')`` is allocated only when
        the caller does not supply one, which keeps the steady-state path free of
        Python allocations. Samples past ``frames * channels`` are left
        untouched.
        """

        handle = self._require_open("render")
        count = self.block_frames if frames is None else _frame_count(frames, "render")
        if count > self.block_frames:
            raise _argument_error(
                "render",
                f"render requested {count} frames but the plan block limit is "
                f"{self.block_frames}.",
            )
        samples = count * self.channels
        if buffer is None:
            buffer = array.array("f", bytes(4 * samples))
        else:
            self._validate_buffer(buffer, samples)
        status = self._library.render(handle, buffer, count)
        if status != 0:
            raise self._library.last_error()
        return buffer

    def swap(self, plan: Mapping[str, Any] | str) -> None:
        """Publish a replacement plan; it takes effect at the agreed ABI point.

        A successful swap refreshes :attr:`total_frames`, :attr:`block_frames`,
        :attr:`channels` and :attr:`sample_rate` from the engine, so the Python
        metadata follows the same visibility point as ``ane_engine_plan_info``
        (see ``packages/native-engine/ABI.md``). A failed swap leaves both the
        rendering engine and this metadata unchanged.
        """

        status = self._library.swap(self._require_open("swap"), plan_bytes(plan))
        if status != 0:
            raise self._library.last_error()
        self._refresh_plan_info()

    def close(self) -> None:
        """Release the engine. Idempotent; every later call is rejected."""

        if self._closed:
            return
        self._library.destroy(self._handle)
        self._closed = True
        self._handle = 0

    def __enter__(self) -> "NativeEngine":
        return self

    def __exit__(self, *_exc) -> None:
        self.close()

    def __del__(self) -> None:  # pragma: no cover - best effort
        try:
            self.close()
        except Exception:
            pass


def encode_pcm16_wav(samples: Sequence[float], sample_rate: int, channels: int) -> bytes:
    """Encode interleaved floats as a 16-bit PCM WAV, matching the runner.

    The rounding rule is the one in ``packages/renderer-webaudio/src/wav.ts`` and
    ``native-engine/src/main.cpp``: clamp to [-1, 1], scale negatives by 32768 and
    non-negatives by 32767, then ``floor(x + 0.5)``. Reproducing it exactly is what
    lets a caller byte-compare the binding against the C++ runner.
    """

    if channels < 1:
        raise ValueError("channels must be positive")
    clipped = bytearray()
    for value in samples:
        bounded = float(value)
        if bounded != bounded or bounded in (float("inf"), float("-inf")):
            bounded = 0.0
        bounded = max(-1.0, min(1.0, bounded))
        scaled = bounded * (32768.0 if bounded < 0 else 32767.0)
        rounded = math.floor(scaled + 0.5)
        clipped += struct.pack("<h", max(-32768, min(32767, rounded)))
    frame_count = len(samples) // channels
    data_size = len(clipped)
    header = b"RIFF" + struct.pack("<I", 36 + data_size) + b"WAVE"
    header += b"fmt " + struct.pack("<IHHIIHH", 16, 1, channels, sample_rate,
                                    sample_rate * channels * 2, channels * 2, 16)
    header += b"data" + struct.pack("<I", data_size)
    return bytes(header) + bytes(clipped)


def render_plan(plan: Mapping[str, Any] | str, library: Optional[NativeLibrary] = None,
                library_path: Optional[os.PathLike | str] = None) -> dict:
    """Render a whole plan through the binding and return PCM plus readings.

    ``pcm`` is interleaved 16-bit samples (the runner's WAV payload), so a
    caller can byte-compare the binding against the C++ runner.
    """

    engine = NativeEngine(plan, library=library, library_path=library_path)
    try:
        samples: list[float] = []
        remaining = engine.total_frames
        while remaining > 0:
            frames = min(engine.block_frames, remaining)
            block = engine.render(frames)
            samples.extend(block[: frames * engine.channels])
            remaining -= frames
        stats = engine.stats()
        allocations = engine.render_allocations()
    finally:
        engine.close()
    pcm = encode_pcm16_wav(samples, engine.sample_rate, engine.channels)
    return {
        "sampleRate": engine.sample_rate,
        "channels": engine.channels,
        "frames": engine.total_frames,
        "samples": samples,
        "wav": pcm,
        "stats": stats,
        "renderAllocations": allocations,
    }


__all__ = [
    "AneNativeError",
    "INVALID_ARGUMENT",
    "NativeEngine",
    "NativeLibrary",
    "STATS_FIELDS",
    "PLAN_INFO_FIELDS",
    "encode_pcm16_wav",
    "load_library",
    "plan_bytes",
    "render_plan",
]
