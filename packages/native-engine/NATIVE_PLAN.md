# M2.5-05 native engine · prepared-plan contract

The C++ engine never reads a project file, a command, or a lock. It consumes one
**prepared plan** that the Python Core produced from a real SoundGraph project,
renders blocks from it, and reports PCM plus timing. Python and project
transactions stay on the control side.

## Plan JSON (`anae-native-plan/1`)

```json
{
  "schemaVersion": "anae-native-plan/1",
  "graph": { "...": "expanded SoundGraph 0.2.0, no subgraph calls left" },
  "sampleRate": 48000,
  "blockFrames": 128,
  "channels": 1,
  "frames": 24000,
  "seed": 42,
  "assets": [
    {
      "handle": 1,
      "assetId": "sha256-of-bytes",
      "name": "tone.wav",
      "sampleRate": 48000,
      "channels": 1,
      "frames": 4800,
      "pcmBase64": "float32 little-endian interleaved samples, base64"
    }
  ]
}
```

Rules:

- `graph` is already validated and expanded: every `moduleId` starts with
  `anae.` and is not `anae.subgraph.*`. Nodes appear in execution order; a node
  may reference a later node only through a control or event edge, never an
  audio cycle.
- `frames` is `round(durationSeconds * sampleRate)`; the last block may be
  shorter than `blockFrames`. It is also the engine render window: samples at or
  past `frames` are silence and the last 8 ms fade to zero. A successful `swap`
  replaces it by the replacement's `frames`; that value is reported by
  `ane_engine_plan_info` as soon as `swap` returns and applies at the current
  playback position from the next block on (see "Engine ABI").
- Assets are session data. A sample-player node addresses them through its
  `sampleId` parameter, which is the asset `handle`. The engine never opens a
  file.
- Numbers follow the M2.5-03c rule: the producer writes JavaScript-read doubles.
  The engine parses them as doubles.

## Engine ABI (control side)

```c
void* ane_engine_create(const char* plan_json, size_t length);   /* control thread */
int   ane_engine_render(void* engine, float* out, int frames);   /* any thread, preallocated buffers */
int   ane_engine_swap(void* engine, const char* plan_json, size_t length); /* control thread, block boundary */
void  ane_engine_stats(void* engine, double* out_stats, int count);
void  ane_engine_destroy(void* engine);                          /* control thread */
```

- `create` parses the plan, allocates node storage and sample buffers, and never
  touches the audio callback path afterwards.
- `render` pulls `frames` interleaved samples; it must not allocate, lock or
  parse. It may only read prepared state.
- `swap` publishes a newly prepared plan for the next block; the retired plan is
  freed by the control side. The replacement must keep `sampleRate`,
  `blockFrames` and `channels`; it may change `frames`. A successful swap first
  copies the compatible render state from the newest prepared plan: for every
  node with the same `node.id` and `moduleId@version` it carries the
  oscillator/LFO phase, noise PRNG position, biquad history, delay-line contents,
  sample-player transport position, gate event cursor, convolution and
  compressor state. The new parameter values still take effect at the block
  boundary. This is what makes an identical-plan swap byte-identical to
  uninterrupted rendering and a gain-only change sample-accurate; a rejected swap
  leaves the running plan, its state and its duration untouched.
- The replacement's `frames` becomes the duration reported by
  `ane_engine_plan_info` at the moment `swap` returns (the visible point). The
  playback position is engine-global and continues across the swap; each render
  call computes the 8 ms fade-in / 8 ms tail fade from that position and the
  published `frames`. A longer replacement therefore cancels an in-progress tail
  fade and keeps sounding to the new end, a shorter one applies the new tail at
  the current position, and once the position is at or past the new end the next
  render writes silence. Rendering past the published `frames` remains silence,
  including a block that crosses the end.
- `stats` reports, in order: prepared nodes, prepared connections, rendered
  blocks, max block microseconds, blocks over the block budget, swaps published.
  It returns `void` (the M2.5-06 binding is written against the real symbol, not
  the stale return-code paragraph in early M2.5-05 drafts).
- `destroy` frees the engine plus any pending/retired plan.
- The control side owns plan lifetime: `render` never frees the retired plan,
  `swap` (or `destroy`) reclaims it. `swap` must only be called between render
  calls, as stated above.

`build.ps1` emits the Windows runner/self-check, the wasm32-wasi reactor used by
the Chrome AudioWorklet host, and `anae-native.dll` (x86_64-windows-gnu) for the
M2.5-06 Python ctypes binding. The DLL exports the five contract functions and
the additive diagnostics declared in `include/anae_native.h`.

## Offline runner

`native-engine-run <plan.json> <out.wav> [--swap <plan2.json> --swap-block N]`
renders the plan natively, writing a 16-bit PCM WAV, and prints one JSON line:

```json
{"engine":"native","plan":"...","blocks":188,"frames":24000,
 "maxBlockUs":123.4,"overBudget":0,"nodes":7,"connections":6,
 "sha256":"...","peak":0.38,"rms":0.12}
```

The runner's render window follows the active plan (M2.5-05b): after a swap it
re-reads `ane_engine_plan_info`, extends the output when the replacement is
longer, and stops and trims the WAV when the replacement ends at or before the
current position. `frames` in the report and in the WAV header is the number of
frames actually rendered (the initial plan's duration when no swap shortens it).
`blocks` counts `ane_engine_render` calls.

## Comparison rule against Web Audio

The Web Audio renderer is the sound reference. Both sides render the same
prepared graph at the same rate, block size, duration and seed.

- Sources that are provably identical per sample (a sine written with the same
  phase and increment rule) are required to be **bit-identical**.
- Everything else (Web Audio wavetable oscillators, biquads, waveshapers,
  compressor, delay compensation) is compared with an explicit tolerance, and
  the tolerance is recorded per module in the matrix with the reason.

The matrix lives in `work/m2-5-native-engine/results.json` and is summarised in
the delivery notes.
