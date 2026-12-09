// Export the production Python module catalog from the accepted TypeScript
// registry (packages/sdk/src/builtin-modules.ts plus bundled plugin manifests).
//
//   node scripts/export-module-catalog.mts --check
//   node scripts/export-module-catalog.mts --write
//
// The committed artifact is
// packages/anae-core/python/anae_sdk/module-catalog.json; --check verifies it
// matches the registry, so the Python service cannot silently drift from the
// Studio catalog.

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  builtinModuleDefinitions,
  bundledPluginManifests,
} from "../packages/sdk/src/builtin-modules.ts";

const catalogPath = fileURLToPath(new URL(
  "../packages/anae-core/python/anae_sdk/module-catalog.json", import.meta.url));

const definitions = [
  ...builtinModuleDefinitions,
  ...bundledPluginManifests.flatMap(manifest => manifest.modules ?? []),
];
const seen = new Map<string, unknown>();
for (const definition of definitions) {
  const item = definition as { id: string; version: string };
  const key = `${item.id}@${item.version}`;
  if (seen.has(key)) continue;
  seen.set(key, definition);
}
const catalog = [...seen.values()];
const text = `${JSON.stringify(catalog, null, 2)}\n`;

const write = process.argv.includes("--write");
if (write) {
  await writeFile(catalogPath, text, "utf8");
  console.log(`wrote ${catalogPath}: ${catalog.length} definitions`);
} else {
  const current = await readFile(catalogPath, "utf8");
  const same = current === text;
  console.log(JSON.stringify({ catalogPath, definitions: catalog.length, matches: same }));
  if (!same) process.exitCode = 1;
}
