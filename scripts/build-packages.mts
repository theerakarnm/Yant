// Emits dist/ for the publishable packages, plus the manifest that dist/ is packed from.
// In the workspace "exports" points at TypeScript source; only the packed manifest points at built files.
import { rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { $ } from "bun";

const root = fileURLToPath(new URL("..", import.meta.url));
const publicPackages = ["packages/contracts", "packages/core"];

const manifests = new Map<string, { version: string }>();
for (const dir of publicPackages) {
  const manifest = await Bun.file(`${root}/${dir}/package.json`).json();
  manifests.set(manifest.name, manifest);
}

for (const dir of publicPackages) {
  const { exports: _source, dependencies = {}, ...rest } = await Bun.file(`${root}/${dir}/package.json`).json();
  await rm(`${root}/${dir}/dist`, { recursive: true, force: true });
  await $`bun x --no-install tsc -p ${root}/${dir}/tsconfig.build.json`;
  for (const [name, range] of Object.entries(dependencies)) {
    if (range === "workspace:*")
      dependencies[name] = manifests.get(name)?.version ?? fail(`${dir}: ${name} is not built`);
  }
  const manifest = { ...rest, exports: { ".": { types: "./index.d.ts", default: "./index.js" } }, dependencies };
  await Bun.write(`${root}/${dir}/dist/package.json`, `${JSON.stringify(manifest, null, 2)}\n`);
}

function fail(message: string): never {
  throw new Error(message);
}
