# ANAE Python SDK — runnable examples

This directory contains two layers of examples:

- **High-level script facade** (`import anae`, M2.5-11..13): start here if you
  want the readable bpy-style API. See the user guide
  [`docs/python-sdk.md`](../../docs/python-sdk.md).
- **Low-level SDK** (`anae_sdk`, M2.5-07): the original examples below show the
  `Result`-based API used by FastAPI/Studio/host code.

## High-level `anae` examples

| File | What it demonstrates |
| --- | --- |
| `quick-start.py` | `anae.Project()` + one atomic `project.edit()` + render/analyze/save/reopen (the reference script) |
| `sound-design.py` | subgraph definition with public parameter + envelope, second layer, embedded sample, mixer/master chain, graph→code→graph round-trip |
| `code-roundtrip.py` | `project.to_code()` / `anae.from_code()`, extracted sample assets, loop-authored graph expands into nodes |

```powershell
python -B examples/python-sdk/quick-start.py
python -B examples/python-sdk/sound-design.py
python -B examples/python-sdk/code-roundtrip.py
```

The sections below document the low-level `anae_sdk` examples.

## Low-level `anae_sdk` examples (M2.5-07)

| File | What it demonstrates |
| --- | --- |
| `plain-graph.py` | create a project, build `sine -> gain -> output` and change a parameter through `apply_operations`, save, reopen with a fresh `Sdk`, render, analyse, export WAV; prints revision, graph, WAV sha256 and peak |
| `subgraph-sample-project.py` | open the accepted `v4-pilot` fixture (subgraph, public parameters, embedded sample), read `revision()`/`definitions()`/`samples()`, add a gate + two timeline trigger events, change the public parameter `pulse-a.pitchHz` 550→660 through the accepted graph command, save, reopen with a fresh `Sdk`, render/export and compare the before/after WAV sha256 |
| `render-and-analyze.py` | render with a `progress` callback, `analyze` the render result (peak/RMS/frequency/WAV sha256), export a WAV and run `analyze_pcm` on the exported bytes |
| `events.py` | ordered event stream (`project.created`, `graph.committed`, `project.committed`, `render.started/completed`, `export.completed`), resumable `events(after_sequence=...)` cursor and `event_stream(...)` |

