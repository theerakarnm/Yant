import { describe, expect, test } from "bun:test";
import manifest from "../package.json" with { type: "json" };
import { maskLine } from "./fingerprint.ts";
import {
  type AuditPorts,
  type CommandOutcome,
  type CommandSpec,
  ENGINE_VERSION,
  type RuleMeta,
  runAudit,
  type ScannerAdapter,
  type ScanTarget,
} from "./index.ts";

const jobId = "3f0c9c1e-6d1f-4c53-9a39-0f6d6f1f2a10";
const request = { jobId, tier: "basic" } as const;

interface Hit {
  rule?: string;
  path?: string;
  /** startLine, startColumn, endLine, endColumn. Without it the result has no region. */
  at?: [number, number, number, number];
  properties?: unknown;
  identity?: unknown;
}
const sarif = (...hits: Hit[]) =>
  JSON.stringify({
    runs: [
      {
        results: hits.map(({ rule = "rule-a", path = "a.ts", at, properties, identity }) => ({
          ruleId: rule,
          properties,
          partialFingerprints: identity === undefined ? undefined : { "yantIdentity/v1": identity },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: `source/${path}` },
                region: at && { startLine: at[0], startColumn: at[1], endLine: at[2], endColumn: at[3] },
              },
            },
          ],
        })),
      },
    ],
  });
const INTERNAL_ERROR = "The scanner could not be run because of an internal error.";
const report = (text: string | undefined, exitCode = 0): CommandOutcome => ({
  status: "exited",
  exitCode,
  stdout: "",
  stderr: "",
  report: text,
});

function adapter(id = "tool-a", patch: Partial<ScannerAdapter> = {}, meta: Partial<RuleMeta> = {}): ScannerAdapter {
  return {
    id,
    stage: `B2.${id}`,
    category: "security",
    toolVersion: "1.2.3",
    ecosystems: [],
    appliesTo: () => true,
    command: ({ reportPath }) => ({ argv: [id], timeoutMs: 180_000, reportPath, exitCodes: { 0: { read: true } } }),
    toSarif: (output) => JSON.parse(output.report),
    describe: () => ({
      category: "security",
      severity: "high",
      confidence: "high",
      titleTh: "หัวข้อ",
      impactTh: "ผลกระทบ",
      genericTitleTh: "หัวข้อทั่วไป",
      genericImpactTh: "ผลกระทบทั่วไป",
      ...meta,
    }),
    ...patch,
  };
}

function setup(
  outcomes: Record<string, CommandOutcome[]>,
  files: Record<string, string> = { "a.ts": "" },
  omittedFiles: string[] = [],
) {
  const calls: CommandSpec[] = [];
  let id = 0;
  let clock = 0;
  const ports: AuditPorts = {
    workspace: {
      sourceDir: "source",
      sourceRoot: "/work/source",
      reportDir: "/reports",
      contentHash: "0".repeat(64),
      files: Object.keys(files),
      omittedFiles,
      totalBytes: 10,
      readText: async (path) => files[path] ?? "",
    },
    runCommand: async (spec) => {
      calls.push(spec);
      clock += 1000;
      return outcomes[spec.argv[0]]?.shift() ?? { status: "not-found" };
    },
    scannerData: async () => undefined,
    now: () => clock,
    newId: () => `id-${++id}`,
    log: () => {},
  };
  return { ports, calls };
}

test("ENGINE_VERSION matches the package", () => expect(ENGINE_VERSION).toBe(manifest.version));

describe("stages", () => {
  test.each([
    ["not installed", [{ status: "not-found" }], "failed", 1],
    ["timeout", [{ status: "timeout" }], "timeout", 1],
    ["two bad exits", [report("", 1), report("", 1)], "failed", 2],
    ["two broken reports", [report("{"), report('{"runs":1}')], "failed", 2],
    ["no report", [report(undefined), report(undefined)], "failed", 2],
    ["could not start", Array(2).fill({ status: "failed", reason: "no permission" }), "failed", 2],
  ] as [string, CommandOutcome[], string, number][])("%s", async (_name, outcomes, status, attempts) => {
    const { ports, calls } = setup({ "tool-a": outcomes });
    const result = await runAudit(request, [adapter()], ports);
    expect(calls).toHaveLength(attempts);
    expect(result.stages[0]).toMatchObject({ status, toolVersion: "1.2.3", coverageNote: expect.any(String) });
    expect(result.score).toMatchObject({ complete: false, light: null, categories: { security: null } });
  });

  test("a second attempt that works gives an ok stage and a new report path", async () => {
    const { ports, calls } = setup({ "tool-a": [report("", 1), report(sarif())] });
    const result = await runAudit(request, [adapter()], ports);
    expect(result.stages).toHaveLength(1);
    expect(result.stages[0]?.status).toBe("ok");
    expect(new Set(calls.map((call) => call.reportPath)).size).toBe(2);
    expect(result.score).toMatchObject({
      complete: true,
      light: "green",
      categories: { security: 100, quality: null },
    });
  });

  test("a report that names a file outside the copy fails the stage", async () => {
    const escaped = () => report(sarif({ path: "../../etc/passwd", at: [1, 1, 1, 2] }));
    const { ports } = setup({ "tool-a": [escaped(), escaped()] });
    expect((await runAudit(request, [adapter()], ports)).stages[0]?.status).toBe("failed");
  });

  test("the budget shortens a run and stops the retry", async () => {
    const { ports, calls } = setup({ "tool-a": [report("", 1), report(sarif())] });
    const result = await runAudit({ ...request, maxMinutes: 1 / 60 }, [adapter()], ports);
    expect(calls.map((call) => call.timeoutMs)).toEqual([1000]);
    expect(result.stages[0]?.status).toBe("timeout");
  });

  test("a scanner that does not apply is skipped and does not make the scan incomplete", async () => {
    const { ports } = setup({ "tool-a": [report(sarif())] });
    const result = await runAudit(request, [adapter(), adapter("tool-b", { appliesTo: () => false })], ports);
    expect(result.stages.map((stage) => stage.status)).toEqual(["ok", "skipped"]);
    expect(result.score.complete).toBe(true);
  });

  test("gaps are noted on an ok stage", async () => {
    const { ports } = setup({ "tool-a": [report(sarif())] });
    ports.workspace.coverageNote = "1 file left out.";
    const result = await runAudit(
      request,
      [adapter("tool-a", { coverage: () => ({ status: "ok", note: "Tool gap." }) })],
      ports,
    );
    expect(result.stages[0]).toMatchObject({ status: "ok", coverageNote: "Tool gap. 1 file left out." });
  });
});

