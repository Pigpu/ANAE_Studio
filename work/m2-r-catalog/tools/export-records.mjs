// Export the prototype's behaviour records as JSON so a schema check and a
// reviewer can read them without running TypeScript.
//
//   node work/m2-r-catalog/tools/export-records.mjs
//
// Writes proposal/example-records.json (deterministic key order from the source).

import { writeFile } from "node:fs/promises";
import { noiseBehaviors } from "../prototype/descriptions.ts";

const output = new URL("../proposal/example-records.json", import.meta.url);
await writeFile(output, JSON.stringify({ schemaVersion: "0.1.0", records: noiseBehaviors }, null, 2) + "\n");
console.log(`Wrote ${noiseBehaviors.length} records to ${output.pathname}`);