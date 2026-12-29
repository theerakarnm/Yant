// Emits dist/ for the published packages, plus the manifest that dist/ is packed from.
// In the workspace "exports" points at TypeScript source; only the packed manifest points at built files.
import { cp, readdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { $ } from "bun";
import { forbiddenText, usePublishedNames } from "./packed-files.mts";
import { publishedPackages } from "./published-packages.mts";

const root = fileURLToPath(new URL("..", import.meta.url));

const sources = new Map<string, { name: string; version: string }>();
for (const { dir, source, name } of publishedPackages) {
  const { version } = await Bun.file(`${root}/${dir}/package.json`).json();
  sources.set(source, { name, version });
}

for (const { dir, name } of publishedPackages) {
  const source = `${root}/${dir}`;
  const dist = `${source}/dist`;
  await rm(dist, { recursive: true, force: true });
  await $`bun x --no-install tsc -p ${source}/tsconfig.build.json`;
  for (const file of await readdir(dist)) {
    const path = `${dist}/${file}`;
    await Bun.write(path, usePublishedNames(await Bun.file(path).text()));
  }

  const { version, type, license, repository, publishConfig, dependencies } = await Bun.file(
    `${source}/package.json`,
  ).json();
  const hasSchemas = dir === "packages/contracts";
  const manifest = {
    name,
    version,
    type,
    exports: {
      ".": { types: "./index.d.ts", default: "./index.js" },
      ...(hasSchemas && { "./schemas/*": "./schemas/*" }),
    },
    files: ["*.js", "*.d.ts", ...(hasSchemas ? ["schemas/*.json"] : [])],
    license,
    repository,
    publishConfig,
    dependencies: publishedDependencies(dependencies),
  };
  await Bun.write(`${dist}/package.json`, `${JSON.stringify(manifest, null, 2)}\n`);
  await cp(`${source}/README.md`, `${dist}/README.md`);
  await cp(`${root}/LICENSE`, `${dist}/LICENSE`);
  if (hasSchemas) await cp(`${source}/schemas`, `${dist}/schemas`, { recursive: true });

  const files = new Map<string, string>();
  for (const file of new Bun.Glob("**").scanSync({ cwd: dist, dot: true })) {
    files.set(file, await Bun.file(`${dist}/${file}`).text());
  }
  const problems = forbiddenText(files);
  if (problems.length > 0) throw new Error(`${dir}/dist: ${problems.join(", ")}`);
}

// An exact version, because a report and its contracts are released together.
function publishedDependencies(dependencies: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(dependencies).map(([dependency, range]) => {
      if (range !== "workspace:*") return [dependency, range];
      const target = sources.get(dependency);
      if (target === undefined) throw new Error(`${dependency} is not published, so no published package can use it`);
      return [target.name, target.version];
    }),
  );
}
