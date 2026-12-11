# Changelog

## Unreleased

- Defined the domain-agnostic product scope and documented the proposed modular architecture and two-developer workflow.
- Added public contract draft 0.1.0 with JSON Schema, TypeScript interfaces, and replay fixtures.
- Added local contract checks and a GitHub Actions workflow for future pull requests.

## 0.3.0 — 2026-12-11

- Added the `anae` Python authoring facade (`pip install anae-sdk`, `import anae`):
  atomic `project.edit()` transactions, short module names/parameter aliases,
  `Audio`/`Analysis`, events, undo and domain errors.
- Added the graph ↔ Python code view (`project.to_code()`, `anae.from_code`), including
  subgraph definitions, embedded samples (extracted to `assets/`), parameter
  envelopes, layers, layout/name metadata and connection-id round-trips.
- Added the HTTP code-editor backend on FastAPI: code generation, static
  validation with line/column diagnostics, context completions, preview
  (Python → visual graph) and graph-only `apply` with expected-revision conflict
  handling.
- Added `pyproject.toml`/wheel packaging for `anae-sdk` 0.3.0 (Python ≥3.10,
  embedded production module catalog). The native engine library remains a
  separate build (`ANAE_NATIVE_LIBRARY` or `library_path=`).
- SoundGraph execution schema stays `0.2.0`; the v4 project format and existing
  HTTP/TS/C ABI contracts are unchanged.

