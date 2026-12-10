# anae-sdk (Python) · M2.5-07

The formal Python authoring entry for ANAE. It is a thin façade over the accepted
Python Core: `anae_core` owns SoundGraph validation, transactions, revisions,
locks, undo, subgraphs, v4 project files, execution planning and the native DLL
binding. `anae_sdk` adds the pieces a creator/Studio/Agent needs around that
core:

* one process-scoped `Sdk` (module catalog, lazily loaded native library, open
  sessions);
* one authoritative `ProjectSession` per open project (graph + subgraph
  definitions + embedded sample assets + metadata) with the Core/Workspace
  revision and optimistic-concurrency semantics preserved verbatim;
* an ordered, resumable event stream (one record per successful mutation, plus
  render/preview/export/analysis/execution records);
* project create/open/save with atomic writes through the accepted v4 reader and
  writer;
* execution preparation, offline render, preview WAV, export, analysis and
  objective execution readings through the real native engine;
* a strict public-error boundary: every public method returns the Core
  `Result` shape and failures are built with `anae_core.errors.failure`.

The SDK is the same project state and revision stream the future FastAPI/Studio
entry (card 08) exposes. There is no second state store: Studio calls the SDK
through a service, and Python authoring calls the same session methods.


> 脚本编程门面（`import anae`，bpy 风格：`Project`/`edit()`/`Graph`/`Audio`）
> 见 [`../anae/README.md`](../anae/README.md)（M2.5-11，候选公共 API）。

## Import and native DLL loading

The package lives next to the Core, so the migration-root import recipe is:

```python
import sys
sys.path.insert(0, "packages/anae-core/python")

from anae_sdk import create_sdk, unwrap
```

The native library is loaded lazily, only by render/preview/export (editing and
project IO work without a C++ build):

1. `create_sdk(..., library=NativeLibrary(...))` — caller-provided instance;
2. `create_sdk(..., library_path=".../anae-native.dll")`;
3. the `ANAE_NATIVE_LIBRARY` environment variable;
4. the default `work/m2-5-native-engine/build/anae-native.dll`.

Build it with `powershell -File packages/native-engine/build.ps1`. `Sdk.library()`
returns a `Result` with an actionable `INTERNAL` failure when it is missing.
One `NativeLibrary` is cached per `Sdk` and shared by every render, so a DLL is
not reloaded per project.

## Quick start

```python
import json
from pathlib import Path
from anae_sdk import create_sdk, unwrap

modules = json.loads(
    Path("tests/python-core/module-catalog.json").read_text(encoding="utf-8")
)
sdk = create_sdk(modules)
session = unwrap(sdk.create_project("demo"))
unwrap(session.apply_operations([
    {"type": "node.add", "node": {"id": "osc", "moduleId": "anae.sine",
     "moduleVersion": "0.1.0", "layerId": "main", "parameters": {"frequency": 220}}},
    {"type": "node.add", "node": {"id": "amp", "moduleId": "anae.gain",
     "moduleVersion": "0.1.0", "layerId": "main", "parameters": {"gain": 0.2}}},
    {"type": "connection.add", "connection": {"id": "osc-amp",
     "from": {"nodeId": "osc", "portId": "audioOut"},
     "to": {"nodeId": "amp", "portId": "audioIn"}}},
    {"type": "output.set", "output": {"nodeId": "amp", "portId": "audioOut"}},
]))
render = unwrap(session.render(duration_seconds=0.25))
unwrap(session.export("demo.wav"))
print(render["frames"], render["wavSha256"], render["renderAllocations"])  # 12000 ... 0
unwrap(session.save("demo.soundgraph.json"))
sdk.close()
```

## Public API

### `create_sdk(modules, **options) -> Sdk`

`modules`: registered `NodeDefinition` objects (the 28 accepted `id@version`
entries are in `tests/python-core/module-catalog.json`).
`options`: `library`, `library_path`, `allow_node_lock=False`,
`allow_layer_lock=False` (host lock grants, default off, matching the contract).

### `Sdk`