describe("the adapter interface", () => {
  const withExitCodes = (exitCodes: CommandSpec["exitCodes"]) =>
    adapter("tool-a", {
      command: ({ reportPath }) => ({ argv: ["tool-a"], timeoutMs: 1000, reportPath, exitCodes }),
    });

  test.each([
    ["without a retry", false, 1],
    ["with a retry", true, 2],
  ])("an exit code that means failure uses its own note, %s", async (_name, retry, attempts) => {
    const { ports, calls } = setup({ "tool-a": [report(sarif(), 7), report(sarif(), 7)] });
    const result = await runAudit(request, [withExitCodes({ 7: { read: false, note: "No input.", retry } })], ports);
    expect(calls).toHaveLength(attempts);
    expect(result.stages[0]).toMatchObject({ status: "failed", coverageNote: "No input." });
  });

  test("an exit code other than 0 can mean a readable report", async () => {
    const { ports } = setup({ "tool-a": [report(sarif({ at: [1, 1, 1, 9] }), 1)] });
    const result = await runAudit(request, [withExitCodes({ 1: { read: true } })], ports);
    expect(result.stages[0]?.status).toBe("ok");
    expect(result.findings).toHaveLength(1);
  });

  test("a failed coverage keeps the findings, is not retried and makes the scan incomplete", async () => {
    const text = sarif({ at: [1, 1, 1, 9] });
    const { ports, calls } = setup({ "tool-a": [report(text), report(text)] });
    const partial = adapter("tool-a", { coverage: () => ({ status: "failed", note: "1 file not checked." }) });
    const result = await runAudit(request, [partial], ports);
    expect(calls).toHaveLength(1);
    expect(result.stages[0]).toMatchObject({ status: "failed", coverageNote: "1 file not checked." });
    expect(result.findings).toHaveLength(1);
    expect(result.score).toMatchObject({ complete: false, light: "amber", categories: { security: 80 } });
  });

  test("a failed coverage without findings is not a clean result", async () => {
    const { ports } = setup({ "tool-a": [report(sarif())] });
    const partial = adapter("tool-a", { coverage: () => ({ status: "failed", note: "1 file not checked." }) });
    const { score } = await runAudit(request, [partial], ports);
    expect(score).toMatchObject({ complete: false, light: null, categories: { security: null } });
  });

  test("every member receives what it needs", async () => {
    const seen: Record<string, unknown> = {};
    const spy = adapter("tool-a", {
      appliesTo: (target) => {
        seen.appliesTo = target;
        return true;
      },
      command: (context) => {
        seen.command = context;
        return { argv: ["tool-a"], timeoutMs: 1000, reportPath: context.reportPath, exitCodes: { 0: { read: true } } };
      },
      toSarif: (output, context) => {
        seen.toSarif = context;
        return JSON.parse(output.report);
      },
      coverage: (_output, target, context) => {
        seen.coverage = [target, context];
        return undefined;
      },
    });
    const { ports } = setup({ "tool-a": [report(sarif())] }, { "package.json": "{}" });
    await runAudit(request, [spy], ports);
    const context = { sourceDir: "source", sourceRoot: "/work/source", reportPath: "/reports/tool-a-1.sarif" };
    const target = {
      stack: expect.objectContaining({ languages: ["javascript"] }),
      dependencyFiles: [
        { path: "package.json", ecosystem: "npm", kind: "manifest", declares: false, workspaceRoot: false },
      ],
      totalBytes: 10,
    };
    expect(seen).toEqual({ appliesTo: target, command: context, toSarif: context, coverage: [target, context] });
  });

  test("describe receives the rule, the path in the repo and the properties of one result", async () => {
    const seen: unknown[] = [];
    const base = adapter();
    const spy = adapter("tool-a", {
      describe: (result) => {
        seen.push(result);
        return base.describe(result);
      },
    });
    const hits: Hit[] = [
      { at: [1, 1, 1, 9], properties: { level: "low" } },
      { rule: "rule-b", at: [2, 1, 2, 9] },
    ];
    await runAudit(request, [spy], setup({ "tool-a": [report(sarif(...hits))] }).ports);
    expect(seen).toEqual([
      { ruleId: "rule-a", path: "a.ts", properties: { level: "low" } },
      { ruleId: "rule-b", path: "a.ts", properties: {} },
    ]);
  });

  test("the most serious result of a merged finding gives its package and text", async () => {
    const packageOf = (version: string) => ({
      ecosystem: "npm",
      name: "a",
      version,
      cves: [],
      developmentOnly: false,
    });
    const describe: ScannerAdapter["describe"] = ({ ruleId }) => ({
      category: "security",
      severity: ruleId === "rule-b" ? "critical" : "low",
      confidence: "high",
      titleTh: `title of ${ruleId}`,
      impactTh: `impact of ${ruleId}`,
      genericTitleTh: `generic title of ${ruleId}`,
      genericImpactTh: `generic impact of ${ruleId}`,
      package: packageOf(ruleId),
    });
    const hits: Hit[] = [{ at: [1, 1, 1, 9] }, { rule: "rule-b", at: [1, 1, 1, 9] }];
    const { ports } = setup({ "tool-a": [report(sarif(...hits))] });
    const { findings } = await runAudit(request, [adapter("tool-a", { describe })], ports);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: "critical",
      titleTh: "title of rule-b",
      impactTh: "impact of rule-b",
      package: packageOf("rule-b"),
    });
  });
});

describe("scanner data", () => {
  const data = { dir: "/data/db-a", publishedAt: "2026-01-02T03:04:05Z" };
  const withData = (patch: Partial<ScannerAdapter> = {}) =>
    adapter("tool-a", {
      dataId: "db-a",
      command: ({ reportPath, dataDir }) => ({
        argv: ["tool-a"],
        timeoutMs: 180_000,
        reportPath,
        env: { DB_FOLDER: String(dataDir) },
        exitCodes: {
          0: { read: true },
          127: { read: false, note: "The scanner could not read a lockfile or its database.", retry: false },
        },
      }),
      ...patch,
    });
  /** Finds the data unless told otherwise, and records which ids core asked for. */
  const setupData = (
    outcomes: Record<string, CommandOutcome[]>,
    find: AuditPorts["scannerData"] = async () => data,
  ) => {
    const { ports, calls } = setup(outcomes);
    const lookups: string[] = [];
    ports.scannerData = (id) => {
      lookups.push(id);
      return find(id);
    };
    return { ports, calls, lookups };
  };

  test("its folder reaches the adapter, the environment reaches the command, and its date reaches the stage", async () => {
    const seen: unknown[] = [];
    const spy = withData({
      toSarif: (output, context) => {
        seen.push(context.dataDir);
        return JSON.parse(output.report);
      },
      coverage: (_output, _target, context) => {
        seen.push(context.dataDir);
        return undefined;
      },
    });
    const { ports, calls, lookups } = setupData({ "tool-a": [report(sarif())] });
    const { stages, score } = await runAudit(request, [spy], ports);
    expect(lookups).toEqual(["db-a"]);
    expect(calls.map((call) => call.env)).toEqual([{ DB_FOLDER: "/data/db-a" }]);
    expect(seen).toEqual(["/data/db-a", "/data/db-a"]);
    expect(stages[0]).toMatchObject({ status: "ok", dataPublishedAt: "2026-01-02T03:04:05Z" });
    expect(score.complete).toBe(true);
  });

  test.each([
    ["a missing tool", [{ status: "not-found" }], "failed"],
    ["a timeout", [{ status: "timeout" }], "timeout"],
    ["an exit code that means failure", [report(undefined, 127)], "failed"],
    ["two crashes", [report("", 1), report("", 1)], "failed"],
  ] as [string, CommandOutcome[], string][])("its date is on the stage after %s", async (_name, outcomes, status) => {
    const { ports, lookups } = setupData({ "tool-a": outcomes });
    const { stages } = await runAudit(request, [withData()], ports);
    expect(stages[0]).toMatchObject({ status, dataPublishedAt: "2026-01-02T03:04:05Z" });
    expect(lookups).toEqual(["db-a"]);
  });

  test("its date is on the stage after an internal error", async () => {
    const command = () => {
      throw new Error("no command");
    };
    const { ports } = setupData({});
    const { stages } = await runAudit(request, [withData({ command })], ports);
    expect(stages[0]).toMatchObject({
      status: "failed",
      coverageNote: INTERNAL_ERROR,
      dataPublishedAt: "2026-01-02T03:04:05Z",
    });
  });

  test.each([
    ["is missing", "The data this scanner needs is not installed.", async () => undefined],
    ["cannot be looked up", INTERNAL_ERROR, () => Promise.reject(new Error("text from the disk"))],
    [
      "makes the lookup crash",
      INTERNAL_ERROR,
      () => {
        throw new Error("text from the disk");
      },
    ],
  ] as [string, string, AuditPorts["scannerData"]][])(
    "data that %s fails one stage and starts no command",
    async (_name, note, find) => {
      const { ports, calls, lookups } = setupData({ "tool-b": [report(sarif({ at: [1, 1, 1, 9] }))] }, find);
      const result = await runAudit(request, [withData(), adapter("tool-b")], ports);
      expect(result.stages.map((stage) => stage.status)).toEqual(["failed", "ok"]);
      expect(result.stages[0]?.coverageNote).toBe(note);
      expect(result.stages[0]).not.toHaveProperty("dataPublishedAt");
      expect(calls.map((call) => call.argv[0])).toEqual(["tool-b"]);
      expect(lookups).toEqual(["db-a"]);
      expect(result.findings).toHaveLength(1);
      expect(result.score.complete).toBe(false);
      expect(JSON.stringify(result)).not.toContain("text from the disk");
    },
  );

  test("a skipped scanner and one that needs no data look nothing up", async () => {
    const { ports, lookups } = setupData({ "tool-b": [report(sarif())] });
    const { stages } = await runAudit(request, [withData({ appliesTo: () => false }), adapter("tool-b")], ports);
    expect(stages.map((stage) => stage.status)).toEqual(["skipped", "ok"]);
    for (const stage of stages) expect(stage).not.toHaveProperty("dataPublishedAt");
    expect(lookups).toEqual([]);
  });

  test.each([
    ["a missing tool", [{ status: "not-found" }], data, "failed", "The scanner is not installed.", 1],
    ["missing data", [], undefined, "failed", "The data this scanner needs is not installed.", 0],
    [
      "a corrupt lockfile",
      [report(undefined, 127)],
      data,
      "failed",
      "The scanner could not read a lockfile or its database.",
      1,
    ],
    ["a timeout", [{ status: "timeout" }], data, "timeout", "The scanner was stopped after 180 seconds.", 1],
  ] as [string, CommandOutcome[], typeof data | undefined, string, string, number][])(
    "%s keeps the finding of the other scanner",
    async (_name, outcomes, found, status, note, attempts) => {
      const secret = report(sarif({ rule: "rule-b", at: [1, 1, 1, 9] }));
      const { ports, calls } = setupData({ "tool-a": outcomes, "tool-b": [secret] }, async () => found);
      const result = await runAudit(request, [withData(), adapter("tool-b")], ports);
      expect(result.stages[0]).toMatchObject({ status, coverageNote: note });
      expect(result.stages[1]).toMatchObject({ status: "ok" });
      expect(calls.filter((call) => call.argv[0] === "tool-a")).toHaveLength(attempts);
      expect(result.findings.map((finding) => finding.sources)).toEqual([[{ tool: "tool-b", ruleId: "rule-b" }]]);
      expect(result.score).toMatchObject({ complete: false, light: "amber" });
    },
  );
});

