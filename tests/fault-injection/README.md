# Real-service fault injection (M2.5-10j-01)

The store unit tests use a fake transport; this script keeps one real end-to-end
check that a lost HTTP response cannot fork the Studio and the service.

It starts the real FastAPI service on a free port with a temporary sessions
directory, drives the real `createStudioController`, and loses responses at the
`fetch` layer *after* the server committed them. Every scenario compares the
Studio snapshot with an independent HTTP read of the same session.

## Run

```powershell
$env:ANAE_NATIVE_LIBRARY=(Resolve-Path work/m2-5-native-engine/build/anae-native.dll).Path
node tests/fault-injection/fault-injection.mjs --out work/m2-5-closeout/10j/fault
```

Optional environment variables:

- `ANAE_PYTHON`: Python interpreter with `uvicorn`/`fastapi` (default
  `.venv/Scripts/python.exe`).
- `ANAE_NATIVE_LIBRARY`: native engine library (default
  `work/m2-5-native-engine/build/anae-native.dll`).

The command exits non-zero when any scenario fails and writes `results.json`
plus `service.log` into `--out`.

## Scenarios

| Name | Fault |
| --- | --- |
| S-undo-lost-response | the undo committed, the 200 body is dropped |
| S-redo-lost-response | the redo committed, the 200 body is dropped |
| S-edits-lost-response | the node add committed, the 200 body is dropped |
| S4-retry-after-failed-recovery | the first recovery read fails, the retry succeeds |
| S5-persistent-read-failure | recovery reads keep failing: `outOfSync`, writes blocked, manual resync |
| S6-external-commit-during-recovery | another client commits while the recovery reads |
| S7-project-switch-during-recovery | the user opens another project mid-recovery |
| S8-session-lost-during-recovery | the session disappears; local data kept, another project opens |
