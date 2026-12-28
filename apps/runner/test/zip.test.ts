import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { jobOutputV1Schema } from "@yant/contracts";
import { INTAKE_LIMITS } from "@yant/sandbox";
import {
  CLI,
  comparable,
  engineEnv,
  fakeGithubToken,
  leftovers,
  makeStore,
  RUNNER,
  readFailure,
  readResult,
  run,
  runCli,
  runRunner,
  scan,
  setUpScans,
  skipGitleaks,
  snapshot,
  temp,
} from "../../cli/test/helpers.ts";
import { folderEntries, writeZip, type ZipEntry } from "../../cli/test/zip-writer.ts";

setUpScans();

/** A store whose input is a zip: the given one, or one of the sample repo. */
function makeZipStore({ sample = "clean", secret = "", zip, manifest = {} }: ZipStoreOptions = {}) {
  const made = makeStore(sample, secret, { inputKey: "input.zip", ...manifest });
  const input = join(made.store, "input.zip");
  writeFileSync(input, zip ?? writeZip(folderEntries(join(made.store, "input"))));
  return { ...made, input, output: join(made.store, "result.json"), args: [made.manifestPath, "--store", made.store] };
}
interface ZipStoreOptions {
  sample?: string;
  secret?: string;
  zip?: Uint8Array;
  manifest?: Record<string, unknown>;
}
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));
const sha256 = (path: string) => new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex");
const badChecksum = { crc: 1 };

test.skipIf(skipGitleaks)("AC-9: a good zip gives a result with the job ID and the project label", async () => {
  const token = fakeGithubToken();
  const manifest = { projectLabel: "ร้านค้า", outputKey: "results/new/result.json" };
  const { store, args, jobId } = makeZipStore({ sample: "leaky", secret: token, manifest });
  const [cli, { exitCode, stdout, stderr }] = await Promise.all([scan(join(store, "input")), runRunner(args)]);
  expect({ exitCode, stdout }, stderr).toEqual({ exitCode: 0, stdout: "" });
  const output = join(store, "results/new/result.json");
  const result = readResult(output);
  expect(jobOutputV1Schema.parse(readJson(output))).toEqual(result);
  expect(result).toMatchObject({ kind: "audit-result", jobId, projectLabel: "ร้านค้า" });
  expect(result.findings).toHaveLength(1);
  expect(comparable(result)).toEqual(comparable(cli.result));
  expect(JSON.stringify(result) + stderr).not.toContain(token.slice(4, 16));
  expect(readdirSync(join(store, "results/new"))).toEqual(["result.json"]);
});

test("a result has no project label when the manifest has none", async () => {
  const { args, output } = makeZipStore();
  expect((await runRunner(args)).exitCode).toBe(0);
  expect(readResult(output)).not.toHaveProperty("projectLabel");
});

test.each<[string, string, (store: string) => string]>([
  ["a file that is not a zip", "input_not_zip", () => "manifest.json"],
  [
    "a damaged zip",
    "zip_corrupt",
    (store) => {
      writeFileSync(join(store, "bad.zip"), writeZip([{ name: "a.ts", local: badChecksum, central: badChecksum }]));
      return "bad.zip";
    },
  ],
  [
    "a directory without files",
    "input_no_files",
    (store) => {
      mkdirSync(join(store, "empty"));
      return "empty";
    },
  ],
])("AC-9: %s gives a failure with the job ID in place of an older result", async (_name, code, addInput) => {
  const { store, manifestPath, jobId } = makeStore("clean");
  const manifest = Object.assign({}, readJson(manifestPath), { inputKey: addInput(store) });
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const output = join(store, "result.json");
  writeFileSync(output, "older");
  const files = readdirSync(store).sort();
  const { exitCode, stdout, stderr } = await runRunner([manifestPath, "--store", store]);
  const failure = readFailure(output);
  expect(jobOutputV1Schema.parse(readJson(output))).toEqual(failure);
  expect(failure).toMatchObject({ kind: "audit-failure", jobId, code });
  expect({ exitCode, stdout, stderr }).toEqual({
    exitCode: 3,
    stdout: "",
    stderr: `yant-runner: input rejected (${code}): ${failure.message}\n`,
  });
  expect(readdirSync(store).sort()).toEqual(files);
});

test("a failure that cannot be written is an engine error", async () => {
  // The name fits, but not with the ending of the partial file.
  const { store, args } = makeZipStore({ zip: Buffer.from("no zip"), manifest: { outputKey: "r".repeat(250) } });
  const before = snapshot(store);
  const { exitCode, stdout, stderr } = await runRunner(args);
  expect({ exitCode, stdout }).toEqual({ exitCode: 2, stdout: "" });
  expect(stderr).toStartWith("yant-runner: engine error: ");
  expect(snapshot(store)).toEqual(before);
});