test("the second command starts before the first one ends", async () => {
  const { ports } = setup({});
  const events: string[] = [];
  ports.scannerData = async () => ({ dir: "/data/db-b", publishedAt: "2026-01-02T03:04:05Z" });
  ports.runCommand = async ({ argv: [tool] }) => {
    events.push(`${tool} starts`);
    // A timer fires only after everything that is ready to run has run, so no delay has to be guessed.
    await new Promise((resolve) => setTimeout(resolve, 0));
    events.push(`${tool} ends`);
    return report(sarif({ rule: `rule of ${tool}`, at: [1, 1, 1, 9] }));
  };
  const { findings } = await runAudit(request, [adapter("tool-a"), adapter("tool-b", { dataId: "db-b" })], ports);
  expect(events).toEqual(["tool-a starts", "tool-b starts", "tool-a ends", "tool-b ends"]);
  expect(findings).toHaveLength(2);
});

describe("a crash inside the engine or an adapter costs one stage", () => {
  const crash = () => {
    throw new Error("text from the repo");
  };
  const unreadable = "The scanner wrote a report that could not be read.";
  /** Every attempt of tool-a would find something, so a retry or a lost error is visible. */
  const auditWith = async (patch: Partial<ScannerAdapter>, prepare: (ports: AuditPorts) => void = () => {}) => {
    const text = sarif({ at: [1, 1, 1, 9] });
    const { ports, calls } = setup({
      "tool-a": [report(text), report(text)],
      "tool-b": [report(sarif({ rule: "rule-b", at: [1, 1, 1, 9] }))],
    });
    prepare(ports);
    const result = await runAudit(request, [adapter("tool-a", patch), adapter("tool-b")], ports);
    expect(result.stages.map((stage) => stage.status)).toEqual(["failed", "ok"]);
    expect(result.findings.map((finding) => finding.sources)).toEqual([[{ tool: "tool-b", ruleId: "rule-b" }]]);
    expect(result.score).toMatchObject({ complete: false, light: "amber" });
    expect(JSON.stringify(result)).not.toContain("text from the repo");
    return { note: result.stages[0]?.coverageNote, attempts: calls.filter(({ argv }) => argv[0] === "tool-a").length };
  };

  test.each([
    ["appliesTo", INTERNAL_ERROR, 0],
    ["command", INTERNAL_ERROR, 0],
    ["describe", INTERNAL_ERROR, 1],
    ["coverage", INTERNAL_ERROR, 1],
    ["toSarif", unreadable, 2], // It fails on the report, and a second run can write a good one.
  ] as const)("%s throws", async (member, note, attempts) => {
    expect(await auditWith({ [member]: crash })).toEqual({ note, attempts });
  });

  test("runCommand rejects", async () => {
    const seen = await auditWith({}, (ports) => {
      const { runCommand } = ports;
      ports.runCommand = async (spec) => {
        const outcome = await runCommand(spec);
        return spec.argv[0] === "tool-a" ? crash() : outcome;
      };
    });
    expect(seen).toEqual({ note: INTERNAL_ERROR, attempts: 1 });
  });
});

