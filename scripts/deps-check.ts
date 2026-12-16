// Boundary check for the monorepo. apps/site is public and standalone:
// it may import packages/contracts only, never other apps or data packages (AGENTS.md rule 9).

import { fileURLToPath } from "node:url";
import { Glob } from "bun";

const root = fileURLToPath(new URL("..", import.meta.url));
const files = new Glob("apps/site/src/**/*.{ts,tsx,astro,js}");
const errors: string[] = [];

for await (const file of files.scan({ cwd: root, absolute: false })) {
  const text = await Bun.file(new URL(file, `file://${root}`)).text();
  const imports = [...text.matchAll(/(?:from|import)\s*\(?['"]([^'"]+)['"]/g)].map((m) => m[1]);
  for (const spec of imports) {
    if (
      spec.includes("/apps/") ||
      spec.includes("packages/db") ||
      spec.includes("packages/queue") ||
      spec.includes("packages/sandbox")
    ) {
      errors.push(`${file}: forbidden import ${spec}`);
    }
  }
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("deps:check ok");
