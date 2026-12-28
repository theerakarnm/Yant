// Packs the built packages, installs the tarballs in an empty project and imports them in plain Node.
// Run "bun run build:engine" first. Needs network access to install zod.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { $ } from "bun";

const root = fileURLToPath(new URL("..", import.meta.url));
const project = await mkdtemp(join(tmpdir(), "yant-packed-"));
try {
  for (const name of ["contracts", "report"]) {
    await $`bun pm pack --destination ${project} --quiet`.cwd(`${root}/packages/${name}/dist`).quiet();
  }
  await Bun.write(`${project}/package.json`, '{ "private": true, "type": "module" }');
  const tarballs = (await Array.fromAsync(new Bun.Glob("*.tgz").scan(project))).map((name) => `./${name}`);
  await $`npm install --no-audit --no-fund ${tarballs}`.cwd(project).quiet();
  await Bun.write(
    `${project}/main.js`,
    `import { auditResultV1Schema } from "@theerakarnm/yant-contracts";
import { buildReportModel } from "@theerakarnm/yant-report";
if (typeof buildReportModel !== "function" || auditResultV1Schema.safeParse({}).success) process.exit(1);
console.log("packed packages import in Node " + process.version);
`,
  );
  await $`node main.js`.cwd(project);
} finally {
  await rm(project, { recursive: true, force: true });
}
