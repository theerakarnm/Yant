import { expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { jobOutputV1Schema } from "@yant/contracts";
import {
  comparable,
  fakeGithubToken,
  leftovers,
  makeStore,
  readFailure,
  readResult,
  runRunner,
  scan,
  setUpScans,
  skipGitleaks,
  snapshot,
} from "../../cli/test/helpers.ts";
import { folderEntries, writeZip } from "../../cli/test/zip-writer.ts";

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

test.skipIf(skipGitleaks)("AC-9: a good zip gives a result with the job ID", async () => {
  const token = fakeGithubToken();
  const manifest = { outputKey: "results/new/result.json" };
  const { store, args, jobId } = makeZipStore({ sample: "leaky", secret: token, manifest });
  const [cli, { exitCode, stdout, stderr }] = await Promise.all([scan(join(store, "input")), runRunner(args)]);
  expect({ exitCode, stdout }, stderr).toEqual({ exitCode: 0, stdout: "" });
  const output = join(store, "results/new/result.json");
  const result = readResult(output);
  expect(jobOutputV1Schema.parse(readJson(output))).toEqual(result);
  expect(result).toMatchObject({ kind: "audit-result", jobId });
  expect(result.findings).toHaveLength(1);
  expect(comparable(result)).toEqual(comparable(cli.result));
  expect(JSON.stringify(result) + stderr).not.toContain(token.slice(4, 16));
  expect(readdirSync(join(store, "results/new"))).toEqual(["result.json"]);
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

test("no scan above left a copy behind", () => {
  expect(leftovers()).toEqual([]);
});
