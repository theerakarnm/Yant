// Checks the tarballs the way a host uses them: installs them in an empty project, type-checks against them, and builds
// the same report in Node and in workerd. Run "bun run build:engine" first. Needs network access to install zod.
//
//   bun run test:packed            packs into a temp folder
//   bun run test:packed <folder>   checks the tarballs that are in the folder
import { randomInt } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildReportModel } from "../packages/report/src/index.ts";
import { npm } from "./npm.mts";
import { packPackages } from "./pack-packages.mts";
import { expectedFiles, fileListProblems, forbiddenText } from "./packed-files.mts";
import { publishedPackages, tarballName } from "./published-packages.mts";

const root = fileURLToPath(new URL("..", import.meta.url));
const samples = `${root}/packages/contracts/samples/v1/valid`;
// The date of the pinned workerd. There are no compatibility flags, so nothing of Node is available.
const COMPATIBILITY_DATE = "2026-12-10";

const temp = mkdtempSync(join(tmpdir(), "yant-packed-"));
try {
  const [given] = process.argv.slice(2);
  const folder = given === undefined ? join(temp, "packed") : resolve(given);
  if (given === undefined) packPackages(folder);
  const tarballs = checkTarballs(folder);
  await checkInstalled(tarballs);
  checkOldestZod(tarballs);
} finally {
  rmSync(temp, { recursive: true, force: true });
}

