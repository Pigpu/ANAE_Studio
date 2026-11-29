# Public contract work

- A owns this module; B reviews consumer impact. Read the draft under [docs/contracts](../../docs/contracts/README.md) and the task card.
- The public TypeScript surface is [src/index.ts](src/index.ts). Keep this package independent of renderers, apps, model clients, and DAWs. Update schema, TS types, fixtures, and tests in the same approved change.
- Avoid changes to semantic defaults or error codes without review. Record migration impact for a breaking change.
- From the repository root, run the schema and TypeScript checks listed in the [contract guide](../../docs/contracts/README.md#兼容性与本地验收).