// An adapter builds its answers from the report, so a hostile repo can shape them. The worst it may cost is one stage.
describe("bad adapter output fails one stage only", () => {
  const auditWith = async (bad: ScannerAdapter, text = sarif({ at: [1, 1, 1, 9] })) => {
    const { ports } = setup({
      "tool-a": [report(text), report(text)],
      "tool-b": [report(sarif({ rule: "rule-b", at: [1, 1, 1, 9] }))],
    });
    const result = await runAudit(request, [bad, adapter("tool-b")], ports);
    expect(result.stages.map((stage) => stage.status)).toEqual(["failed", "ok"]);
    expect(result.findings.map((finding) => finding.sources)).toEqual([[{ tool: "tool-b", ruleId: "rule-b" }]]);
    expect(result.score.complete).toBe(false);
    return result;
  };
  const validPackage = { ecosystem: "npm", name: "a", version: "1", cves: [], developmentOnly: false };

  test.each([
    ["a package name with a control character", { package: { ...validPackage, name: "a\u001b[2J" } }],
    ["a package name that is too long", { package: { ...validPackage, name: "a".repeat(215) } }],
    ["a package with an empty version", { package: { ...validPackage, version: "" } }],
    ["a package without a name", { package: { ...validPackage, name: undefined } }],
    ["a package with an unknown field", { package: { ...validPackage, extra: 1 } }],
    ["a package that is null", { package: null }],
    ["an empty title", { titleTh: "" }],
    ["an empty impact", { impactTh: "" }],
    ["no generic title", { genericTitleTh: undefined }],
    ["an empty generic title", { genericTitleTh: "" }],
    ["no generic impact", { genericImpactTh: undefined }],
    ["an empty generic impact", { genericImpactTh: "" }],
    ["a malformed CWE", { cwe: "798" }],
    ["an unknown severity", { severity: "urgent" }],
    ["its own fingerprint", { fingerprint: "forged" }],
    ["its own id", { id: "forged" }],
    ["its own status", { status: "fixed" }],
  ])("describe returns %s", async (_name, patch) => {
    const result = await auditWith(adapter("tool-a", {}, patch as Partial<RuleMeta>));
    expect(JSON.stringify(result)).not.toContain("forged");
  });

  test.each([
    ["that does not exist", "missing.ts"],
    ["that is a folder", ""],
    ["written in another way", "./a.ts"],
    ["with an encoded name", "%61.ts"],
  ])("a path %s", async (_name, path) => {
    await auditWith(adapter(), sarif({ path, at: [1, 1, 1, 9] }));
  });

  test.each([
    ["null", null],
    ["a list", [1]],
    ["text", "x"],
  ])("properties that are %s", async (_name, properties) => {
    await auditWith(adapter(), sarif({ at: [1, 1, 1, 9], properties }));
  });

  test.each([
    ["a number", 1],
    ["null", null],
    ["a list", ["npm:a@1"]],
    ["empty", ""],
    ["too long", "x".repeat(513)],
  ])("an identity that is %s", async (_name, identity) => {
    await auditWith(adapter(), sarif({ at: [1, 1, 1, 9], identity }));
  });

  const withResult = (patch: Record<string, unknown>) => {
    const physicalLocation = { artifactLocation: { uri: "source/a.ts" }, region: { startLine: 1 } };
    return JSON.stringify({ runs: [{ results: [{ ruleId: "rule-a", locations: [{ physicalLocation }], ...patch }] }] });
  };
  test.each([null, "x", 1])("partial fingerprints that are %j", async (partialFingerprints) => {
    await auditWith(adapter(), withResult({ partialFingerprints }));
  });

  test.each([null, {}, { startLine: "1" }, { startLine: -1 }, { startLine: 1.5 }])("the region %j", async (region) => {
    const physicalLocation = { artifactLocation: { uri: "source/a.ts" }, region };
    await auditWith(adapter(), withResult({ locations: [{ physicalLocation }] }));
  });

  test.each(["", " \n"])("an exit code with the empty note %j", async (note) => {
    const command: ScannerAdapter["command"] = ({ reportPath }) => ({
      argv: ["tool-a"],
      timeoutMs: 1000,
      reportPath,
      exitCodes: { 0: { read: false, note, retry: false } },
    });
    const result = await auditWith(adapter("tool-a", { command }));
    expect(result.stages[0]?.coverageNote).toBe("The scanner gave no reason.");
  });

  test("a failed coverage with an empty note", async () => {
    const result = await auditWith(adapter("tool-a", { coverage: () => ({ status: "failed", note: "" }) }), sarif());
    expect(result.stages[0]?.coverageNote).toBe("The scanner gave no reason.");
  });
});

describe("dedup", () => {
  const audit = async (outcomes: Record<string, string>, adapters: ScannerAdapter[]) => {
    const reports = Object.fromEntries(Object.entries(outcomes).map(([id, text]) => [id, [report(text)]]));
    const { ports } = setup(reports, { "a.ts": "", "b.ts": "" });
    return runAudit(request, adapters, ports);
  };

  test.each([
    ["different secrets on neighbouring lines", [{ at: [1, 1, 1, 20] }, { at: [2, 1, 2, 20] }], 2],
    ["different secrets on one line", [{ at: [1, 9, 1, 28] }, { at: [1, 38, 1, 70] }], 2],
    ["a region that ends at column 1 of the next line", [{ at: [1, 1, 2, 1] }, { at: [2, 1, 2, 9] }], 2],
    ["two rules on one secret", [{ at: [1, 1, 1, 40] }, { rule: "rule-b", at: [1, 10, 1, 40] }], 1],
    ["a name above its value", [{ at: [1, 1, 2, 30] }, { rule: "rule-b", at: [2, 1, 2, 30] }], 1],
    ["an exact duplicate", [{ at: [0, 0, 0, 0] }, { at: [0, 0, 0, 0] }], 1],
    ["the same place in two files", [{ at: [1, 1, 1, 9] }, { path: "b.ts", at: [1, 1, 1, 9] }], 2],
    ["one rule twice without a line", [{}, {}], 1],
    ["two rules without a line", [{}, { rule: "rule-b" }], 2],
    ["one rule without a line in two files", [{}, { path: "b.ts" }], 2],
    ["one rule with and without a line", [{}, { at: [1, 1, 1, 9] }], 2],
  ] as [string, Hit[], number][])("one tool: %s", async (_name, hits, count) => {
    const result = await audit({ "tool-a": sarif(...hits) }, [adapter("tool-a", {}, { cwe: "CWE-798" })]);
    expect(result.findings).toHaveLength(count);
    expect(result.evidence).toHaveLength(hits.length);
    expect(new Set(result.findings.map((finding) => finding.fingerprint)).size).toBe(count);
  });

  // The first rule is part of the fingerprint, so another order here would turn a known finding into a new one.
  test("equally serious rules on one secret keep their order in the file", async () => {
    const hits: Hit[] = [
      { rule: "rule-z", at: [1, 1, 1, 40] },
      { rule: "rule-a", at: [1, 10, 1, 40] },
    ];
    const { findings } = await audit({ "tool-a": sarif(...hits) }, [adapter()]);
    expect(findings.map((finding) => finding.sources.map((source) => source.ruleId))).toEqual([["rule-z", "rule-a"]]);
  });

  test.each([
    ["same CWE, nearby", 4, "CWE-798", "CWE-798", 1],
    ["same CWE, far away", 40, "CWE-798", "CWE-798", 2],
    ["different CWE", 4, "CWE-798", "CWE-89", 2],
    ["no CWE", 4, undefined, undefined, 2],
  ])("two tools: %s", async (_name, line, cweA, cweB, count) => {
    const result = await audit(
      { "tool-a": sarif({ at: [2, 1, 2, 9] }), "tool-b": sarif({ rule: "rule-b", at: [line, 1, line, 9] }) },
      [adapter("tool-a", {}, { cwe: cweA }), adapter("tool-b", {}, { cwe: cweB, severity: "critical" })],
    );
    expect(result.findings).toHaveLength(count);
    if (count === 1) {
      expect(result.findings[0]).toMatchObject({
        severity: "critical",
        sources: [
          { tool: "tool-b", ruleId: "rule-b" },
          { tool: "tool-a", ruleId: "rule-a" },
        ],
      });
      expect(result.findings[0]?.evidenceIds).toHaveLength(2);
    }
  });
});

describe("results without a line", () => {
  const audit = async (...hits: Hit[]) => {
    const { ports } = setup({ "tool-a": [report(sarif(...hits))] }, { "a.ts": "", "b.ts": "" });
    return runAudit(request, [adapter()], ports);
  };

  test("keep a location with only a path", async () => {
    const { findings, evidence, stages } = await audit({});
    expect(stages[0]?.status).toBe("ok");
    expect(findings.map((finding) => finding.location)).toEqual([{ path: "a.ts" }]);
    expect(evidence.map((item) => item.location)).toEqual([{ path: "a.ts" }]);
  });

  test("come after the lines of their file, whatever order the tool reports in", async () => {
    const hits: Hit[] = [
      { path: "b.ts", at: [1, 1, 1, 9] },
      {},
      { at: [9, 1, 9, 9] },
      { identity: "npm:b@1" },
      { at: [2, 1, 2, 9] },
      { identity: "npm:a@1" },
      { path: "b.ts" },
      { rule: "rule-b" },
    ];
    const summary = async (order: Hit[]) =>
      (await audit(...order)).findings.map(({ location, fingerprint, sources }) => ({
        location,
        fingerprint,
        sources,
      }));
    const expected = await summary(hits);
    expect(expected.map(({ location }) => location)).toEqual([
      { path: "a.ts", startLine: 2, endLine: 2 },
      { path: "a.ts", startLine: 9, endLine: 9 },
      ...Array(4).fill({ path: "a.ts" }),
      { path: "b.ts", startLine: 1, endLine: 1 },
      { path: "b.ts" },
    ]);
    for (let shift = 1; shift < hits.length; shift++) {
      const rotated = [...hits.slice(shift), ...hits.slice(0, shift)];
      expect(await summary(rotated)).toEqual(expected);
      expect(await summary(rotated.reverse())).toEqual(expected);
    }
  });

  test("do not change the fingerprint of a result with a line", async () => {
    const line: Hit = { at: [1, 1, 1, 9] };
    const [alone] = (await audit(line)).findings;
    const mixed = (await audit({}, { identity: "npm:a@1" }, { identity: "npm:b@1", at: [1, 1, 1, 9] }, line)).findings;
    expect(mixed).toHaveLength(4);
    const withLine = mixed.filter(({ location }) => "startLine" in location).map((finding) => finding.fingerprint);
    expect(withLine).toContain(alone?.fingerprint as string);
    expect(new Set(mixed.map((finding) => finding.fingerprint)).size).toBe(4);
  });

  test("never merge across tools, even with the same CWE", async () => {
    const { ports } = setup({ "tool-a": [report(sarif({}))], "tool-b": [report(sarif({}))] });
    const adapters = ["tool-a", "tool-b"].map((id) => adapter(id, {}, { cwe: "CWE-798" }));
    expect((await runAudit(request, adapters, ports)).findings).toHaveLength(2);
  });
});