/** AC-17. Returns the paths of the tarballs, contracts first. */
function checkTarballs(folder: string): string[] {
  const again = join(temp, "again");
  packPackages(again);
  const names = readdirSync(again).sort();
  same("the files in the folder", readdirSync(folder).sort(), names);
  for (const name of names) {
    if (!readFileSync(join(again, name)).equals(readFileSync(join(folder, name))))
      fail(`${name} differs from a second pack of the same build`);
  }
  console.log("AC-17: packing twice gives the same bytes");

  const unpacked = join(temp, "unpacked");
  const tarballs: string[] = [];
  for (const { dir, name } of publishedPackages) {
    const { version } = JSON.parse(readFileSync(`${root}/${dir}/package.json`, "utf8"));
    const tarball = join(folder, tarballName(name, version));
    tarballs.push(tarball);

    const listed = run(["tar", "-tzf", tarball]).stdout.trim().split("\n");
    const schemas = dir === "packages/contracts" ? readdirSync(`${root}/${dir}/schemas`) : [];
    const expected = expectedFiles(readdirSync(`${root}/${dir}/src`), schemas);
    const problems = fileListProblems(
      listed.map((path) => path.replace(/^package\//, "")),
      expected,
    );

    const target = join(unpacked, dir);
    mkdirSync(target, { recursive: true });
    run(["tar", "-xzf", tarball, "-C", target]);
    const files = new Map(expected.map((file) => [file, readFileSync(join(target, "package", file), "utf8")]));
    problems.push(...forbiddenText(files));
    if (problems.length > 0) fail(`${name}: ${problems.join(", ")}`);

    const manifest = JSON.parse(files.get("package.json") ?? "");
    same(`the fields of ${name}`, Object.keys(manifest).sort(), [
      "dependencies",
      "exports",
      "files",
      "license",
      "name",
      "publishConfig",
      "repository",
      "type",
      "version",
    ]);
    same(`the identity of ${name}`, [manifest.name, manifest.version], [name, version]);
    console.log(
      `AC-17: ${name} has exactly the ${expected.length} allowed files, and none names the workspace or a test`,
    );
  }
  checkSecrets(unpacked);
  return tarballs;
}

function checkSecrets(folder: string): void {
  if (Bun.which("gitleaks") === null && !process.env.CI) {
    console.warn("SKIPPED: gitleaks is not on PATH, so the tarballs were not searched for secrets.");
    return;
  }
  // Leaks and crashes both exit with 1 by default.
  const FOUND = 99;
  const scan = (target: string) => {
    const { GITLEAKS_CONFIG: _file, GITLEAKS_CONFIG_TOML: _text, ...env } = process.env;
    const flags = ["--no-banner", "--no-color", "--redact=100", "--ignore-gitleaks-allow", `--exit-code=${FOUND}`];
    return Bun.spawnSync(["gitleaks", "dir", ".", ...flags], { cwd: target, env, stderr: "ignore" }).exitCode;
  };
  // A tool that finds nothing anywhere would pass too. The token is made here, so no file in this repo looks like one.
  const planted = join(temp, "planted");
  mkdirSync(planted);
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz0123456789";
  const token = Array.from({ length: 36 }, () => alphabet[randomInt(alphabet.length)]).join("");
  writeFileSync(join(planted, "index.js"), `const token = "${["gh", "p_"].join("")}${token}";\n`);
  same("the exit code of gitleaks for a planted token", scan(planted), FOUND);
  same("the exit code of gitleaks for the tarballs", scan(folder), 0);
  console.log("AC-17: gitleaks finds nothing in the unpacked tarballs");
}

/** AC-16. */
async function checkInstalled(tarballs: readonly string[]): Promise<void> {
  const project = install("project", tarballs);
  const sample = readFileSync(`${samples}/audit-result/every-field-and-value.json`, "utf8");
  writeFileSync(join(project, "sample.json"), sample);
  writeFileSync(
    join(project, "reports.js"),
    `import { auditResultV1Schema } from "@theerakarnm/yant-contracts";
import { buildReportModel } from "@theerakarnm/yant-report";
export function reports(text) {
  const result = auditResultV1Schema.parse(JSON.parse(text));
  return JSON.stringify([buildReportModel(result, "simple"), buildReportModel(result, "full")]);
}
`,
  );
  writeFileSync(
    join(project, "main.js"),
    `import { readFileSync } from "node:fs";
import schema from "@theerakarnm/yant-contracts/schemas/audit-result.v1.json" with { type: "json" };
import { reports } from "./reports.js";
if (schema.properties.kind.const !== "audit-result") throw new Error("not the schema of a result");
process.stdout.write(reports(readFileSync("sample.json", "utf8")));
`,
  );
  const expected = run(["node", "main.js"], project).stdout;
  const result = JSON.parse(sample);
  same(
    "the reports of the packages",
    expected,
    JSON.stringify([buildReportModel(result, "simple"), buildReportModel(result, "full")]),
  );
  console.log(`AC-16: Node ${run(["node", "--version"]).stdout.trim()} imports both packages and builds the reports`);

  checkTypesAndExamples(project, sample);
  await checkWorkerd(project, expected);
}

/** An empty project with the tarballs, and with one version of zod when it is given. */
function install(name: string, tarballs: readonly string[], zod?: string): string {
  const project = join(temp, name);
  mkdirSync(project);
  writeFileSync(join(project, "package.json"), '{ "private": true, "type": "module" }\n');
  const packages = [...tarballs, ...(zod === undefined ? [] : [`zod@${zod}`])];
  const { status, stderr } = npm(
    ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--save-exact", ...packages],
    project,
  );
  if (status !== 0) fail(`npm install failed: ${stderr}`);
  return project;
}

function checkTypesAndExamples(project: string, sample: string): void {
  writeFileSync(
    join(project, "consumer.ts"),
    `import { type AuditResultV1, auditResultV1Schema, type ReportModelV1 } from "@theerakarnm/yant-contracts";
import { buildReportModel, ReportInputError } from "@theerakarnm/yant-report";
const result: AuditResultV1 = auditResultV1Schema.parse({});
export const report: ReportModelV1 = buildReportModel(result, "full");
export const error: Error = new ReportInputError("sample");
// @ts-expect-error Types that did not resolve would be "any", and "any" fits here.
export const wrong: number = report.tier;
// @ts-expect-error The same for the contracts.
export const alsoWrong: number = result.jobId;
`,
  );
  // The examples of the two READMEs, taken from the tarballs, so they cannot go stale.
  const examples = publishedPackages.map(({ name }, index) => {
    const readme = readFileSync(join(project, "node_modules", name, "README.md"), "utf8");
    const code = /^```ts\n(.*?)^```$/ms.exec(readme)?.[1] ?? fail(`the README of ${name} has no example`);
    writeFileSync(join(project, `example${index}.ts`), code);
    writeFileSync(join(project, `example${index}.js`), new Bun.Transpiler({ loader: "ts" }).transformSync(code));
    return `example${index}.ts`;
  });

  // zod's types name URL, so a host needs the types of a browser, a worker or Node.
  for (const [module, moduleResolution] of [
    ["nodenext", "nodenext"],
    ["esnext", "bundler"],
  ]) {
    const compilerOptions = {
      module,
      moduleResolution,
      target: "es2023",
      lib: ["es2023", "webworker"],
      types: [],
      strict: true,
      skipLibCheck: false,
      noEmit: true,
    };
    const config = join(project, `tsconfig.${moduleResolution}.json`);
    writeFileSync(config, JSON.stringify({ compilerOptions, files: ["consumer.ts", ...examples] }));
    run([process.execPath, `${root}/node_modules/typescript/bin/tsc`, "-p", config], project);
    console.log(`AC-16: the types and both README examples compile with moduleResolution ${moduleResolution}`);
  }

  writeFileSync(
    join(project, "examples.js"),
    `import { readFileSync } from "node:fs";
import { describeOutput } from "./example0.js";
import { topFindings } from "./example1.js";
const text = readFileSync("sample.json", "utf8");
console.log(JSON.stringify([describeOutput(text), topFindings(text)]));
`,
  );
  const { score, findings } = JSON.parse(sample);
  const [output, titles] = JSON.parse(run(["node", "examples.js"], project).stdout);
  same(
    "the README example of the contracts",
    output,
    `score ${score.overall}, complete: ${score.complete}, findings: ${findings.length}`,
  );
  if (titles.length === 0) fail("the README example of the report found nothing");
  console.log("AC-16: both README examples run in Node");
}

async function checkWorkerd(project: string, expected: string): Promise<void> {
  // The controls first: without them, a bundler that quietly fills in Node modules would look like a pass.
  for (const name of ["node:fs", "fs"]) {
    writeFileSync(
      join(project, "control.js"),
      `import { readFileSync } from "${name}";\nexport const read = readFileSync;\n`,
    );
    if (
      await bundle(join(project, "control.js")).then(
        () => true,
        () => false,
      )
    )
      fail(`a browser bundle with an import of ${name} did not fail`);
  }
  const worker = join(temp, "worker");
  mkdirSync(worker);
  writeFileSync(join(worker, "reports.js"), await bundle(join(project, "reports.js")));
  console.log("AC-16: the browser bundle needs no Node module, and one that does cannot be built");

  const workerd = `${root}/node_modules/.bin/workerd`;
  const version = Bun.spawnSync([workerd, "--version"], { timeout: 60_000, killSignal: "SIGKILL" });
  if (version.exitCode !== 0)
    fail("workerd --version did not answer. On macOS some workerd binaries hang on an external drive.");

  cpSync(join(project, "sample.json"), join(worker, "sample.json"));
  writeFileSync(
    join(worker, "worker.js"),
    `import expected from "expected";
import sample from "sample";
import { reports } from "reports.js";
export default {
  test() {
    if (reports(sample) !== expected) throw new Error("the reports differ from those of Node");
  },
};
`,
  );
  writeFileSync(
    join(worker, "config.capnp"),
    `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = .main)]);
const main :Workerd.Worker = (
  modules = [
    (name = "worker.js", esModule = embed "worker.js"),
    (name = "reports.js", esModule = embed "reports.js"),
    (name = "sample", text = embed "sample.json"),
    (name = "expected", text = embed "expected.json"),
  ],
  compatibilityDate = "${COMPATIBILITY_DATE}",
);
`,
  );
  const runWorker = (text: string) => {
    writeFileSync(join(worker, "expected.json"), text);
    return Bun.spawnSync([workerd, "test", "config.capnp"], { cwd: worker, timeout: 60_000, killSignal: "SIGKILL" });
  };
  const good = runWorker(expected);
  if (good.exitCode !== 0) fail(`the worker failed: ${good.stderr}`);
  const bad = runWorker(`${expected} `);
  if (bad.exitCode === 0 || !bad.stderr.toString().includes("the reports differ")) fail("the worker compares nothing");
  console.log(
    `AC-16: ${version.stdout.toString().split("\n")[0]} builds the same reports, byte for byte, without flags`,
  );
}

/** Bundles for the browser. Bun would fill in many Node modules by itself, so any import of one is an error here. */
async function bundle(entry: string): Promise<string> {
  const { outputs } = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    plugins: [
      {
        name: "no-builtins",
        setup(build) {
          build.onResolve({ filter: /.*/ }, ({ path }) => {
            if (isBuiltin(path) || /^(node|bun):/.test(path)) throw new Error(`${path} is not available in a browser`);
            return undefined;
          });
        },
      },
    ],
  });
  const [output] = outputs;
  return (await output?.text()) ?? fail("the bundle is empty");
}