| Method | Semantics |
| --- | --- |
| `base_modules()` | detached registered catalog |
| `list_modules()` / `describe_module(id, version)` | catalog queries |
| `register_modules(definitions)` | add definitions for **future** sessions (L1 extension; L0 native DSP modules need an engine rebuild) |
| `library()` / `native_library()` | lazy DLL load; path + sha256 reading |
| `create_project(graph_id, seed=42, layers=None)` | canonical empty project → `ProjectSession` |
| `open_project(path)` / `open_project_text(text)` | strict v4 wrapper read → session (+ diagnostics) |
| `create_session(document)` | workspace from an authored document |
| `sessions()` / `session(id)` / `close_session(id)` / `close()` | session registry |
| `create_and_edit(operations, graph_id=...)` | create + first `graph.apply`, all-or-nothing |

### `ProjectSession`

Query (all detached copies, never publish):

`session_id`, `path`, `revision()` (`{graphId, graphRevision,
definitionRevision}`), `snapshot()`, `read_graph()`, `read_document()`,
`definitions()`, `assets()`, `metadata()`, `modules()`, `last_commit()`,
`last_receipt()`, `diagnostics()`, `graph_query()`, `list_node_ports(node_id)`,
`expand()`, `samples()`, `sample_audio(asset_id)`.

Mutation (Core/Workspace semantics preserved):

| Method | Semantics |
| --- | --- |
| `apply(command)` | one `graph.apply` command: all-or-nothing, expected revision, locks, receipts |
| `apply_operations(operations, command_id=None, expected_revision=None)` | build a `graph.apply` command and apply it |
| `preflight(edit)` | dry-run a document transaction, publishes nothing |
| `commit(edit)` / `commit_operations(operations, edit_id=None, ...)` | atomic graph+definition+asset+metadata transaction with optimistic revisions |
| `undo()` | one-step undo, monotonic revision, voided IDs (no redo, same as Core) |

Execution:

| Method | Semantics |
| --- | --- |
| `prepare_plan(**options)` | `anae-native-plan/1` plan from the current document |
| `render(duration_seconds=1.0, sample_rate=48000, block_frames=128, channels=1, seed=None, expected_revision=None, progress=None, cancel=None)` | block render through the real DLL; returns PCM, WAV bytes, stats, revision |
| `preview(duration_seconds=0.5, ...)` | short render returning WAV bytes for a host to play |
| `export(path, **render_options)` | render + atomic WAV write; returns path/bytes/sha256/revision |
| `export_plan(path, **plan_options)` | write the prepared plan |
| `analyze(render_result=None, **render_options)` | plan window + peak/RMS/zero-crossing Hz/sha256/stats |
| `analyze_pcm(wav_bytes)` | read back a PCM16 WAV |

Events:

| Method | Semantics |
| --- | --- |
| `events(after_sequence=0)` | `{events, lastSequence, revision}` resumable cursor |
| `event_stream(after_sequence=0, timeout=None)` | iterator for FastAPI/SSE |
| `last_sequence()` | current cursor |

Samples/subgraphs:

`import_sample(path_or_bytes, name=None, asset_id=None)` embeds a PCM16 WAV as a
content-addressed v4 asset (sha256). Subgraph definitions go through
`commit_operations([{"type": "definition.put", ...}])` /
`call.upgrade`; queries are `definitions()`, `graph_query()`, `expand()`.
`samples()` returns per-asset metadata (`assetId`, `name`, `mimeType`, decoded
`bytes`, `sampleRate`, `durationSeconds`, numeric `channels`, handle, plus
`sampleBindings`); `sample_audio(asset_id)` decodes that asset's PCM to floats.
A subgraph public parameter is edited with a normal graph command
(`parameter.set` on the call node); document transactions accept definition,
asset and metadata operations, and timeline `parameter.set` is rejected by the
accepted graph rules (use envelopes/triggers).

## Sharing one project state with Studio/FastAPI (card 08)

The contract for 08 (`work/m2-5-python-sdk/CARD08_WIRING.md`): one `Sdk` per
service process, one `ProjectSession` per open project; HTTP handlers call exactly
the methods above; every mutation appends one event with a monotonic `sequence`;
render builds from a detached document snapshot, checks `expected_revision`
before rendering and reports the revision it rendered. The workspace lock is
in-process, so a project must be served by one worker/process (cross-process file
locking is out of scope for 07).

## Return conventions