describe("AC-19: limits of a job", () => {
  test.each([
    ["a directory", "input"],
    ["a zip", "input.zip"],
  ])("a lower number of files applies to %s", async (_name, inputKey) => {
    const { args, output } = makeZipStore({ manifest: { inputKey, limits: { maxFiles: 2 } } });
    const { exitCode, stderr } = await runRunner(args);
    expect(exitCode, stderr).toBe(3);
    const failure = readFailure(output);
    expect(failure).toMatchObject({ code: "input_too_many_files", limit: { name: "maxFiles", max: 2 } });
    expect(failure.message).toBe("The project has more than 2 files.");
  });

  test.each([
    ["maxArchiveBytes", "zip_too_large"],
    ["maxEntries", "zip_too_many_entries"],
    ["maxTotalBytes", "input_too_large"],
    ["maxPathBytes", "zip_path_too_long"],
    ["maxPathDepth", "zip_path_too_long"],
  ])("a lower %s applies", async (name, code) => {
    const { args, output } = makeZipStore({ manifest: { limits: { [name]: 1 } } });
    expect((await runRunner(args)).exitCode).toBe(3);
    expect(readJson(output)).toMatchObject({ code, limit: { name, max: 1 } });
  });

  test("a lower maxFileBytes leaves files out with a note", async () => {
    const { args, output } = makeZipStore({ manifest: { limits: { maxFileBytes: 150 } } });
    expect((await runRunner(args)).exitCode).toBe(0);
    expect(readResult(output).stages[0]?.coverageNote).toContain("over 150 bytes");
  });

  test("the defaults themselves are allowed", async () => {
    const { args, output } = makeZipStore({ manifest: { limits: INTAKE_LIMITS } });
    const { exitCode, stderr } = await runRunner(args);
    expect(exitCode, stderr).toBe(0);
    expect(readResult(output).kind).toBe("audit-result");
  });

  const names = Object.entries(INTAKE_LIMITS).map(([name, max]) => [name, max] as const);
  test.each(names)("%s above the default is an invalid manifest", async (name, max) => {
    // The input is missing, so the message shows that the limits are checked before anybody looks at it.
    const { store, args } = makeZipStore({ manifest: { inputKey: "nothing", limits: { [name]: max + 1 } } });
    const before = snapshot(store);
    const { exitCode, stdout, stderr } = await runRunner(args);
    expect({ exitCode, stdout, stderr }).toEqual({
      exitCode: 2,
      stdout: "",
      stderr: `yant-runner: the manifest is not a valid JobManifestV1 (limits.${name}: too_big)\n`,
    });
    expect(snapshot(store)).toEqual(before);
  });

  const marker = "hunter-marker";
  test.each<[string, unknown, string]>([
    ["an unknown key", { [marker]: 1 }, "limits: unrecognized_keys"],
    ["no object", [marker], "limits: invalid_type"],
    ["null", null, "limits: invalid_type"],
    ["a text as a number", { maxFiles: marker }, "limits.maxFiles: invalid_type"],
    ["zero", { maxFiles: 0 }, "limits.maxFiles: too_small"],
    ["a negative number", { maxFiles: -1 }, "limits.maxFiles: too_small"],
    ["half a file", { maxFiles: 1.5 }, "limits.maxFiles: invalid_type"],
    ["null for one limit", { maxFiles: null }, "limits.maxFiles: invalid_type"],
    [
      "two limits above the default",
      { maxFiles: 1e6, maxPathDepth: 65 },
      "maxFiles: too_big; limits.maxPathDepth: too_big",
    ],
  ])("%s is an invalid manifest", async (_name, limits, message) => {
    const { store, args } = makeZipStore({ manifest: { limits } });
    const before = snapshot(store);
    const { exitCode, stdout, stderr } = await runRunner(args);
    expect({ exitCode, stdout }).toEqual({ exitCode: 2, stdout: "" });
    expect(stderr).toContain(message);
    expect(stderr).not.toContain(marker);
    expect(snapshot(store)).toEqual(before);
  });
});

test.each<[string, string, (input: string) => void]>([
  ["the same key", "input.zip", () => {}],
  ["the key in another case, on a disk that ignores case", "INPUT.zip", () => {}],
  ["a hardlink", "hardlink.zip", (input) => linkSync(input, join(input, "../hardlink.zip"))],
])("an output that is the input zip, as %s, never changes the zip", async (_name, outputKey, prepare) => {
  const { args, input } = makeZipStore({ manifest: { outputKey } });
  prepare(input);
  const before = sha256(input);
  const isSameFile = existsSync(join(input, "..", outputKey));
  const { exitCode, stderr } = await runRunner(args);
  expect(exitCode, stderr).toBe(isSameFile ? 2 : 0);
  if (isSameFile) expect(stderr).toBe("yant-runner: outputKey must be a file outside the input\n");
  expect(sha256(input)).toBe(before);
});

