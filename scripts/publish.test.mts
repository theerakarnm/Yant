import { afterAll, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type NpmResult, npm } from "./npm.mts";
import { publishPlan, type VersionState, versionState } from "./publish-packages.mts";
import { publishedPackages, tarballsIn } from "./published-packages.mts";

setDefaultTimeout(120_000); // Every case with a registry starts npm several times.

const [contracts, report] = publishedPackages;
const scripts = fileURLToPath(new URL(".", import.meta.url));

describe("what to publish", () => {
  test.each<[VersionState, VersionState, string[]]>([
    ["absent", "absent", [contracts.name, report.name]],
    ["identical", "absent", [report.name]],
    ["identical", "identical", []],
  ])("contracts %s and report %s", (first, second, names) => {
    expect(publishPlan(first, second).map(({ name }) => name)).toEqual(names);
  });

  test.each<[VersionState, VersionState]>([
    ["absent", "identical"],
    ["absent", "different"],
    ["identical", "different"],
    ["different", "absent"],
    ["different", "identical"],
    ["different", "different"],
  ])("contracts %s and report %s is an error", (first, second) => {
    expect(() => publishPlan(first, second)).toThrow(`contracts are ${first} and the report is ${second}`);
  });
});

const LOCAL = `sha512-${"a".repeat(86)}==`;
const OTHER = `sha512-${"b".repeat(86)}==`;

describe("what the registry has", () => {
  const ok = (value: unknown): NpmResult => ({ status: 0, stdout: JSON.stringify(value), stderr: "" });
  const failed = (code: string): NpmResult => ({
    status: 1,
    stdout: JSON.stringify({ error: { code, summary: "", detail: "" } }),
    stderr: `npm error code ${code}`,
  });
  /** Answers the first question with `versions` and the second one with `integrity`. */
  const state = (versions: NpmResult, integrity: NpmResult = failed("E999")) =>
    versionState((args) => (args.includes("versions") ? versions : integrity), contracts.name, "0.1.0", LOCAL);

  test.each<[string, NpmResult, NpmResult | undefined, VersionState]>([
    ["no such package", failed("E404"), undefined, "absent"],
    ["only other versions", ok(["0.0.9", "0.1.1"]), undefined, "absent"],
    ["one other version, which npm gives as text", ok("0.0.9"), undefined, "absent"],
    ["the version with the same content", ok(["0.0.9", "0.1.0"]), ok(LOCAL), "identical"],
    ["only this version, as text", ok("0.1.0"), ok(LOCAL), "identical"],
    ["the version with other content", ok(["0.1.0"]), ok(OTHER), "different"],
  ])("%s", (_name, versions, integrity, expected) => {
    expect(state(versions, integrity)).toBe(expected);
  });

  test.each(["E401", "E403", "E429", "E500", "ECONNREFUSED", "ETIMEDOUT"])("%s is an error and not absent", (code) => {
    expect(() => state(failed(code))).toThrow(code);
  });

  const silent = (status: number, stdout = ""): NpmResult => ({ status, stdout, stderr: "" });
  test.each<[string, NpmResult, NpmResult | undefined]>([
    ["no answer", silent(0), undefined],
    ["an answer that is not JSON", silent(0, "<html>"), undefined],
    ["a failure that is not JSON", silent(1, "<html> E404"), undefined],
    ["a failure without a code", silent(1, '{"error":{}}'), undefined],
    ["a failure without an answer", silent(1), undefined],
    ["an exit by a signal", { status: null, stdout: '"0.0.9"', stderr: "" }, undefined],
    ["a number instead of versions", ok(1), undefined],
    ["an object instead of versions", ok({ "0.1.0": {} }), undefined],
    ["a list that holds no text", ok([1]), undefined],
    ["a listed version without an integrity", ok(["0.1.0"]), silent(0)],
    ["a listed version that is gone", ok(["0.1.0"]), failed("E404")],
    ["an integrity of another kind", ok(["0.1.0"]), ok("sha1-abc")],
    ["an integrity that is not text", ok(["0.1.0"]), ok([LOCAL])],
  ])("%s is an error", (_name, versions, integrity) => {
    expect(() => state(versions, integrity)).toThrow();
  });
});

