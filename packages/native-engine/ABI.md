# ANAE native engine · C ABI (M2.5-06)

The shared library `anae-native.dll` exports the C ABI from
`include/anae_native.h`. The Python binding
(`packages/anae-core/python/anae_core/native_binding.py`) loads it with
`ctypes`; a C or C++ host links the same header. This document is the contract
both sides are held to, verified against the built library's exported symbols.

## Exported symbols

| Symbol | Signature | Side |
| --- | --- | --- |
| `ane_engine_create` | `void* (const char* plan_json, size_t length)` | control |
| `ane_engine_render` | `int (void* engine, float* out, int frames)` | render |
| `ane_engine_swap` | `int (void* engine, const char* plan_json, size_t length)` | control |
| `ane_engine_stats` | `void (void* engine, double* out_stats, int count)` | control |
| `ane_engine_destroy` | `void (void* engine)` | control |
| `ane_engine_last_error` | `const char* (void)` | control / diagnostics |
| `ane_engine_render_allocations` | `unsigned (void* engine)` | diagnostics |
| `ane_engine_plan_info` | `int (void* engine, double* out, int count)` | control |
| `ane_alloc` / `ane_free` | `void* (size_t)` / `void (void*)` | WASM hosts |

`ane_engine_stats` returns **void**. An earlier header comment described a
0/-1/-2 return; the declaration, the definition and the exported symbol are all
`void`, and this document is the corrected statement. Callers read the six
values from the buffer in the order below; a `NULL` engine leaves the buffer
untouched.

## Values and error mapping

- Plans are UTF-8 JSON (`anae-native-plan/1`, see `NATIVE_PLAN.md`). A plan is
  parsed only by `create` and `swap`.
- Control calls report failure through their return value or `NULL`; the reason
  is a NUL-terminated string from `ane_engine_last_error()` on the calling
  thread. The string starts with a contract code and a colon, for example
  `UNKNOWN_MODULE: anae.unknown-module@0.1.0 is not a known renderer module`.
  `anae_core.native_binding` parses that prefix into
  `AneNativeError.code`; unknown prefixes become `INTERNAL`. The 28 accepted
  module versions of M2.5-05a are all implemented: `create`/`swap` no longer
  rejects any accepted version with `UNSUPPORTED_CAPABILITY`.
- `ane_engine_render` returns `0` on success, `-1` for a `NULL` engine or
  output pointer, `-2` for `frames <= 0`, `-3` for `frames` above the plan's
  block size, and `-4` for an internal graph error. Rendering past the published
  plan's total frames writes silence without advancing the node graph (see
  "Swap duration" below).
- `ane_engine_stats` order: `[nodes, connections, renderedBlocks, maxBlockUs,
  overBudget, swaps]`. `ane_engine_plan_info` order: `[sampleRate, blockFrames,
  channels, frames]`.

## Duration, fade and the `plan_info` visible point (M2.5-05b)

The fourth `ane_engine_plan_info` value is the `frames` of the plan the engine
has **published**, not a value frozen at creation:

- `create` publishes the initial plan and its `frames`.
- A successful `swap` publishes the replacement plan and its `frames` together.
  The visible point is the successful return of `swap`: `plan_info` reports the
  new duration from that moment on, even though the replacement renders its first
  block on the next `render` call. A rejected swap leaves both the running plan
  and the reported duration untouched.
- Playback position (`renderedFrames`) is engine-global and is never reset by a
  swap. Every `render` call evaluates the output envelope from the current
  position and the published `frames`:
  - fade-in: the first 8 ms (`0.008 * sampleRate`, 384 frames at 48 kHz) of the
    render window ramp up from 0. The engine starts at position 0, so this only
    affects the project start, not a swap;
  - tail fade: from `frames - 0.008 * sampleRate` up to `frames` the output ramps
    down to 0 (the last frame before `frames` is nearly silent);
  - out-of-range: every position `>= frames` is silence. A block that starts
    before the end and ends after it renders the audible remainder and zeros for
    the rest of the block, and the node graph advances only up to `frames`. The
    node state therefore does not depend on where the host splits its blocks:
    a block that straddles the end and a block that starts exactly at the end
    leave identical oscillator, event and sample cursors behind. This is what
    lets a later `swap` extend the plan without a phase jump (M2.5-05c; pinned
    by the self-check group `swapBlockSchedules` and by
    `work/m2-5-native-binding/probe-tl-05b-06a.py`).