/** The oldest zod that the range allows has to accept every valid payload too. */
function checkOldestZod(tarballs: readonly string[]): void {
  const { dependencies } = JSON.parse(readFileSync(`${root}/packages/contracts/package.json`, "utf8"));
  const oldest = /^\^(\d+\.\d+\.\d+)$/.exec(dependencies.zod)?.[1] ?? fail("the range of zod is not ^x.y.z");
  const project = install("oldest-zod", tarballs, oldest);
  const installed = readdirSync(project, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith("node_modules/zod/package.json"))
    .map((path) => JSON.parse(readFileSync(join(project, path), "utf8")).version);
  same("the installed versions of zod", installed, [oldest]);
  cpSync(`${samples}/job-manifest/full.json`, join(project, "manifest.json"));
  writeFileSync(
    join(project, "main.js"),
    `import { readFileSync } from "node:fs";
import { jobManifestV1Schema } from "@theerakarnm/yant-contracts";
const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
jobManifestV1Schema.parse({ ...manifest, projectLabel: "\\u{1F600}".repeat(61) });
`,
  );
  run(["node", "main.js"], project);
  console.log(`AC-16: with zod ${oldest}, the oldest one allowed, a label of 61 emoji is valid`);
}

function run(command: string[], cwd = temp): { stdout: string } {
  const { exitCode, stdout, stderr } = Bun.spawnSync(command, { cwd });
  if (exitCode !== 0) fail(`${command.join(" ")} exited with ${exitCode}: ${stdout}${stderr}`);
  return { stdout: stdout.toString() };
}

function same(what: string, actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    fail(`${what}: ${JSON.stringify(actual)} instead of ${JSON.stringify(expected)}`);
}

function fail(message: string): never {
  throw new Error(message);
}
