# Subgraph SDK consumer example (M2-R-14)

An independent consumer that rebuilds representative graphs A–I using only the
public package entries (`packages/contracts`, `packages/soundgraph`,
`packages/renderer-webaudio`, `packages/sdk`). It never imports
`apps/anae-editor`, so it is the proof that the authoring/query/catalog/project
surface is usable outside the Studio.

```powershell
node examples/subgraph-sdk/build.ts
```

Outputs in `examples/subgraph-sdk/out/`:

- `<case>.graph.json` + `<case>.catalog.json` — trial call graph and exact
  definition catalog (15 cases);
- `<case>.project.json` — approved `format: "anae-project"` / `fileVersion: 4`
  wrapper with embedded assets and sample closure (6 cases, including the
  internal-sample and instance-isolation cases);
- `render-input.json` — job for the existing Chrome WAV device
  (`work/m2-r-07-09/tools/render.mjs`); WAVs are written to `out/wav/` when run;
- `cases.json` — case index with A–I coverage and expected checks;
- `sdk-report.json` — unified catalog summary, layered queries (instances,
  dependency edges, expansion sources, instance-path depth), validation, v4
  round trip and workspace transaction readings;
- `event-traces.json` — actual `AudioParam` scheduling readings from a Node
  Fake OfflineAudioContext driving the public plan renderer (host event source →
  subgraph event input, subgraph event output → host gate).

`fake-context.ts` is the measurement-only Node device; `build.ts` is the
consumer. The real WAV evidence is produced by Chrome and analysed in
`work/batch3-20261206/evidence/m2r14/` (see its README for commands and
readings).

Notes:

- Deterministic material is generated in the example (PCM16 WAV + SHA-256
  content identity), so reruns produce the same project bytes.
- The reverb impulse is seeded from the expanded node id; cases that assert
  byte identity therefore keep id-seeded DSP outside the wrapped definition.
  See the M2-R-14 evidence README for the boundary.