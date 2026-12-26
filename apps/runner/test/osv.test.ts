import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { OSV_FIXTURE_PUBLISHED_AT } from "../../../fixtures/osv-db/build.mts";
import {
  comparable,
  fakeGithubToken,
  leftovers,
  makeStore,
  osvStage,
  pathWithoutOsv,
  readResult,
  runRunner,
  scan,
  setDependencies,
  setUpScans,
  skipGitleaks,
  skipOsv,
} from "../../cli/test/helpers.ts";

setUpScans();

describe.skipIf(skipGitleaks || skipOsv)("osv-scanner in the runner", () => {
  test("AC-1 / AC-10 / AC-11: finds the same packages and secret as the CLI, with the same date", async () => {
    const { store, manifestPath } = makeStore("leaky", fakeGithubToken());
    const input = join(store, "input");
    setDependencies(input, { "yant-fixture-cvss": "1.0.0", "yant-fixture-double": "1.0.0" });
    const [cli, run] = await Promise.all([scan(input), runRunner([manifestPath, "--store", store])]);
    expect(run.exitCode, run.stderr).toBe(0);
    const result = readResult(join(store, "result.json"));
    expect(result.findings.map((finding) => finding.package?.name)).toEqual([
      "yant-fixture-cvss",
      "yant-fixture-double",
      undefined,
    ]);
    expect(osvStage(result)).toMatchObject({ status: "ok", dataPublishedAt: OSV_FIXTURE_PUBLISHED_AT });
    expect(comparable(result)).toEqual(comparable(cli.result));
  });

  test("AC-7 / US-3: reports the same gap as the CLI", async () => {
    const { store, manifestPath } = makeStore("clean");
    const input = join(store, "input");
    setDependencies(join(input, "src"), { "yant-fixture-cvss": "1.0.0" });
    await Bun.write(join(input, "package-lock.json"), "{");
    const [cli, run] = await Promise.all([scan(input), runRunner([manifestPath, "--store", store])]);
    expect(run.exitCode, run.stderr).toBe(0);
    const result = readResult(join(store, "result.json"));
    expect(osvStage(result)).toMatchObject({
      status: "failed",
      coverageNote:
        "Dependencies were not fully checked: 2 file(s) without a readable lockfile: package-lock.json, package.json.",
    });
    expect(result.score).toMatchObject({ complete: false });
    expect(comparable(result)).toEqual(comparable(cli.result));
  });
});

// Only a manifest can set a budget, so this case is not with the others of the CLI. Both tools share the budget, and
// gitleaks needs enough of it to finish.
test.skipIf(skipGitleaks)("AC-8: a timeout of osv-scanner keeps the secret that gitleaks found", async () => {
  const { store, manifestPath } = makeStore("leaky", fakeGithubToken(), { budget: { maxMinutes: 8 / 60 } });
  const { exitCode, stderr } = await runRunner([manifestPath, "--store", store], { path: pathWithoutOsv("sleep 60") });
  expect(exitCode, stderr).toBe(0);
  const result = readResult(join(store, "result.json"));
  expect(osvStage(result)).toMatchObject({
    status: "timeout",
    coverageNote: expect.stringMatching(/^The scanner was stopped after \d seconds\.$/),
    dataPublishedAt: OSV_FIXTURE_PUBLISHED_AT,
  });
  expect(result.stages[0]).toMatchObject({ stage: "B2.gitleaks", status: "ok" });
  expect(result.findings.map(({ sources }) => sources)).toEqual([[{ tool: "gitleaks", ruleId: "github-pat" }]]);
  expect(result.score).toMatchObject({ complete: false, light: "amber" });
  expect(leftovers()).toEqual([]);
});