describe("results with an identity", () => {
  const packageOf = (version: string) => ({
    ecosystem: "npm",
    name: "yant-fixture",
    version,
    cves: [],
    developmentOnly: false,
  });
  const severityOf: Record<string, RuleMeta["severity"]> = { "adv-1": "low", "adv-2": "critical", "adv-3": "medium" };
  const describeAdvisory: ScannerAdapter["describe"] = ({ ruleId, properties }) => ({
    category: "security",
    severity: severityOf[ruleId] ?? "high",
    confidence: properties.unsure ? "medium" : "high",
    titleTh: `title of ${ruleId}`,
    impactTh: `impact of ${ruleId}`,
    genericTitleTh: `generic title of ${ruleId}`,
    genericImpactTh: `generic impact of ${ruleId}`,
    cwe: "CWE-1395",
    package: packageOf(ruleId),
  });
  const audit = async (...hits: Hit[]) => {
    const { ports } = setup({ "tool-a": [report(sarif(...hits))] }, { "a.ts": "", "b.ts": "", "a.ts:b": "" });
    return runAudit(request, [adapter("tool-a", { describe: describeAdvisory })], ports);
  };
  const identity = "npm:a@1";

  test("two packages of one file give two findings", async () => {
    const { findings } = await audit({ rule: "adv-1", identity }, { rule: "adv-1", identity: "npm:b@1" });
    expect(findings).toHaveLength(2);
    expect(new Set(findings.map((finding) => finding.fingerprint)).size).toBe(2);
  });

  test("two advisories of one package give one finding, named by the most serious one", async () => {
    const { findings, evidence } = await audit({ rule: "adv-1", identity }, { rule: "adv-2", identity });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: "critical",
      titleTh: "title of adv-2",
      impactTh: "impact of adv-2",
      package: packageOf("adv-2"),
      location: { path: "a.ts" },
      sources: [
        { tool: "tool-a", ruleId: "adv-2" },
        { tool: "tool-a", ruleId: "adv-1" },
      ],
    });
    expect(evidence.map((item) => item.ruleId)).toEqual(["adv-2", "adv-1"]);
    expect(findings[0]?.evidenceIds).toEqual(evidence.map((item) => item.id));
  });

  test("results of one package merge when another package sits between them", async () => {
    const { findings, evidence } = await audit(
      { rule: "adv-1", identity },
      { rule: "adv-2", identity: "npm:b@1" },
      { rule: "adv-3", identity },
    );
    expect(findings.map((finding) => finding.evidenceIds.length).sort()).toEqual([1, 2]);
    expect(evidence).toHaveLength(3);
    expect(new Set(findings.map((finding) => finding.fingerprint)).size).toBe(2);
  });

  test.each([
    [
      "one identity on two lines",
      [
        { identity, at: [1, 1, 1, 9] },
        { identity, at: [50, 1, 50, 9] },
      ],
      1,
    ],
    ["one identity with and without a line", [{ identity, at: [1, 1, 1, 9] }, { identity }], 1],
    [
      "two identities on one line",
      [
        { identity, at: [1, 1, 1, 9] },
        { identity: "npm:b@1", at: [1, 1, 1, 9] },
      ],
      2,
    ],
    ["an identity and none on one line", [{ identity, at: [1, 1, 1, 9] }, { at: [1, 1, 1, 9] }], 2],
    ["an identity and none without a line", [{ identity }, {}], 2],
    ["one identity in two files", [{ identity }, { identity, path: "b.ts" }], 2],
    ["an identity equal to a rule ID", [{ identity: "rule-a" }, {}], 2],
    ["parts that join to the same text", [{ identity: "b:c" }, { path: "a.ts:b", identity: "c" }], 2],
    ["the longest identity", [{ identity: "x".repeat(512) }], 1],
  ] as [string, Hit[], number][])("%s", async (_name, hits, count) => {
    const { findings, stages } = await audit(...hits);
    expect(stages[0]?.status).toBe("ok");
    expect(findings).toHaveLength(count);
    expect(new Set(findings.map((finding) => finding.fingerprint)).size).toBe(count);
  });

  test("one identity from two tools stays two findings, even with the same CWE and line", async () => {
    const text = sarif({ identity, at: [1, 1, 1, 9] });
    const { ports } = setup({ "tool-a": [report(text)], "tool-b": [report(text)] });
    const adapters = ["tool-a", "tool-b"].map((id) => adapter(id, { describe: describeAdvisory }));
    expect((await runAudit(request, adapters, ports)).findings).toHaveLength(2);
  });

  test("the order inside a finding is severity, confidence, rule ID and not the line", async () => {
    const { evidence } = await audit(
      { rule: "adv-1", identity },
      { rule: "rule-z", identity, at: [1, 1, 1, 9] },
      { rule: "rule-c", identity, at: [2, 1, 2, 9], properties: { unsure: true } },
      { rule: "rule-y", identity, at: [3, 1, 3, 9] },
      { rule: "adv-2", identity, at: [4, 1, 4, 9] },
    );
    expect(evidence.map((item) => item.ruleId)).toEqual(["adv-2", "rule-y", "rule-z", "rule-c", "adv-1"]);
  });

  // Computed outside this code, like the values in the fingerprint tests.
  test("the fingerprint covers tool, path and identity only", async () => {
    const expected = ["f4a7ea46e40a1e202dd881c32b10a49aa39813690f35a6751aa528e54e8f32b9"];
    const fingerprints = async (...hits: Hit[]) =>
      (await audit(...hits)).findings.map(({ fingerprint }) => fingerprint);
    expect(await fingerprints({ rule: "adv-1", identity })).toEqual(expected);
    expect(await fingerprints({ rule: "adv-2", identity }, { rule: "adv-1", identity })).toEqual(expected);
    expect(await fingerprints({ rule: "adv-3", identity, at: [7, 1, 7, 9] })).toEqual(expected);
  });

  test("a tool's own partial fingerprints are not an identity", async () => {
    const own = { ruleId: "rule-a", partialFingerprints: { commitSha: "", "yantIdentity/v2": 1 } };
    const at = (startLine: number) => ({
      ...own,
      locations: [{ physicalLocation: { artifactLocation: { uri: "source/a.ts" }, region: { startLine } } }],
    });
    const { ports } = setup({ "tool-a": [report(JSON.stringify({ runs: [{ results: [at(1), at(2)] }] }))] });
    expect((await runAudit(request, [adapter()], ports)).findings).toHaveLength(2);
  });
});