* **Operation methods** (`apply`, `commit`, `undo`, `save`, `render`, `preview`,
  `export`, `analyze`, `import_sample`, `register_modules`, `create_project`,
  `open_project`, ...) return the Core `Result` shape and never raise for a
  contract failure.
* **Query methods** (`revision`, `snapshot`, `read_graph`, `read_document`,
  `definitions`, `assets`, `metadata`, `modules`, `last_commit`, `last_receipt`,
  `graph_id`-style reads) return detached plain values, not `Result` wrappers.
  `event_stream` returns an iterator.
* **Programming misuse** that cannot be expressed as a contract result
  (`create_sdk` with a non-list catalog, a duplicate `session_id`, a non-object
  command in a direct `apply`) raises `TypeError`/`ValueError`; 08 should treat
  these as programmer errors and still map contract failures to HTTP.

## Differences and boundaries

* The SDK is new public Python API (Developer A review material:
  `work/m2-5-python-sdk/DEVELOPER_A_REVIEW.md`; review verdict
  `docs/development/m2-5-07-contract-review.md`); the JSON Schema, TypeScript
  types, SoundGraph, v4 project format, C ABI and error-code set are unchanged.
* Public failure objects are normalized at the SDK boundary: Core/Workspace
  diagnostic paths such as `format`, `operations[0]` or `layout.osc` become JSON
  Pointers (`/format`, `/operations/0`, `/layout/osc`) or are omitted when they
  cannot be represented, so every SDK failure validates against
  `#/$defs/Error` (the Core's own diagnostics are unchanged).
* Render results carry `revision` (the project snapshot the PCM was rendered
  from) and `revisionAfter` (the current revision, which can advance if an edit
  commits during a long render); fail a render with `expectedRevision` to reject
  stale requests. The expected-revision check, the plan input and the reported
  revision all come from one authoritative `workspace.snapshot()`; the project
  lock is released before planning, DSP, disk I/O and progress callbacks, so a
  long render does not block edits (M2.5-07a).
* `save()` snapshots the document and revision first: its receipt and the
  `project.saved` event report the revision actually written to disk, even if an
  edit commits while the file is being written. `events(after_sequence)` returns
  the page and its resumable cursor from one read (an empty page keeps the
  requested cursor), and concurrent replays of one command/edit publish one
  event. `expected_revision` continues to guard `graphRevision` only. Graph
  commands reserve their revision before the Core call (M2.5-07b): an undo or
  document commit that overlaps the publication window first publishes the
  authoritative Core receipt, so every successful graph commit appears exactly
  once and before the overlapping event; failed commands and replays publish
  nothing extra.
* `undo` is one step and lives on the Core; failure results don't carry an
  operation-level JSON Pointer. Both are the existing accepted differences from
  M2.5-03, carried forward unchanged.
* Analysis is objective and SDK-local (peak, RMS, zero-crossing frequency
  estimate, frame window); it is not the TypeScript natural-duration analysis.
* Preview returns WAV bytes; it does not own an audio device and does **not**
  apply the contract `PreviewRequest.gain` — that is host playback volume. The
  host (browser/desktop) plays the bytes with the existing user-gesture/
  low-volume rule.
* `register_modules` is a **host** extension hook for future sessions, not a
  Plugin API port: L1 subgraph definitions are data, L2 assets are project data,
  and an L0 native DSP module needs an engine rebuild. Sessions keep the catalog
  captured at creation.
* `definitionRevision` is session-local (not stored in the v4 file; it resets to
  0 on reopen while `graphRevision` is durable), and the event log is in-memory
  with no persistence or unbounded-history guarantee (a cursor is only valid for
  the open session).
* Embedded samples must be PCM16 WAV to render through the native plan
  (`native_plan` has no decoder hook); other formats are reported as
  `UNSUPPORTED_CAPABILITY`.
* Event envelopes are SDK-local records around existing Core/workspace values;
  no JSON Schema/TypeScript `ExecutionEvent` type was added in 07.
* Timeline `parameter.set` events are rejected by the accepted graph rules; use
  envelopes for automation and triggers for events (same as Core).

## Verify

```powershell
python -B -m unittest discover -s tests/python-sdk -v
python -B work/m2-5-python-sdk/run-acceptance.py
```

Rerun evidence and the two clean-process project transcripts are documented in
`work/m2-5-python-sdk/README.md`.