describe("with npm and a registry on this machine", () => {
  const temp = mkdtempSync(join(tmpdir(), "yant-publish-"));
  const token = "mock-token";
  type Manifest = { version: string; dist: { integrity?: string; tarball: string } };
  type Upload = { name: string; versions: Record<string, Manifest>; _attachments: Record<string, { data: string }> };
  const stored = new Map<string, Upload>();
  const writes: string[] = [];
  let denied = "";

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const path = decodeURIComponent(new URL(request.url).pathname).slice(1);
      if (request.method === "PUT") writes.push(path);
      if (request.headers.get("authorization") !== `Bearer ${token}`) return new Response("{}", { status: 401 });
      if (path === denied) return new Response("{}", { status: 403 });
      if (request.method === "PUT") {
        stored.set(path, (await request.json()) as Upload);
        return Response.json({ ok: true });
      }
      for (const { _attachments } of stored.values()) {
        const file = Object.entries(_attachments).find(([name]) => path.endsWith(`/-/${name}`))?.[1];
        if (file) return new Response(Buffer.from(file.data, "base64"));
      }
      const found = stored.get(path);
      return found ? Response.json(found) : new Response("{}", { status: 404 });
    },
  });
  const registry = `http://127.0.0.1:${server.port}`;
  afterAll(async () => {
    await server.stop(true);
    rmSync(temp, { recursive: true, force: true });
  });
  beforeEach(() => {
    stored.clear();
    writes.length = 0;
    denied = "";
  });

  /** Two small packages with the names, versions and exports of the real ones, so npm never leaves this machine. */
  function pack(comment = ""): string {
    const folder = mkdtempSync(join(temp, "packed-"));
    for (const [{ dir, name }, code] of [
      [contracts, "export const auditResultV1Schema = {};\n"],
      [report, "export function buildReportModel() {}\n"],
    ] as const) {
      const source = mkdtempSync(join(temp, "source-"));
      const { version } = JSON.parse(readFileSync(join(scripts, "..", dir, "package.json"), "utf8"));
      const dependencies = name === report.name ? { [contracts.name]: version } : {};
      const manifest = {
        name,
        version,
        type: "module",
        exports: "./index.js",
        dependencies,
        publishConfig: { registry },
      };
      writeFileSync(join(source, "package.json"), JSON.stringify(manifest));
      writeFileSync(join(source, "index.js"), `${code}${name === report.name ? comment : ""}`);
      const { status, stderr } = npm(["pack", "--pack-destination", folder], source);
      if (status !== 0) throw new Error(stderr);
    }
    return folder;
  }
  const hashes = (folder: string) =>
    tarballsIn(folder).map(({ path }) => createHash("sha256").update(readFileSync(path)).digest("hex"));

  /** In a process of its own, because the script waits for npm and this process has to answer npm. */
  async function run(script: string, call: string, env: Record<string, string> = {}) {
    const child = Bun.spawn(
      [process.execPath, "-e", `import * as s from ${JSON.stringify(join(scripts, script))}; ${call}`],
      {
        env: { ...process.env, ...env },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [status, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    return { status, output: stdout + stderr };
  }
  const release = (folder: string, changes: Record<string, unknown> = {}) =>
    run(
      "publish-packages.mts",
      `s.release(${JSON.stringify({ folder, registry, token, sha256: hashes(folder), ...changes })})`,
    );

  test("publishes both, contracts first, then installs and imports them", async () => {
    const { status, output } = await release(pack());
    expect(status, output).toBe(0);
    expect(writes).toEqual([contracts.name, report.name]);
    expect(output).toContain("installed both packages from the registry");
    expect(output).not.toContain(token);
  });

  test("a second run publishes nothing and checks the install again", async () => {
    const folder = pack();
    await release(folder);
    writes.length = 0;
    const { status, output } = await release(folder);
    expect(status, output).toBe(0);
    expect(writes).toEqual([]);
    expect(output).toContain("installed both packages from the registry");
  });

  test("a run that stopped between the two publishes only the report", async () => {
    const folder = pack();
    await release(folder);
    stored.delete(report.name);
    writes.length = 0;
    const { status, output } = await release(folder);
    expect(status, output).toBe(0);
    expect(writes).toEqual([report.name]);
  });

  test("other content under the same version publishes nothing", async () => {
    await release(pack());
    stored.delete(contracts.name);
    writes.length = 0;
    const { status, output } = await release(pack("// changed\n"));
    expect(status).not.toBe(0);
    expect(output).toContain("contracts are absent and the report is different");
    expect(writes).toEqual([]);
  });

  test("a registry that refuses the second question publishes nothing", async () => {
    denied = report.name;
    const { status, output } = await release(pack());
    expect(status).not.toBe(0);
    expect(output).toContain("E403");
    expect(writes).toEqual([]);
  });

  test("a wrong token publishes nothing and is not printed", async () => {
    const { status, output } = await release(pack(), { token: "mock-wrong" });
    expect(status).not.toBe(0);
    expect(output).toContain("E401");
    expect(output).not.toContain("mock-wrong");
    expect(writes).toEqual([]);
  });

  test.each<[string, (right: string[]) => string[]]>([
    ["another", ([first = ""]) => [first, "0".repeat(64)]],
    ["an empty", ([first = ""]) => [first, ""]],
    ["a swapped", (right) => [...right].reverse()],
  ])("%s SHA-256 publishes nothing", async (_name, change) => {
    const folder = pack();
    const { status, output } = await release(folder, { sha256: change(hashes(folder)) });
    expect(status).not.toBe(0);
    expect(output).toContain("SHA-256");
    expect(writes).toEqual([]);
  });

  test("another file beside the tarballs publishes nothing", async () => {
    const folder = pack();
    const sha256 = hashes(folder);
    writeFileSync(join(folder, "other.tgz"), "");
    const { status, output } = await run(
      "publish-packages.mts",
      `s.release(${JSON.stringify({ folder, registry, token, sha256 })})`,
    );
    expect(status).not.toBe(0);
    expect(output).toContain("must hold exactly");
    expect(writes).toEqual([]);
  });

  test("AC-27: the dry run publishes nothing, whatever the environment says", async () => {
    const userconfig = join(temp, "caller.npmrc");
    writeFileSync(userconfig, `//127.0.0.1:${server.port}/:_authToken=${token}\n`);
    const { status, output } = await run("publish-dry-run.mts", `s.publishDryRun(${JSON.stringify(pack())})`, {
      NODE_AUTH_TOKEN: token,
      npm_config_dry_run: "false",
      npm_config_userconfig: userconfig,
      NPM_CONFIG_DRY_RUN: "false",
    });
    expect(status, output).toBe(0);
    for (const { name } of publishedPackages) expect(output).toContain(`+ ${name}@`);
    expect(writes).toEqual([]);
    expect(stored.size).toBe(0);
  });
});

describe("the import graph", () => {
  /** Every module that a script loads, directly or not. */
  function imports(file: string, seen = new Set<string>()): Set<string> {
    const code = readFileSync(join(scripts, file), "utf8");
    for (const { path } of new Bun.Transpiler({ loader: "ts" }).scanImports(code)) {
      if (seen.has(path)) continue;
      seen.add(path);
      if (path.startsWith("./")) imports(path, seen);
    }
    return seen;
  }

  test("the publish job needs no install: only node: modules and files beside the script", () => {
    const loaded = [...imports("publish-packages.mts")];
    expect(loaded).toContain("./npm.mts");
    expect(loaded.filter((name) => !name.startsWith("node:") && !/^\.\/[a-z-]+\.mts$/.test(name))).toEqual([]);
  });

  test("AC-27: the dry run never loads the script that publishes", () => {
    const release = imports("release-dry.mts");
    expect(release).toContain("./publish-dry-run.mts");
    expect(release).not.toContain("./publish-packages.mts");
  });
});