describe("fingerprint", () => {
  const at = async (text: string, ...lines: number[]) => {
    const { ports } = setup(
      { "tool-a": [report(sarif(...lines.map((line): Hit => ({ at: [line, 1, line, 30] }))))] },
      { "a.ts": text },
    );
    return (await runAudit(request, [adapter()], ports)).findings.map((finding) => finding.fingerprint);
  };

  test("survives ten new lines right above it and an edited neighbour", async () => {
    const before = await at('const id = "one";\nconst b = 1;', 1);
    expect(await at(`${"x();\n".repeat(10)}const id = "one";\nconst b = 2;`, 11)).toEqual(before);
  });

  test("changes with the code on its line", async () => {
    expect(await at('const id = "one";', 1)).not.toEqual(await at('const other = "one";', 1));
  });

  test("does not depend on the secret, and repeats stay unique", async () => {
    const [first, second] = await at('const id = "one";\nconst id = "two";', 1, 2);
    expect(await at('const id = "three";', 1)).toEqual([first as string]);
    expect(second).not.toBe(first);
  });

  // Stored results are compared with later scans by these values, so a changed hash turns every known finding into a new
  // one. The literals were computed outside this code, as the SHA-256 of the key the fingerprinter builds.
  test("known inputs keep their exact fingerprints", async () => {
    const files = {
      "a.ts": 'const id = "one";\nconst id = "two";\nconst id = "three";',
      "empty.ts": "",
      "src/ข้อมูล.ts": "\nkey: value",
    };
    const hits: Hit[] = [
      { at: [1, 1, 1, 9] },
      { at: [2, 1, 2, 9] },
      { at: [3, 1, 3, 9] },
      { path: "empty.ts", at: [0, 0, 0, 0] },
      { rule: "rule-b", path: "src/ข้อมูล.ts", at: [2, 1, 2, 9] },
    ];
    const { ports } = setup({ "tool-a": [report(sarif(...hits))] }, files);
    const result = await runAudit(request, [adapter()], ports);
    expect(result.findings.map((finding) => finding.fingerprint)).toEqual([
      "c5d9175b30ae7aae586c4a77c42c3a8c2e71ed530dc6c6dc8e823c0c3fbe1442",
      "166e76523054ab6a92d8f016b4745675ffc4ef26567c2b58c006a1c88158d3d5",
      "a2a671a22a1b1aa94e5102f0dded5cde7169d14565542a791bf9749fb6aab545",
      "d8cc2de92b7df2012b34fbf2d8c841da9d401cf7702f66072ef967ed7121cf36",
      "3ead60225577024d5d911f3a8c7350ae677a8f3c3db30d7092490f3e191a1ba5",
    ]);
  });

  test.each([
    ["quoted", (secret: string) => `const ก = "ข้อความไทย"; const k = "${secret}";`],
    ["escaped quotes", (secret: string) => `"{\\"key\\":\\"${secret}\\"}"`],
    ["env file", (secret: string) => `KEY=${secret}`],
    ["yaml", (secret: string) => `key: ${secret} # note`],
    ["url", (secret: string) => `see https://user:${secret}@host/path`],
    ["bare argument", (secret: string) => `curl -H ${secret} x`],
    ["open quote", (secret: string) => `x "${secret}`],
  ])("masks a secret: %s", (_name, line) => {
    const secret = crypto.randomUUID().replaceAll("-", "");
    expect(maskLine(line(secret))).not.toContain(secret.slice(0, 8));
  });
});

// Characterization: the values were captured before the versions existed. When this test fails, the same code now gets
// another fingerprint or score, so FINGERPRINT_VERSION or SCORING_VERSION has to go up together with the new values.
test("AC-26: fixed samples keep their fingerprints and scores", async () => {
  const files = { "src/a.ts": 'const id = "one";\nconst id = "two";', "src/ข้อมูล.ts": "\nkey: value", "yarn.lock": "" };
  const secrets: Hit[] = [
    { path: "src/a.ts", at: [1, 1, 1, 9] },
    { path: "src/a.ts", at: [2, 1, 2, 9] },
    { rule: "rule-b", path: "src/ข้อมูล.ts", at: [2, 1, 2, 9] },
    { rule: "rule-c", path: "yarn.lock" },
  ];
  const packages: Hit[] = [
    { rule: "adv-1", path: "yarn.lock", identity: "npm:a@1" },
    { rule: "adv-2", path: "yarn.lock", identity: "npm:b@2" },
  ];
  const { ports } = setup({ "tool-a": [report(sarif(...secrets))], "tool-b": [report(sarif(...packages))] }, files);
  const adapters = [
    adapter("tool-a", {}, { confidence: "medium" }),
    adapter("tool-b", { category: "quality", ecosystems: ["npm"] }, { category: "quality", severity: "low" }),
  ];
  const { findings, score } = await runAudit(request, adapters, ports);
  expect(findings.map((finding) => finding.fingerprint)).toEqual([
    "879f3f2ed26a518c4c315f128cf81bdb3c35225655705fb306a98d3e1674e20e",
    "8baba61d171360b810f33675d210b915a4822a4b8e3c2232d7c592b255eac00b",
    "3ead60225577024d5d911f3a8c7350ae677a8f3c3db30d7092490f3e191a1ba5",
    "f254e4ea42eaef87afa642315c31dd62925e98eda2848d02ca32ee6584b8ba51",
    "299726522fcd53876d88b7222ddc12b234fa73e4102ab2e1c98fd7f9906974b8",
    "2e453547c8dc4d112c022ddfea133deadb9249d3dc38cfc135a330c4c8144f2b",
  ]);
  expect(score.categories).toEqual({ security: 52, performance: null, quality: 94, readiness: null });
  expect(score.light).toBe("amber");
});

test("AC-26: the label and the generic texts change no fingerprint", async () => {
  const fingerprints = async (label: object, meta: Partial<RuleMeta>) => {
    const hits: Hit[] = [{ rule: "rule-b", path: "src/ข้อมูล.ts", at: [2, 1, 2, 9] }, { identity: "npm:a@1" }];
    const { ports } = setup({ "tool-a": [report(sarif(...hits))] }, { "a.ts": "", "src/ข้อมูล.ts": "\nkey: value" });
    const result = await runAudit({ ...request, ...label }, [adapter("tool-a", {}, meta)], ports);
    return result.findings.map((finding) => finding.fingerprint);
  };
  // The same values as in the tests above.
  const expected = [
    "f4a7ea46e40a1e202dd881c32b10a49aa39813690f35a6751aa528e54e8f32b9",
    "3ead60225577024d5d911f3a8c7350ae677a8f3c3db30d7092490f3e191a1ba5",
  ];
  expect(await fingerprints({}, {})).toEqual(expected);
  expect(await fingerprints({ projectLabel: "ร้านค้า" }, {})).toEqual(expected);
  expect(await fingerprints({}, { genericTitleTh: "ก", genericImpactTh: "ข" })).toEqual(expected);
});