The generated projects/WAVs go to `examples/python-sdk/out/` (ignored by git, see
[Output directory](#output-directory)). No binary artefact is committed.

## Requirements

- Python 3.10+ (`anae_sdk` uses modern union type hints). Captured on Python
  3.12.7, Windows 11 x64.
- Run from the migration worktree root
  (`work/anae-architecture-migration` when nested, as on this host).
- The native engine DLL is needed by the render/export scripts; editing,
  project I/O and event queries work without it.

## Import the SDK from the migration root

The SDK package sits next to the Core, so the documented import recipe is:

```python
import sys
sys.path.insert(0, "packages/anae-core/python")

from anae_sdk import create_sdk, unwrap
```

`create_sdk(modules)` takes the registered `NodeDefinition` list. The accepted
catalog with the 28 `id@version` definitions used by the examples is
`tests/python-core/module-catalog.json`:

```python
import json
modules = json.loads(
    open("tests/python-core/module-catalog.json", encoding="utf-8").read()
)
sdk = create_sdk(modules)
```

Operation methods (`apply`, `commit`, `undo`, `save`, `render`, `export`, ...)
return the Core `Result` shape (`{"ok": true, "value": ...}` or
`{"ok": false, "error": {...}}`); `unwrap(result)` returns the value or raises
`CoreResultError` with the public error object. Query methods (`revision()`,
`read_graph()`, `definitions()`, ...) return detached plain values.
`event_stream()` returns an iterator. The example scripts resolve the worktree
root from `__file__`, so they work when started from the worktree root (and from
any other directory).

## How the native DLL is located

Editing and project I/O never load the DLL. `render`, `preview`, `export` and
`session.analyze()` (without a render result) load it lazily, once per `Sdk`,
and share it for all sessions of that process. `Sdk.library()` /
`Sdk.native_library()` return an actionable `INTERNAL` failure when the library
is missing.

Resolution order (first match wins):

1. `create_sdk(modules, library=NativeLibrary(...))` — caller-provided instance;
2. `create_sdk(modules, library_path=".../anae-native.dll")` — explicit path;
3. the `ANAE_NATIVE_LIBRARY` environment variable;
4. the default `work/m2-5-native-engine/build/anae-native.dll`.

Build it from the worktree root with:

```powershell
powershell -File packages/native-engine/build.ps1
```

The examples use the default path. To point them at another build:

```powershell
$env:ANAE_NATIVE_LIBRARY = "D:\path\to\anae-native.dll"
```

or edit `create_sdk(modules)` to `create_sdk(modules, library_path="...")`.
`plain-graph.py`/`subgraph-sample-project.py`/`render-and-analyze.py` print the
loaded path and the DLL sha256, so a reading can be tied to one binary.

## Run commands

From the migration worktree root, in any order (each script is its own clean
process and does not share state with the others):

```powershell
python -B examples/python-sdk/plain-graph.py
python -B examples/python-sdk/subgraph-sample-project.py
python -B examples/python-sdk/render-and-analyze.py
python -B examples/python-sdk/events.py
```

`-B` keeps Python from writing `__pycache__` files into the example directory.
Each script finishes in well under a second on this host (the 0.1–0.5 s renders
are offline and deterministic); the four commands in sequence took ~1.1 s total.

## Expected readings (reproducible)

Captured on 2026-12-09 with Python 3.12.7 and the native DLL
`work/m2-5-native-engine/build/anae-native.dll`,
sha256 `7e7f90d7f8075bd813770ba52f99e49309307b8d457db07a80f9ab1fabd31d06`.
Renders are seeded from the project seed (42/11/7) and block-exact, so re-running
the same scripts on the same DLL build reproduces the same frames and WAV sha256.
The scripts assert relations (revision, save/reopen identity, export bytes ==
render bytes), they do not hard-code the hashes below; a rebuilt DLL produces its
own digests.

### `plain-graph.py` (220 Hz sine → gain 0.5 → output, 0.25 s mono 48 kHz)

```
revisions      : created 0 -> built 1 -> edited 2 -> reopened 2
saved file     : examples/python-sdk/out/plain-graph.soundgraph.json
file bytes     : 1117
file sha256    : 13726689cc4da9fc16544b3cc508e66d6a82b28e2de164f3efbcbc8cb02b7cf6
render frames  : 12000 duration(seconds): 0.25
render blocks  : 94 allocations: 0
wav bytes      : 24044
wav sha256     : 41a85ff228ba411d15223de8274243ce2b12d3d6146f4d8c7fdb1162d5408fd0
peak           : 0.5
rms            : 0.3459753613168502
frequency(Hz)  : 220.0
export sha256  : 41a85ff228ba411d15223de8274243ce2b12d3d6146f4d8c7fdb1162d5408fd0
```

### `subgraph-sample-project.py` (`v4-pilot` + gate/timeline + public parameter)

```
revision (opened v4-pilot) : {"graphId": "plan-subgraph-mix", "graphRevision": 8, "definitionRevision": 0}
definition                 : anae.subgraph.energy-pulse@0.1.0
  pitchHz                  : unit Hz, min 40, max 2000, default 440 -> pulse-a/pulse-b parameter 550
  intensity                : unit ratio, min 0, max 1, default 0.8
samples()                  : quiet-tone.wav, mimeType audio/wav, sampleRate 48000,
                             durationSeconds 0.5, channels 1 (declared base64 payload 64060 chars)
sample_audio()             : 24000 frames, 48000 Hz, 1 channel, 48044 WAV bytes
timeline before            : []
wav before (rev 8)         : 78dcfbcc7d50ec1bf91d26052c813ad7dfb4bd82ccc1598295ffa477c1090c0c
                             peak 0.6661813259124756, rms 0.127181, freq 2542.0 Hz
gate + 2 trigger events    : rev 9   (open @0.05 s, close @0.30 s on the anae.gate event inputs)
wav after gate (rev 9)     : de4b44fc671a6b409137882edf81044546a88c142eeee9ca0aa4ef335edd58b7
                             peak 0.44073882699012756, rms 0.075242, freq 1276.0 Hz
parameter.set pulse-a.pitchHz = 660 : rev 10
wav after pitch (rev 10)   : d93f31ad713761c52f8f894879c325a505805bf64f5a0d2d0bbd9ae49c8bf514
                             peak 0.44073882699012756, rms 0.075251, freq 1094.0 Hz
saved file                 : examples/python-sdk/out/subgraph-sample-project.soundgraph.json
file bytes / sha256        : 70841 / f921075c43b009e5d9ac0db802b05fdb4e6dd1e5439247215776665fc599ba5d
reopened wav (rev 10)      : d93f31ad713761c52f8f894879c325a505805bf64f5a0d2d0bbd9ae49c8bf514
export WAV                 : examples/python-sdk/out/subgraph-sample-project.wav, 96044 bytes
                             sha256 d93f31ad713761c52f8f894879c325a505805bf64f5a0d2d0bbd9ae49c8bf514
revisions                  : opened 8 -> gate+timeline 9 -> pitchHz 10 -> reopened 10
```

Note the accepted mutation route for a subgraph call parameter: a `graph.apply`
command with `parameter.set` targeting the call node (`pulse-a`). A document
transaction (`commit_operations([{"type": "parameter.set", ...}])`) is rejected
by the Core with `UNSUPPORTED_CAPABILITY` ("Unsupported document operation
parameter.set."), and a timeline `parameter.set` is rejected by the accepted
graph rules (use envelopes for automation and trigger events for events — the
gate example uses triggers).

### `render-and-analyze.py` (440 Hz sine → gain 0.25 → output, 0.5 s mono)

```
frames         : 24000
blocks         : 188 progress callbacks: 188
first callback : {"operation": "render", "block": 1, "renderedFrames": 128, "totalFrames": 24000, "fraction": 0.005333333333333333}
last callback  : {"operation": "render", "block": 188, "renderedFrames": 24000, "totalFrames": 24000, "fraction": 1.0}
render stats   : allocations 0
peak           : 0.25
peakDbfs       : -12.0412
rms            : 0.17487809734446214
frequency(Hz)  : 440.0
zeroCrossings  : 220
wav sha256     : 4cdb246e3052ec70ed8faa9967ae4690d6a905f76a44d551e0a334d5ef758e0f
export bytes   : 48044
export sha256  : 4cdb246e3052ec70ed8faa9967ae4690d6a905f76a44d551e0a334d5ef758e0f
analyze_pcm    : 24000 frames, 48000 Hz mono, peak 0.25,
                 rms 0.1748753512038995 (PCM16 quantisation), freq 440.0 Hz,
                 wav sha256 4cdb246e3052ec70ed8faa9967ae4690d6a905f76a44d551e0a334d5ef758e0f
```

### `events.py`

```
#1 project.created    #2 graph.committed (rev 1)   #3 project.committed (definitionRevision 1)
#4 render.started     #5 render.completed          #6 render.started (export renders internally)
#7 render.completed   #8 export.completed
events(after_sequence=8)  -> #9 graph.committed  (rev 2)
event_stream(after_sequence=9) -> #10 graph.committed  (rev 3)
render.completed payload  : frames 4800, durationSeconds 0.1, wavBytes 9644,
                            wavSha256 fa7673d86d8c99abab225b74f53d2bbe48a3808eb12a8870f538a38425702d86,
                            renderAllocations 0
```

Every successful mutation appends exactly one event with a monotonically
increasing `sequence`; `events(after_sequence=N)` resumes after sequence `N` and
`lastSequence()` gives the current cursor. The log is in-process and bounded only
by callers; a project served over HTTP must live in one worker/process (card 08).

## Output directory

Each script creates `examples/python-sdk/out/` and overwrites its own files:

```
out/plain-graph.soundgraph.json            out/plain-graph.wav
out/subgraph-sample-project.soundgraph.json out/subgraph-sample-project.wav
out/render-and-analyze.wav                 out/events.wav
```

`out/` is excluded via `examples/python-sdk/.gitignore`; generated files are fine
to leave locally and are not committed. Delete `examples/python-sdk/out/` (or just
its files) to clean up — the scripts recreate the directory on the next run. Keep
the output inside `examples/python-sdk/out/` rather than the repository root so a
mis-run does not leave ignored binaries elsewhere.

## Troubleshooting

- **`INTERNAL`: "the native engine library is missing"** — build it
  (`powershell -File packages/native-engine/build.ps1`) or set
  `ANAE_NATIVE_LIBRARY` / pass `library_path=`. The message is returned as a
  normal `Result` and `unwrap` raises `CoreResultError` with it.
- **`ModuleNotFoundError: anae_sdk`** — run from the worktree root (the scripts
  insert `packages/anae-core/python` into `sys.path` themselves) or fix the
  import snippet from [Import the SDK](#import-the-sdk-from-the-migration-root).
- **`FileNotFoundError` for the fixture/catalog** — the scripts locate the
  worktree root from their own file path; do not copy a single script out of the
  repository without copying `tests/python-core/module-catalog.json` and, for the
  subgraph example, `tests/fixtures/handoff/v4-pilot.soundgraph.json` with it.
- `python -B` is not required for correctness; without it Python may write
  `__pycache__/` next to the scripts and the SDK package.

## See also

- SDK public API and boundaries: `packages/anae-core/python/anae_sdk/README.md`.
- Acceptance driver with two clean-process projects and Core-path WAV parity:
  `work/m2-5-python-sdk/run-acceptance.py`.
- Task card: `docs/development/tasks/plan/m2-5-architecture-migration.md`
  section M2.5-07.
