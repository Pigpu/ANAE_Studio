# anae-core (Python) · M2.5-03

Python implementation of the ANAE Core editing behaviour. It is the migration
target for `packages/anae-core/src/index.ts`: the same `graph.apply` command, the
same snapshots, revisions, error codes and commit event. The accepted TypeScript
Core is the reference, and the cross-implementation evidence lives in
`work/m2-5-core-migration/`.

Scope of this package is ordinary graph editing. Subgraph and project-file
migration belong to M2.5-04, DSP execution to M2.5-05, the public SDK to M2.5-07
and the Studio wiring to M2.5-08.

The formal Python authoring entry (M2.5-07) lives next to the Core as
`anae_sdk`; see `anae_sdk/README.md`. It is a thin façade over this package:
`anae_core` remains the single authoritative implementation of graph validation,
transactions, revisions, locks, undo, subgraphs, project files, execution
planning and the native binding.

## Layout

| File | Contents |
| --- | --- |
| `anae_core/core.py` | `create_anae_core`, `Core.apply`, `read_graph`, `list_modules`, `describe_module`, `last_commit`, `undo` |
| `anae_core/validation.py` | Port of `packages/soundgraph/src/validation.ts` |
| `anae_core/jsjson.py` | `JSON.stringify`-compatible key order, and the `JSON.parse`-compatible number reading used at every Core boundary |
| `anae_core/errors.py` | Result shape, contract error codes, JavaScript number helpers |
| `anae_core/schema.py` | Draft 2020-12 JSON Schema entry points for untyped input |

No third-party runtime dependency. `schema.py` imports `jsonschema` lazily, so a
caller that only edits graphs does not need it installed.

## Use

```python
import sys
sys.path.insert(0, "packages/anae-core/python")

from anae_core import create_anae_core, unwrap

created = create_anae_core(graph, modules)          # Result[Core]
core = unwrap(created)

saved = unwrap(core.apply(command))                 # Result[SoundGraph]
event = core.last_commit()                          # graph.committed | None
restored = unwrap(core.undo())                      # one step back, new revision
```

Results are plain dicts that mirror the contract `Result<T>`:

```python
{"ok": True, "value": ...}
{"ok": False, "error": {"code": "REVISION_CONFLICT", "message": "..."}}
```

`unwrap()` raises `CoreResultError`; production callers should branch on
`result["ok"]` instead.

## Behaviour

`Core.apply` keeps the accepted TypeScript rules:

* one `graph.apply` batch is validated field by field, applied to a copy, and the
  resulting graph is validated again before anything is published;
* a batch either commits everything and advances `revision` by exactly one, or it
  fails and leaves the graph, the revision and the last commit event unchanged;
* `COMMAND_ID` receipts make a retry return the stored snapshot and publish no
  second event, while the same ID with different content is rejected;
* a command fingerprint follows `JSON.stringify`, which means integer-index keys
  are compared in ascending numeric order and the remaining object keys keep
  insertion order. A retry that only reorders numeric parameter IDs such as
  `{"2":440,"1":220}` is therefore the same edit as `{"1":220,"2":440}`;
* every number that enters the Core is read once as an IEEE-754 double, the way
  `JSON.parse` reads it, and validation, the signature, application, snapshots,
  commit events and receipts all work from that reading. `9007199254740992` and
  `9007199254740992.0` are one value, a literal such as `9007199254740993` reads
  back as `9007199254740992` and is stored that way, and a value outside the
  finite double range becomes infinite and is rejected by the existing checks;
* a parameter key longer than ten digits cannot be an array index, so an
  over-long key is a plain string key and reaches the normal contract error path
  instead of Python's integer string conversion;
* a stale or future `expectedRevision` is `REVISION_CONFLICT`;
* layer locks and node locks protect parameters, envelopes, deletion,
  connections, timeline events and the graph output;
* a layer that is locked when the batch starts keeps protecting the whole batch,
  even if the same batch unlocks it; a node unlocked in the batch is unprotected
  from that point on;
* only an explicitly authorised host may lock nodes, lock layers, or add an
  already locked node or layer;
* `0.1.0` graphs migrate to `0.2.0` on creation and accept `0.1.0` commands;
  `0.2.0` graphs reject them.

One capability is added on top of the TypeScript Core, taken from
`SubgraphWorkspace` for the graph slice:

* `undo()` restores the content of the state before the last commit and publishes
  it as a new revision, `max(current, restored) + 1`;
* the previous state is consumed, so a second `undo()` is `NOT_FOUND`;
* every command ID that was committed before the undo is refused from then on, so
  a discarded edit cannot be written again;
* `last_commit()` is cleared by `undo()`.

## Differences from the TypeScript Core

All of these are recorded here on purpose; the parity harness compares behaviour,
not source shape.

| Difference | Reason and impact |
| --- | --- |
| `undo()` lives on the Core | The TypeScript Core has no undo; `SubgraphWorkspace` does. M2.5-03 needs one-step undo on the graph slice, so the Python Core owns it. Revision and voided-ID rules follow the workspace. |
| Incoming documents are number-normalised | JavaScript has one number type, an IEEE-754 double, and `JSON.parse` rounds every literal to it. Python keeps integers exact, so the Core reads numbers once at the boundary: `1.0` and `1` become one value, `9007199254740993` becomes `9007199254740992`, and an integer outside the finite double range becomes infinite and is rejected. Validation, the signature, storage and receipts then all agree. |
| A non-object node or operation reports `INVALID_SCHEMA` / `INVALID_GRAPH` | The JavaScript validator would throw a `TypeError` on the same input. A Python caller can pass arbitrary dicts, so the port reports a contract error instead of raising. No accepted input changes its result. |
| No JSON Schema check inside `apply` | The TypeScript Core trusts typed callers. `anae_core.schema` offers the accepted schema as an explicit boundary check for HTTP services; the Core path stays identical to the TypeScript one. |
| `undo()` returns `Result[SoundGraph]` | The workspace returns a full commit result. The graph slice has no definitions, assets or metadata, so the graph is the whole restored value. |

## Verify

From the migration repository root:

```powershell
python -m unittest discover -s tests/python-core -v
python work/m2-5-core-migration/compare.py
python work/m2-5-core-migration/fuzz.py
python work/m2-5-core-migration/check-regression-sensitivity.py
python work/m2-5-core-migration/check-03b-sensitivity.py
python work/m2-5-core-migration/check-03c-sensitivity.py
```

The first command runs the Python Core suite. The second replays the hand-written
scenarios through the accepted TypeScript Core and reports per-step equality; the
third does the same for seeded random command sequences. The last three show the
03a, 03b and 03c boundary cases fail when the previous behaviour is swapped back
in. Readings for this delivery are in `work/m2-5-core-migration/README.md`.