- Consequences of a duration change at the current position:
  - new plan longer: the duration applies at the current position, so an
    in-progress tail fade is cancelled and the source keeps sounding to the new
    end;
  - new plan shorter, position still before the new end: the new tail fade starts
    at that position (when the remaining time is shorter than 8 ms the next
    rendered sample is already attenuated);
  - new plan shorter, position at or after the new end: the next `render` writes
    silence immediately.
- The visible point applies to the *published* plan: between a successful `swap`
  and the first block that adopts the replacement, `plan_info` already reports
  the replacement's duration while rendering still runs the previous plan's
  state. Hosts that need "the duration of the audio already rendered" should
  track playback positions themselves.
- The duration is a control-side scalar and the render path stays
  allocation-free; the self-check group `swapDuration` and the independent probe
  `work/m2-5-native-binding/probe-tl-native-boundaries.py` pin the readings,
  including a byte-identical window against a continuous render of the
  replacement plan.
- Boundary: when the playback position has already passed the published end, the
  engine renders silence without advancing the node graph. Extending such a plan
  still applies the new duration from the current position (audible again, with
  the correct tail fade and end), but node-internal clocks resume from the last
  rendered sample instead of a hypothetical continuous time line. A swap that
  must stay phase-exact against a continuous render has to happen before the
  previous end, which is what the reported readings cover. The node clock is
  clamped to the published end from *either* direction: whether the host reaches
  the end with a straddling block or with a block that starts at the end, the
  clock stops at `frames`.

## Buffers and ownership

- The caller owns every buffer it passes. `render` writes exactly `frames *
  channels` interleaved float32 samples into `out`; the engine never keeps the
  pointer past the call and never frees it.
- Plan bytes are copied during `create`/`swap`; the caller may free them as soon
  as the call returns.
- `ane_alloc`/`ane_free` exist for hosts that must write a plan inside a WASM
  linear memory. Native callers do not need them.
- One engine owns one plan instance at a time. `swap` prepares the replacement
  and publishes it for the next block; the retired plan is released by the
  control side before `swap` returns, so the caller does not track it.

## Thread model

- **Render thread**: `ane_engine_render` only. One thread at a time per engine,
  preallocated buffers, no allocation, no lock, no parse, no Python. The
  allocation counter stays at `0`; the M2.5-05 self-check asserts it.
- **Control thread**: `create`, `swap`, `stats`, `plan_info`, `destroy`. These
  may allocate and parse. `swap` is safe while the engine is not rendering an
  overlapping block — publish at a block boundary, which is what the runners do.
- `destroy` requires that no render call is in flight for that engine and that
  the render thread has stopped. Calling it twice is not required to be safe;
  the Python binding makes `close()` idempotent and rejects later calls.
- Python callbacks never enter the render path: the binding passes only a
  pointer, and the engine has no hook into the interpreter.

## State carried across a compatible swap

When both plans contain a node with the same `id` and the same
`moduleId@moduleVersion`, the engine adopts its render state (oscillator phase,
noise generator state, biquad history, delay-line contents, sample playback
position and loop state, gate/event state). The engine-global playback position
continues across the swap; the 8 ms fade envelope is derived from it and the
published plan's `frames` each render call, so it is not copied as node state.
An identical plan swap is therefore sample-identical to uninterrupted rendering,
and a parameter-only change keeps phase continuity while the new value takes
effect at the swap boundary. A plan that fails to parse or validate leaves the
current plan rendering untouched, and a valid plan that changes the geometry
(`sampleRate`, `blockFrames`, `channels`) is rejected with `-3`.