// The schema drops a key it does not know instead of failing, so only a comparison with every value notices a lost one.
test("a whole result, value by value", async () => {
  const found = { ecosystem: "npm", name: "a", version: "1", fixedVersion: "2", cves: [], developmentOnly: true };
  const describe: ScannerAdapter["describe"] = ({ ruleId }) => ({
    category: "security",
    severity: ruleId === "adv-1" ? "low" : "high",
    confidence: "high",
    titleTh: `title of ${ruleId}`,
    impactTh: `impact of ${ruleId}`,
    genericTitleTh: `generic title of ${ruleId}`,
    genericImpactTh: `generic impact of ${ruleId}`,
    ...(ruleId === "adv-1" ? { package: found } : { cwe: "CWE-798" }),
  });
  const hits: Hit[] = [
    { rule: "rule-b", path: "src/ข้อมูล.ts", at: [2, 1, 3, 9] },
    { rule: "adv-1", path: "yarn.lock", identity: "npm:a@1" },
  ];
  const files = { "src/ข้อมูล.ts": "\nkey: value", "yarn.lock": "", "go.mod": "" };
  const { ports } = setup({ "tool-a": [report(sarif(...hits))] }, files);
  ports.scannerData = async () => ({ dir: "/data/db-a", publishedAt: "2026-01-02T03:04:05Z" });
  const tool = adapter("tool-a", {
    ecosystems: ["npm"],
    dataId: "db-a",
    coverage: () => ({ status: "ok", note: "Tool gap." }),
    describe,
  });
  expect(await runAudit({ ...request, projectLabel: "ร้านค้า" }, [tool], ports)).toStrictEqual({
    schemaVersion: 1,
    kind: "audit-result",
    jobId,
    projectLabel: "ร้านค้า",
    tier: "basic",
    engineVersion: "0.0.0",
    fingerprintVersion: 1,
    scoringVersion: 1,
    contentHash: "0".repeat(64),
    stack: { languages: [], frameworks: [], databases: [], authProviders: [], deployTargets: [], hasDocker: false },
    stages: [
      {
        stage: "B2.tool-a",
        toolVersion: "1.2.3",
        status: "ok",
        durationMs: 1000,
        costUsd: 0,
        dataPublishedAt: "2026-01-02T03:04:05Z",
        coverageNote: "Tool gap.",
      },
      {
        stage: "B2.dependencies.go",
        toolVersion: "0.0.0",
        status: "skipped",
        durationMs: 0,
        costUsd: 0,
        coverageNote: "พบ dependency ของ Go แต่เวอร์ชันนี้ยังไม่ตรวจ",
      },
    ],
    evidence: [
      { id: "id-1", tool: "tool-a", ruleId: "rule-b", location: { path: "src/ข้อมูล.ts", startLine: 2, endLine: 3 } },
      { id: "id-3", tool: "tool-a", ruleId: "adv-1", location: { path: "yarn.lock" } },
    ],
    findings: [
      {
        id: "id-2",
        jobId,
        fingerprint: "3ead60225577024d5d911f3a8c7350ae677a8f3c3db30d7092490f3e191a1ba5",
        category: "security",
        severity: "high",
        confidence: "high",
        sources: [{ tool: "tool-a", ruleId: "rule-b" }],
        location: { path: "src/ข้อมูล.ts", startLine: 2, endLine: 3 },
        cwe: "CWE-798",
        status: "open",
        triagedBy: "tool",
        titleTh: "title of rule-b",
        impactTh: "impact of rule-b",
        genericTitleTh: "generic title of rule-b",
        genericImpactTh: "generic impact of rule-b",
        evidenceIds: ["id-1"],
      },
      {
        id: "id-4",
        jobId,
        fingerprint: "8f89c5f2e37e3ab9de9c352f1a695f24faec843e39b432e707f46816d4a3a9c4",
        category: "security",
        severity: "low",
        confidence: "high",
        sources: [{ tool: "tool-a", ruleId: "adv-1" }],
        location: { path: "yarn.lock" },
        package: found,
        status: "open",
        triagedBy: "tool",
        titleTh: "title of adv-1",
        impactTh: "impact of adv-1",
        genericTitleTh: "generic title of adv-1",
        genericImpactTh: "generic impact of adv-1",
        evidenceIds: ["id-3"],
      },
    ],
    score: {
      categories: { security: 77, performance: null, quality: null, readiness: null },
      overall: 77,
      light: "amber",
      complete: false,
    },
    startedAt: "1970-01-01T00:00:00.000Z",
    finishedAt: "1970-01-01T00:00:01.000Z",
  });
});

test("a result without a label has no key for it, and a bad label gives no result", async () => {
  const audit = (label: object) =>
    runAudit({ ...request, ...label }, [adapter()], setup({ "tool-a": [report(sarif())] }).ports);
  expect(await audit({})).not.toHaveProperty("projectLabel");
  expect(await audit({ projectLabel: "a" })).toHaveProperty("projectLabel", "a");
  await expect(audit({ projectLabel: "a\u001b[2J" })).rejects.toThrow("projectLabel");
});

