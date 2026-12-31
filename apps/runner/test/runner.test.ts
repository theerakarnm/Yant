import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GITLEAKS_VERSION } from "@yant/scanner-gitleaks";
import {
  comparable,
  fakeGithubToken,
  leftovers,
  makeStore,
  readResult,
  runRunner,
  scan,
  setUpScans,
  skipGitleaks,
  snapshot,
  temp,
} from "../../cli/test/helpers.ts";

setUpScans();

test.skipIf(skipGitleaks)("gives the same result as the CLI", async () => {
  const token = fakeGithubToken();
  const { store, manifestPath, jobId } = makeStore("leaky", token, { outputKey: "results/new/result.json" });
  const before = snapshot(join(store, "input"));
  const [cli, run] = await Promise.all([scan(join(store, "input")), runRunner([manifestPath, "--store", store])]);
  expect(run.exitCode, run.stderr).toBe(0);
  const text = readFileSync(join(store, "results/new/result.json"), "utf8");
  const result = readResult(join(store, "results/new/result.json"));
  expect(result.jobId).toBe(jobId);
  expect(result.findings).toHaveLength(1);
  expect(comparable(result)).toEqual(comparable(cli.result));
  expect(text + run.stdout + run.stderr).not.toContain(token.slice(4, 16));
  expect(readdirSync(join(store, "results/new"))).toEqual(["result.json"]);
  expect(snapshot(join(store, "input"))).toEqual(before);
  expect(leftovers()).toEqual([]);
});

test("the image pins the same gitleaks version as the adapter", () => {
  const dockerfile = readFileSync(join(import.meta.dir, "../../../images/scan/Dockerfile"), "utf8");
  expect(dockerfile).toContain(`/v${GITLEAKS_VERSION}/gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz`);
});

describe("rejects with exit code 2 and writes nothing", () => {
  const secretValue = fakeGithubToken();
  test.each([
    ["an input key with ..", { inputKey: "../outside" }, "inputKey"],
    ["an input key with .. inside", { inputKey: "input/../../outside" }, "inputKey"],
    ["an absolute input key", { inputKey: "/etc" }, "inputKey"],
    ["an input key through a link", { inputKey: "escape" }, "inputKey points outside"],
    ["a missing input", { inputKey: "nothing" }, "inputKey does not exist"],
    ["an output key with ..", { outputKey: "../result.json" }, "outputKey"],
    ["an absolute output key", { outputKey: "/tmp/result.json" }, "outputKey"],
    ["an output key through a link", { outputKey: "escape/new/result.json" }, "outputKey points outside"],
    ["an output key through a broken link", { outputKey: "broken/result.json" }, "broken link"],
    ["an output inside the input", { outputKey: "input/result.json" }, "outside the input"],
    ["an output that is the input", { outputKey: "input" }, "outside the input"],
    ["an output that is a directory", { outputKey: "folder" }, "is a directory"],
    ["the full tier", { tier: "full" }, 'only tier "basic"'],
    ["another stage", { stage: "deep" }, 'only tier "basic"'],
    ["an unknown schema version", { schemaVersion: 2 }, "schemaVersion"],
    ["a credential", { apiKey: secretValue }, "unrecognized_keys"],
    ["AC-31: a label with a control character", { projectLabel: `a\n${secretValue}` }, "projectLabel: invalid_format"],
    ["AC-31: a label that reverses text", { projectLabel: `a\u202e${secretValue}` }, "projectLabel: invalid_format"],
    ["AC-31: a label with a line separator", { projectLabel: `a\u2028${secretValue}` }, "projectLabel: invalid_format"],
    ["AC-31: a label of only white space", { projectLabel: " \u3000" }, "projectLabel: invalid_format"],
  ])("%s", async (_name, patch, message) => {
    const { store, manifestPath } = makeStore("clean", "", patch);
    symlinkSync(temp, join(store, "escape"));
    symlinkSync(join(temp, "no-such-folder"), join(store, "broken"));
    mkdirSync(join(store, "folder"));
    writeFileSync(join(store, "result.json"), "older");
    const before = snapshot(store);
    const { exitCode, stdout, stderr } = await runRunner([manifestPath, "--store", store]);
    expect({ exitCode, stdout }).toEqual({ exitCode: 2, stdout: "" });
    expect(stderr).toContain(message);
    expect(stderr).not.toContain(secretValue);
    expect(snapshot(store)).toEqual(before);
    expect(existsSync(join(temp, "result.json"))).toBe(false);
  });

  test.each([
    ["no arguments", []],
    ["no store", ["manifest.json"]],
    ["a missing manifest", ["missing.json", "--store", "."]],
  ])("%s", async (_name, args) => {
    expect((await runRunner(args)).exitCode).toBe(2);
  });

  test("a manifest that is not JSON", async () => {
    writeFileSync(join(temp, "broken.json"), "{");
    const { exitCode, stderr } = await runRunner(["broken.json", "--store", "."]);
    expect(exitCode).toBe(2);
    expect(stderr).toContain("not valid JSON");
  });
});
