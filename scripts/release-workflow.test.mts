import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

interface Step {
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}
interface Job {
  needs?: string;
  if?: string;
  uses?: string;
  secrets?: unknown;
  environment?: string;
  permissions?: Record<string, string>;
  outputs?: Record<string, string>;
  steps?: Step[];
}
interface Workflow {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  concurrency: Record<string, unknown>;
  jobs: Record<string, Job>;
}

const read = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../.github/workflows/${name}`, import.meta.url)), "utf8");
const text = read("release.yml");
const workflow = Bun.YAML.parse(text) as Workflow;
const { engine, verify, publish } = workflow.jobs;
const steps = Object.values(workflow.jobs).flatMap((job) => job.steps ?? []);
const runs = (job: Job | undefined, part: string) => job?.steps?.filter(({ run }) => run?.includes(part)) ?? [];

test("AC-27: the only secret is GITHUB_TOKEN, and only the step that publishes gets it", () => {
  expect(text.match(/secrets\b.{0,20}/g)).toEqual(["secrets.GITHUB_TOKEN }}"]);
  expect(text).not.toMatch(/github\.token|id-token/);
  const withToken = steps.filter(({ env, with: inputs }) => JSON.stringify([env, inputs]).includes("secrets."));
  expect(withToken).toEqual(runs(publish, "scripts/publish-packages.mts"));
});

test("starts on a version tag or by hand, and nothing else", () => {
  expect(workflow.on).toEqual({ push: { tags: ["v*.*.*"] }, workflow_dispatch: null });
  expect(workflow.concurrency["cancel-in-progress"]).toBe(false);
});

test("only the publish job can write, and only for a pushed tag in the environment", () => {
  expect(workflow.permissions).toEqual({ contents: "read" });
  expect(Object.keys(workflow.jobs)).toEqual(["engine", "verify", "publish"]);
  expect([engine?.permissions, verify?.permissions]).toEqual([undefined, undefined]);
  expect(publish?.permissions).toEqual({ contents: "read", packages: "write" });
  expect(publish?.if).toBe("github.event_name == 'push' && github.ref_type == 'tag'");
  expect(publish?.environment).toBe("release");
  expect([verify?.needs, publish?.needs]).toEqual(["engine", "verify"]);
});

test("nothing outside the publish job uploads to the registry", () => {
  expect(text).not.toMatch(/npm publish(?! --dry-run)/);
  expect(text.split("publish-packages.mts")).toHaveLength(2);
  expect(runs(publish, "publish-packages.mts")).toHaveLength(1);
});

test("AC-27: a tag is always checked, and so is its changelog", () => {
  const conditions = ["scripts/verify-ref.mts", "changelog --check"].map((part) => runs(verify, part).map((s) => s.if));
  // The condition of the publish job contains this one, so nothing is published without these steps.
  expect(conditions).toEqual([["github.ref_type == 'tag'"], ["github.ref_type == 'tag'"]]);
  expect(text).not.toContain("continue-on-error");
});

test("every action is pinned by commit, with its version as a comment", () => {
  const uses = text.match(/uses: .*/g) ?? [];
  expect(uses.length).toBeGreaterThan(5);
  for (const line of uses)
    expect(line).toMatch(/^uses: (\.\/\.github\/workflows\/engine\.yml|[\w-]+\/[\w-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+)$/);
});

test("no expression goes into a script, because a tag name could hold shell syntax", () => {
  for (const { run } of steps) expect(run ?? "").not.toContain("${{");
});

test("every checkout keeps no credentials, and verify gets the whole history", () => {
  const checkouts = steps.filter(({ uses }) => uses?.startsWith("actions/checkout@"));
  expect(checkouts).toHaveLength(2);
  for (const step of checkouts) expect(step.with?.["persist-credentials"]).toBe(false);
  expect(checkouts[0]?.with?.["fetch-depth"]).toBe(0);
});

test("the publish job installs nothing and checks the tarballs against the outputs of verify", () => {
  for (const { run } of publish?.steps ?? []) expect(run ?? "").not.toMatch(/bun|npm|npx/);
  const [step] = runs(publish, "publish-packages.mts");
  expect(step?.env?.CONTRACTS_SHA256).toContain(" needs.verify.outputs.contracts-sha256 ");
  expect(step?.env?.REPORT_SHA256).toContain(" needs.verify.outputs.report-sha256 ");
  expect(Object.keys(verify?.outputs ?? {})).toEqual(["contracts-sha256", "report-sha256"]);
});

test("a change to the release workflow alone runs the engine tests", () => {
  const { on } = Bun.YAML.parse(read("engine.yml")) as Workflow;
  expect(on.pull_request).toMatchObject({ paths: expect.arrayContaining([".github/workflows/release.yml"]) });
});

test("the tools have the versions of the engine workflow, and the two jobs the same exact Node", () => {
  const version = /bun-version: (.*)/;
  expect(version.exec(text)?.[1]).toBe(version.exec(read("engine.yml"))?.[1]);
  expect(text.match(/node-version: .*/g)).toEqual(["node-version: 24.22.2", "node-version: 24.22.2"]);
});