M2.5-05e makes the delay-history half of that guarantee concrete for
`anae.delay@0.1.0`: the ring is allocated once, on the control side in `create`,
for the module's maximum legal time (timeMs 10-1000 ms, so `sampleRate + 2`
frames per channel; 48 002 float samples / 192 008 B per channel at 48 kHz)
instead of the prepared plan's current tap. A compatible swap copies the whole
ring on the control side, so a lengthening retime without feedback on either
plan (`10.0078125 -> 40.0078125 ms`, feedback 0, after 2048 rendered frames)
reads the input history its new tap addresses and matches, sample for sample, a
continuous render of the replacement plan; before M2.5-05e the old ring was 483
frames for the 10 ms tap and the first 128 frames after the swap were silence.
With feedback the inherited ring was produced under the old parameters, so the
accepted compatible-swap semantic is a piecewise continuation - the old
parameters before the swap, the new ones after it, over the same inherited ring -
not a continuous render of the replacement plan. A plan whose delay time
exceeds the module maximum is rejected with `INVALID_GRAPH` rather than
allocating an unbounded ring. The
render path is unchanged and allocates nothing. Per-instance memory, swap cost
and the feedback piecewise-model readings are in
`work/m2-5-native-engine/results-05e/README.md`.

## Python binding error mapping (M2.5-06b, revised in M2.5-06c)

`packages/anae-core/python/anae_core/native_binding.py` raises
`AneNativeError` and can serialize it with `as_result()`. Two different code
spaces meet there:

| Source | `AneNativeError.code` (local) | `as_result()["error"]["code"]` (public) |
| --- | --- | --- |
| the engine's `ane_engine_last_error()` prefix | the contract code the engine reported | unchanged |
| binding argument validation (`render` frames/buffer) | `INVALID_ARGUMENT` (binding-local) | `INVALID_SCHEMA` |
| anything unrecognised | `INTERNAL` | `INTERNAL` |

The public `Result` may only carry a code and fields frozen in
`packages/contracts/src/index.ts` and `docs/contracts/anae-0.2.0.schema.json`
(`#/$defs/Error`: `code`, `message`, optional `path`, no additional
properties), so a binding-local failure is translated before it leaves the
binding: `INVALID_ARGUMENT` means "this caller request has the wrong shape for
this transport", which is the same situation the Core reports as
`INVALID_SCHEMA` for a malformed command.

`as_result()` builds the object with `anae_core.errors.failure`, i.e. the same
builder the rest of the Core uses, so the shape and the code set cannot drift
from the public contract. The diagnostic message is never shortened - it still
names the operation, the requested value and the allowed range (for example
`render requested 129 frames but the plan block limit is 128.`).

The binding-local code is diagnostic-only: it stays on the exception
(`error.code`) and in `error.diagnostic()` (`{"code", "localCode", "operation",
"message"}`) for binding-level logging. It is deliberately **not** part of the
public error object, because the public schema rejects additional fields
(M2.5-06c).

A rejected call never advances `renderedBlocks`, never touches the caller's
buffer, and never changes engine state; the next valid block is sample-identical
to an engine that never saw the failure. No new shared contract code was
introduced, so no Developer A review is needed for this mapping.

## Build

```powershell
powershell -File packages/native-engine/build.ps1
```

The script writes `anae-native-run.exe`, `anae-selfcheck.exe`, the WASM engine
and runner, and `anae-native.dll`, recording every artifact's SHA-256 in
`work/m2-5-native-engine/build/build.json`. The M2.5-05b distribution step also
copies `packages/native-engine/THIRD_PARTY_NOTICES.md` into that build directory
and records its SHA-256 under `thirdPartyNotices` (when the file does not exist
the copy is skipped and `present: false` is recorded). `anae-native.dll` is the
artifact the Python binding loads; `ANAE_NATIVE_LIBRARY` overrides the default
path `work/m2-5-native-engine/build/anae-native.dll`.
