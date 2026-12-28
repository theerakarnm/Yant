// Publishes the two tarballs of a release: node scripts/publish-packages.mts <folder>
// The publish job runs this with plain Node and without an install, so only node: modules and local files are imported.
// Node has import.meta.main since 24.2, and without it this file would do nothing and still exit with 0.
// It can be repeated: a package that the registry already has with the same content is not published again.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { type NpmLogin, type NpmResult, npm } from "./npm.mts";
import {
  type PublishedPackage,
  publishedPackages,
  REGISTRY,
  SCOPE,
  type Tarball,
  tarballsIn,
} from "./published-packages.mts";

export type VersionState = "absent" | "identical" | "different";

/** Whether the registry has this version, and with this content. Only a clear answer counts, so any doubt is an error. */
export function versionState(
  view: (args: readonly string[]) => NpmResult,
  name: string,
  version: string,
  integrity: string,
): VersionState {
  const known = view(["view", name, "versions", "--json"]);
  if (known.status !== 0) {
    const code = errorCode(known);
    if (code === "E404") return "absent";
    throw new Error(`the registry did not say which versions of ${name} it has: ${code}`);
  }
  const answer = json(known.stdout);
  // npm gives a single version as text and not as a list.
  const versions: unknown = typeof answer === "string" ? [answer] : answer;
  if (!Array.isArray(versions) || !versions.every((entry) => typeof entry === "string"))
    throw new Error(`the registry gave no list of versions for ${name}`);
  if (!versions.includes(version)) return "absent";

  const listed = view(["view", `${name}@${version}`, "dist.integrity", "--json"]);
  if (listed.status !== 0) throw new Error(`the registry lists ${name} ${version} but fails: ${errorCode(listed)}`);
  const found = json(listed.stdout);
  if (typeof found !== "string" || !found.startsWith("sha512-"))
    throw new Error(`the registry lists ${name} ${version} without a SHA-512 integrity`);
  return found === integrity ? "identical" : "different";
}

/** npm prints its errors as JSON too. The code is the only part that is printed, because the rest is free text. */
function errorCode({ stdout }: NpmResult): string {
  const answer = json(stdout);
  if (typeof answer === "object" && answer !== null && "error" in answer) {
    const { error } = answer;
    if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "string")
      return error.code;
  }
  return "npm gave no error code";
}

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // No caller accepts undefined, so text that is not JSON ends in an error that says what is missing.
    return undefined;
  }
}

/** The packages to publish, in order. Every state that a normal or a repeated run cannot reach is an error. */
export function publishPlan(contracts: VersionState, report: VersionState): PublishedPackage[] {
  if (contracts === "absent" && report === "absent") return [...publishedPackages];
  if (contracts === "identical" && report === "absent") return [publishedPackages[1]];
  if (contracts === "identical" && report === "identical") return [];
  throw new Error(`nothing is published: the contracts are ${contracts} and the report is ${report} in the registry`);
}

export interface Release {
  folder: string;
  registry: string;
  token: string;
  /** From the job that checked the tarballs, in publishing order. */
  sha256: readonly [contracts: string, report: string];
}

export function release({ folder, registry, token, sha256 }: Release): void {
  const tarballs = tarballsIn(folder);
  for (const [index, { name, path }] of tarballs.entries()) {
    if (createHash("sha256").update(readFileSync(path)).digest("hex") !== sha256[index])
      throw new Error(`the SHA-256 of ${name} is not the one of the checked tarball`);
  }

  // npm puts the token in, so it is in no file.
  const host = registry.replace(/^https?:/, "");
  const login: NpmLogin = {
    npmrc: `${SCOPE}:registry=${registry}\n${host}/:_authToken=\${NODE_AUTH_TOKEN}\n`,
    token,
  };
  const temp = mkdtempSync(join(tmpdir(), "yant-publish-"));
  try {
    writeFileSync(join(temp, "package.json"), '{ "private": true, "type": "module" }\n');
    // Both questions come before the first upload, so an unexpected answer leaves the registry as it was.
    const [contracts, report] = tarballs.map((tarball) =>
      versionState((args) => npm(args, temp, login), tarball.name, tarball.version, integrityOf(tarball)),
    );
    if (contracts === undefined || report === undefined) throw new Error("a release has two packages");
    const plan = publishPlan(contracts, report);
    console.log(`the contracts are ${contracts} and the report is ${report} in the registry`);

    for (const tarball of tarballs.filter(({ name }) => plan.some((planned) => planned.name === name))) {
      const file = basename(tarball.path);
      copyFileSync(tarball.path, join(temp, file));
      npmOrFail(["publish", `./${file}`, "--ignore-scripts"], temp, login);
      console.log(`published ${tarball.name} ${tarball.version}`);
    }
    checkInstall(temp, tarballs, login);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** Installs both packages from the registry, the way a host does, and imports them. */
function checkInstall(project: string, tarballs: readonly Tarball[], login: NpmLogin): void {
  const packages = tarballs.map(({ name, version }) => `${name}@${version}`);
  npmOrFail(["install", "--ignore-scripts", "--no-audit", "--no-fund", ...packages], project, login);
  const { packages: installed } = JSON.parse(readFileSync(join(project, "package-lock.json"), "utf8"));
  for (const tarball of tarballs) {
    if (installed[`node_modules/${tarball.name}`]?.integrity !== integrityOf(tarball))
      throw new Error(`the installed ${tarball.name} is not the tarball of this release`);
  }

  const [contracts, report] = publishedPackages;
  writeFileSync(
    join(project, "main.js"),
    `import { auditResultV1Schema } from "${contracts.name}";
import { buildReportModel } from "${report.name}";
if (typeof auditResultV1Schema !== "object" || typeof buildReportModel !== "function") process.exit(1);
`,
  );
  // The installed code is ours and has a dependency that is not, so it does not get the token.
  const { NODE_AUTH_TOKEN: _token, ...env } = process.env;
  const { status, stderr } = spawnSync("node", ["main.js"], { cwd: project, env, encoding: "utf8" });
  if (status !== 0) throw new Error(`the installed packages do not import: ${stderr}`);
  console.log("installed both packages from the registry and imported them");
}

function npmOrFail(args: readonly string[], cwd: string, login: NpmLogin): void {
  const { status, stderr } = npm(args, cwd, login);
  if (status !== 0) throw new Error(`npm ${args[0]} failed: ${stderr}`);
}

const integrityOf = ({ path }: Tarball): string =>
  `sha512-${createHash("sha512").update(readFileSync(path)).digest("base64")}`;

if (import.meta.main) {
  const [folder] = process.argv.slice(2);
  const { NODE_AUTH_TOKEN: token, CONTRACTS_SHA256, REPORT_SHA256, GITHUB_REF } = process.env;
  if (folder === undefined || !token || !CONTRACTS_SHA256 || !REPORT_SHA256)
    throw new Error("usage: publish-packages.mts <folder>, with NODE_AUTH_TOKEN, CONTRACTS_SHA256 and REPORT_SHA256");
  for (const { version } of tarballsIn(folder)) {
    if (GITHUB_REF !== `refs/tags/v${version}`) throw new Error(`only the run of the tag v${version} may publish`);
  }
  release({ folder, registry: REGISTRY, token, sha256: [CONTRACTS_SHA256, REPORT_SHA256] });
}
