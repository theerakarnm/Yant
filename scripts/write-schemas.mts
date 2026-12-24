// Writes the JSON Schema files that non-TypeScript consumers read. A contracts test fails when they are out of date.
import { mkdir, writeFile } from "node:fs/promises";
import { renderJsonSchemas } from "../packages/contracts/src/index.ts";

const outDir = new URL("../packages/contracts/schemas/", import.meta.url);
await mkdir(outDir, { recursive: true });
for (const [name, text] of Object.entries(renderJsonSchemas())) {
  await writeFile(new URL(name, outDir), text);
}