describe("dependency files", () => {
  const audit = async (
    files: Record<string, string>,
    omitted: string[] = [],
    patch: Partial<ScannerAdapter> = {},
    prepare: (ports: AuditPorts) => void = () => {},
  ) => {
    let dependencyFiles: ScanTarget["dependencyFiles"] = [];
    const spy = adapter("tool-a", {
      appliesTo: (target) => {
        dependencyFiles = target.dependencyFiles;
        return true;
      },
      ...patch,
    });
    const { ports } = setup({ "tool-a": [report(sarif())] }, files, omitted);
    prepare(ports);
    const { stages, score } = await runAudit(request, [spy], ports);
    return { dependencyFiles, stages, score, unchecked: stages.slice(1).map(({ stage }) => stage) };
  };
  const manifest = JSON.stringify({ dependencies: { next: "1" } });

  test("a language nobody checks gives one skipped stage and an incomplete scan", async () => {
    const { stages, score } = await audit({ "requirements.txt": "", "go.mod": "" });
    const skipped = { status: "skipped", toolVersion: ENGINE_VERSION, durationMs: 0, costUsd: 0 } as const;
    expect(stages.slice(1)).toEqual([
      { ...skipped, stage: "B2.dependencies.go", coverageNote: "พบ dependency ของ Go แต่เวอร์ชันนี้ยังไม่ตรวจ" },
      { ...skipped, stage: "B2.dependencies.python", coverageNote: "พบ dependency ของ Python แต่เวอร์ชันนี้ยังไม่ตรวจ" },
    ]);
    expect(score).toMatchObject({ complete: false, light: null, categories: { security: 100 } });
  });

  test.each(["setup.py", "Pipfile.lock", "requirements/base.txt"])("a repo with only %s is not green", async (path) => {
    for (const { stages, score } of [await audit({ [path]: "" }), await audit({}, [path])]) {
      expect(stages.slice(1)).toMatchObject([{ stage: "B2.dependencies.python", status: "skipped" }]);
      expect(score).toMatchObject({ complete: false, light: null });
    }
  });

  test("without any scanner the skipped stages are still there", async () => {
    const { ports } = setup({}, { "requirements.txt": "", "go.mod": "" });
    const { stages, score } = await runAudit(request, [], ports);
    expect(stages.map(({ status }) => status)).toEqual(["skipped", "skipped"]);
    expect(score).toMatchObject({ complete: false, light: null, categories: { security: null } });
  });

  test.each([
    ["python", "manifest", ["requirements.txt", "requirements-dev.txt", "requirements/base.txt"]],
    ["python", "manifest", ["pyproject.toml", "setup.py", "Pipfile"]],
    ["python", "lockfile", ["poetry.lock", "uv.lock", "Pipfile.lock"]],
    ["go", "manifest", ["go.mod"]],
    ["php", "manifest", ["composer.json"]],
    ["php", "lockfile", ["composer.lock"]],
    ["ruby", "manifest", ["Gemfile"]],
    ["ruby", "lockfile", ["Gemfile.lock"]],
    ["rust", "manifest", ["Cargo.toml"]],
    ["rust", "lockfile", ["Cargo.lock"]],
    ["java", "manifest", ["pom.xml", "build.gradle", "build.gradle.kts"]],
    ["npm", "lockfile", ["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock"]],
    ["npm", "lockfile", ["bun.lockb"]],
  ] as const)("%s %s names", async (ecosystem, kind, names) => {
    for (const name of names) {
      const file = { path: `sub dir/${name}`, ecosystem, kind, workspaceRoot: false };
      for (const { dependencyFiles, unchecked } of [
        await audit({ "a.ts": "", [file.path]: "" }),
        await audit({ "a.ts": "" }, [file.path]),
      ]) {
        expect(dependencyFiles).toEqual([file]);
        expect(unchecked).toEqual([`B2.dependencies.${ecosystem}`]);
      }
    }
  });

  test("one language gives one stage, whatever the number of files", async () => {
    const files = { "a/go.mod": "", "b/go.mod": "", "b/c/go.mod": "" };
    expect((await audit(files)).unchecked).toEqual(["B2.dependencies.go"]);
  });

  test("other names are not dependency files", async () => {
    const names = [
      "Requirements.txt",
      "my-requirements.txt",
      "requirements.txt.bak",
      "requirements/base.md",
      "requirements/dev/base.txt",
      "Requirements/base.txt",
      "my-requirements/base.txt",
      "requirements-dev/base.txt",
      "setup.cfg",
      "docs/setup.py.txt",
      "go.mod/readme",
      "GO.MOD",
      "xpackage.json",
      "package.json5",
      "constructor",
      "__proto__",
      "toString",
      "go.mod\n",
      " go.mod",
    ];
    const { dependencyFiles, unchecked, score } = await audit(
      Object.fromEntries(names.map((name) => [name, "{}"])),
      names,
    );
    expect(dependencyFiles).toEqual([]);
    expect(unchecked).toEqual([]);
    expect(score).toMatchObject({ complete: true, light: "green" });
  });

  test("the stage disappears when a scanner lists the language, and a scanner that does not apply counts", async () => {
    const files = { "requirements.txt": "", "go.mod": "", "package.json": manifest };
    const checked = await audit(files, [], { ecosystems: ["python", "npm"] });
    expect(checked.unchecked).toEqual(["B2.dependencies.go"]);
    const all = await audit(files, [], { ecosystems: ["python", "npm", "go"], appliesTo: () => false });
    expect(all.unchecked).toEqual([]);
    expect(all.score.complete).toBe(true);
  });

  test.each([
    ["dependencies", '{"dependencies":{"a":"1"}}', true],
    ["devDependencies", '{"devDependencies":{"a":"1"}}', true],
    ["optionalDependencies", '{"optionalDependencies":{"a":"1"}}', true],
    ["peerDependencies", '{"peerDependencies":{"a":"1"}}', true],
    ["nothing", "{}", false],
    ["empty groups", '{"dependencies":{},"devDependencies":{}}', false],
    ["an unknown group", '{"bundleDependencies":["a"],"constructor":{"a":"1"}}', false],
    ["an empty file", "", true],
    ["broken JSON", '{"dependencies":', true],
    ["a byte order mark", "\ufeff{}", true],
    ["null", "null", true],
    ["a list", "[]", true],
    ["text", '"x"', true],
    ["a group that is null", '{"dependencies":null}', true],
    ["a group that is a number", '{"dependencies":3}', true],
    ["a group that is a list", '{"dependencies":[]}', true],
    ["endless nesting", "[".repeat(200_000), true],
    ["a group written twice", '{"dependencies":{"a":"1"},"dependencies":{}}', false],
  ])("a package.json with %s", async (_name, text, declares) => {
    const { dependencyFiles, unchecked, score } = await audit({ "package.json": text });
    expect(dependencyFiles).toEqual([
      { path: "package.json", ecosystem: "npm", kind: "manifest", declares, workspaceRoot: false },
    ]);
    expect(unchecked).toEqual(declares ? ["B2.dependencies.npm"] : []);
    expect(score).toMatchObject({ complete: !declares, light: declares ? null : "green" });
  });

  test("the npm stage has its own label", async () => {
    const { stages } = await audit({ "package.json": manifest });
    expect(stages[1]?.coverageNote).toBe("พบ dependency ของ npm แต่เวอร์ชันนี้ยังไม่ตรวจ");
  });

  test("a package.json that is not in the copy or cannot be read declares dependencies", async () => {
    const expected: ScanTarget["dependencyFiles"] = [
      { path: "package.json", ecosystem: "npm", kind: "manifest", declares: true, workspaceRoot: false },
    ];
    const omitted = await audit({ "a.ts": "" }, ["package.json"]);
    const unreadable = await audit({ "package.json": "{}" }, [], {}, (ports) => {
      ports.workspace.readText = async () => {
        throw new Error("no permission");
      };
    });
    for (const { dependencyFiles, unchecked, stages } of [omitted, unreadable]) {
      expect(dependencyFiles).toEqual(expected);
      expect(unchecked).toEqual(["B2.dependencies.npm"]);
      expect(JSON.stringify(stages)).not.toContain("no permission");
    }
  });

  test.each([
    ["beside a manifest without dependencies", { "package.json": "{}", "yarn.lock": "" }, []],
    ["without a manifest", { "yarn.lock": "" }, ["B2.dependencies.npm"]],
    ["below a manifest without dependencies", { "package.json": "{}", "web/yarn.lock": "" }, ["B2.dependencies.npm"]],
  ] as [string, Record<string, string>, string[]][])("an npm lockfile %s", async (_name, files, unchecked) => {
    expect((await audit(files)).unchecked).toEqual(unchecked);
    const lockfiles = Object.keys(files).filter((path) => path.endsWith("yarn.lock"));
    const kept = Object.fromEntries(Object.entries(files).filter(([path]) => !lockfiles.includes(path)));
    expect((await audit({ "a.ts": "", ...kept }, lockfiles)).unchecked).toEqual(unchecked);
  });

  test.each([
    ["a list", { "package.json": '{"workspaces":["a/*"]}' }, [], true],
    ["an object", { "package.json": '{"workspaces":{"packages":["a/*"]}}' }, [], true],
    ["a pnpm file", { "package.json": "{}", "pnpm-workspace.yaml": "" }, [], true],
    ["a pnpm file outside the copy", { "package.json": "{}" }, ["pnpm-workspace.yaml"], true],
    ["a pnpm file beside a broken manifest", { "package.json": "{", "pnpm-workspace.yaml": "" }, [], true],
    ["a pnpm file in another folder", { "package.json": "{}", "web/pnpm-workspace.yaml": "" }, [], false],
    ["an empty list", { "package.json": '{"workspaces":[]}' }, [], false],
    ["null", { "package.json": '{"workspaces":null}' }, [], false],
    ["true", { "package.json": '{"workspaces":true}' }, [], false],
    ["numbers", { "package.json": '{"workspaces":[1]}' }, [], false],
    ["an object without packages", { "package.json": '{"workspaces":{"nohoist":["a"]}}' }, [], false],
  ] as [string, Record<string, string>, string[], boolean][])(
    "workspaces given as %s",
    async (_name, files, omitted, workspaceRoot) => {
      const { dependencyFiles } = await audit(files, omitted);
      expect(dependencyFiles.map((file) => file.workspaceRoot)).toEqual([workspaceRoot]);
    },
  );
});

test("stack detection reads package.json and Dockerfile names only", async () => {
  const profile = async (files: Record<string, string>) => {
    const { ports } = setup({ "tool-a": [report(sarif())] }, files);
    return (await runAudit(request, [adapter()], ports)).stack;
  };
  const next = JSON.stringify({ dependencies: { next: "1" }, devDependencies: { typescript: "1" } });
  expect(await profile({ "web/package.json": next, "web/Dockerfile": "" })).toMatchObject({
    languages: ["javascript", "typescript"],
    frameworks: ["nextjs"],
    hasDocker: true,
  });
  for (const broken of ["{", "null", '{"dependencies":3}']) {
    expect(await profile({ "package.json": broken })).toMatchObject({ languages: ["javascript"], frameworks: [] });
  }
  const partlyBroken = '{"dependencies":{"next":"1"},"devDependencies":3}';
  expect(await profile({ "package.json": partlyBroken })).toMatchObject({ frameworks: ["nextjs"] });
  expect(await profile({ "a.py": "" })).toMatchObject({ languages: [], hasDocker: false });
});
