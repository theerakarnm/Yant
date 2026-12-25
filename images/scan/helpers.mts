import { afterAll } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run, setUpScans, temp } from "../../apps/cli/test/helpers.ts";

const engine = process.env.CONTAINER_ENGINE ?? "docker";
const names: string[] = [];

export function container(...args: string[]) {
  const name = `yant-image-test-${process.pid}-${names.length}`;
  names.push(name);
  const flags = ["--rm", "--name", name, "--platform", "linux/amd64", "--network", "none", "--ulimit", "core=0"];
  return run([engine, "run", ...flags, ...args]);
}

/** Every file that starts containers calls this once. */
export function setUpContainers(): void {
  // A container outlives a test that times out, and the engine waits 10 seconds before it kills one.
  afterAll(() => run([engine, "rm", "--force", ...names], { cwd: import.meta.dir }), 60_000);
  setUpScans();
}

/** Without these flags the scanned repo can add packages, stop the scan or hide findings. */
export const NPM_PLUGINS = [
  "--x-no-default-plugins",
  "--x-plugins",
  "javascript/packagelockjson,javascript/pnpmlock,javascript/yarnlock,javascript/bunlock",
];
export const NO_REPO_CONFIG = ["--config", "/dev/null"];
export const OSV_COMMAND = [
  ...["scan", "source", "--offline", "--no-ignore", ...NO_REPO_CONFIG, "--recursive", "--all-packages"],
  ...[...NPM_PLUGINS, "--format", "json", "--output-file", "/work/report", "./source"],
];

export interface OsvPackage {
  package: { name: string; version: string };
  dependency_groups?: string[];
  groups?: { ids: string[]; aliases: string[]; max_severity: string }[];
}
interface OsvScan {
  files: Record<string, string>;
  args?: string[];
  /** Replaces the database in the image. */
  dataRoot?: string;
}

/** Runs the osv-scanner of the image on invented files. `report` is missing when the tool wrote none. */
export async function osvScan({ files, args = OSV_COMMAND, dataRoot }: OsvScan) {
  const work = mkdtempSync(join(temp, "osv-"));
  chmodSync(work, 0o777); // The image runs as another user, which writes the report here.
  mkdirSync(join(work, "source"));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(work, "source", name)), { recursive: true });
    writeFileSync(join(work, "source", name), content);
  }
  const data = dataRoot === undefined ? [] : ["-v", `${dataRoot}:/opt/yant/data:ro`];
  const { exitCode, stderr } = await container(
    ...["-v", `${work}:/work`, "-w", "/work", ...data],
    ...["-e", "OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY=/opt/yant/data/osv-npm"],
    ...["--entrypoint", "osv-scanner", "yant-scan", ...args],
  );
  const path = join(work, "report");
  return { exitCode, stderr, report: existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined };
}

/** The packages of a JSON report by the path of their lockfile. */
export function packagesByPath(report: { results: { source: { path: string }; packages: OsvPackage[] }[] }) {
  return Object.fromEntries(report.results.map(({ source, packages }) => [source.path, packages]));
}

/** A package-lock.json. Before version 3 npm wrote "dependencies", and since version 2 it writes "packages". */
export function packageLock(lockfileVersion: 1 | 2 | 3, packages: Record<string, Record<string, unknown>>): string {
  const installed = Object.entries(packages).map(([name, entry]) => [`node_modules/${name}`, entry]);
  return JSON.stringify({
    lockfileVersion,
    ...(lockfileVersion < 3 ? { dependencies: packages } : {}),
    ...(lockfileVersion > 1 ? { packages: { "": { name: "app" }, ...Object.fromEntries(installed) } } : {}),
  });
}