describe("AC-20: names of a rejected archive", () => {
  const marker = "MarkerInEveryName";
  const name = `${marker}/${marker}.ts`;
  test.each<[string, ZipEntry[]]>([
    ["zip_unsafe_path", [{ name }, { name: `../${marker}.ts` }]],
    ["zip_duplicate_name", [{ name }, { name }]],
    ["zip_inconsistent", [{ name, local: { name: name.replace(".ts", ".js") } }]],
    ["zip_corrupt", [{ name, local: badChecksum, central: badChecksum }]],
    ["zip_encrypted", [{ name, flags: 1 }]],
    ["zip_unsupported_method", [{ name, method: 12 }]],
    ["zip_path_too_long", [{ name: `${name}/${marker.repeat(16)}` }]],
    ["input_no_files", [{ name: `${marker}.png`, content: "\0" }]],
  ])("are not in the output of %s", async (code, entries) => {
    const { args, input, output } = makeZipStore({ zip: writeZip(entries, { comment: marker }) });
    const [runner, cli] = await Promise.all([runRunner(args), runCli(["scan", input])]);
    const payload = readFileSync(output, "utf8");
    const { message } = readFailure(output);
    const rejected = (app: string) => `${app}: input rejected (${code}): ${message}\n`;
    expect(runner).toEqual({ exitCode: 3, stdout: "", stderr: rejected("yant-runner") });
    expect(cli).toEqual({ exitCode: 3, stdout: "", stderr: rejected("yant") });
    expect(payload + runner.stderr + cli.stderr).not.toContain(marker);
  });
});

describe("AC-8: the temp folder is removed and the zip is unchanged", () => {
  /** Takes seconds to unpack, so the limit and the signal come long before the last file. */
  let largeZip: Buffer;
  beforeAll(() => {
    largeZip = writeZip(Array.from({ length: 50_000 }, (_, file) => ({ name: `${file}.ts`, content: "x", method: 0 })));
  });
  const privateTemp = () => mkdtempSync(join(temp, "engine-"));

  test.each<[string, number, () => ZipStoreOptions, Record<string, unknown>]>([
    ["success", 0, () => ({}), { kind: "audit-result" }],
    [
      "a rejection",
      3,
      () => ({ zip: writeZip([{ name: "a.ts" }, { name: "b.ts", flags: 1 }]) }),
      { code: "zip_encrypted" },
    ],
    [
      "a rejection after the first files are written",
      3,
      () => ({ zip: writeZip([{ name: "a.ts" }, { name: "b.ts", local: badChecksum, central: badChecksum }]) }),
      { code: "zip_corrupt" },
    ],
    [
      "a timeout",
      3,
      () => ({ zip: largeZip, manifest: { budget: { maxMinutes: 1e-9 } } }),
      { code: "input_timeout", limit: { name: "maxExtractSeconds", max: 0.001 } },
    ],
  ])("after %s", async (_name, code, options, expected) => {
    const { args, input, output } = makeZipStore(options());
    const before = sha256(input);
    const TMPDIR = privateTemp();
    const { exitCode, stderr } = await run([RUNNER, ...args], { env: { TMPDIR } });
    expect(exitCode, stderr).toBe(code);
    expect(readJson(output)).toMatchObject(expected);
    expect(readdirSync(TMPDIR)).toEqual([]);
    expect(sha256(input)).toBe(before);
  });

  test.each(["yant-runner", "yant"])("after SIGTERM while %s unpacks", async (app) => {
    const { store, args, input } = makeZipStore({ zip: largeZip });
    const before = snapshot(store);
    const TMPDIR = privateTemp();
    const child = Bun.spawn(app === "yant" ? [CLI, "scan", input, "--out", join(store, "out")] : [RUNNER, ...args], {
      env: { ...process.env, ...engineEnv, TMPDIR },
      stdout: "pipe",
      stderr: "pipe",
    });
    const isUnpacking = () => readdirSync(TMPDIR).some((name) => existsSync(join(TMPDIR, name, "scan/source/0.ts")));
    while (child.exitCode === null && !isUnpacking()) await Bun.sleep(1);
    child.kill("SIGTERM");
    const [exitCode, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    // Both apps log the number of files after the last one, so an empty log proves that the signal came before that.
    expect({ exitCode, stdout, stderr }).toEqual({ exitCode: 143, stdout: "", stderr: "" });
    expect(readdirSync(TMPDIR)).toEqual([]);
    expect(snapshot(store)).toEqual(before);
  });
});

test("no scan above left a copy behind", () => {
  expect(leftovers()).toEqual([]);
});
