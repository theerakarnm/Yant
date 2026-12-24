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
} from "./index.ts";

const jobId = "3f0c9c1e-6d1f-4c53-9a39-0f6d6f1f2a10";
const request = { jobId, tier: "basic" } as const;

interface Hit {
  rule?: string;
  path?: string;
  /** startLine, startColumn, endLine, endColumn */
  at: [number, number, number, number];
}
const sarif = (...hits: Hit[]) =>
  JSON.stringify({
    runs: [
      {
        results: hits.map(({ rule = "rule-a", path = "a.ts", at: [startLine, startColumn, endLine, endColumn] }) => ({
          ruleId: rule,
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: `source/${path}` },
                region: { startLine, startColumn, endLine, endColumn },
              },
            },
          ],
        })),
      },
    ],
  });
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
    appliesTo: () => true,
    command: ({ reportPath }) => ({ argv: [id], timeoutMs: 180_000, reportPath, successExitCodes: [0] }),
    toSarif: (output) => JSON.parse(output.report),
    describe: () => ({
      category: "security",
      severity: "high",
      confidence: "high",
      titleTh: "หัวข้อ",
      impactTh: "ผลกระทบ",
      ...meta,
    }),
    ...patch,
  };
}

function setup(outcomes: Record<string, CommandOutcome[]>, files: Record<string, string> = { "a.ts": "" }) {
  const calls: CommandSpec[] = [];
  let id = 0;
  let clock = 0;
  const ports: AuditPorts = {
    workspace: {
      sourceDir: "source",
      reportDir: "/reports",
      contentHash: "0".repeat(64),
      files: Object.keys(files),
      totalBytes: 10,
      readText: async (path) => files[path] ?? "",
    },
    runCommand: async (spec) => {
      calls.push(spec);
      clock += 1000;
      return outcomes[spec.argv[0]]?.shift() ?? { status: "not-found" };
    },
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
    const result = await runAudit(request, [adapter("tool-a", { coverageNote: () => "Tool gap." })], ports);
    expect(result.stages[0]).toMatchObject({ status: "ok", coverageNote: "Tool gap. 1 file left out." });
  });
});

describe("dedup", () => {
  const audit = async (outcomes: Record<string, string>, adapters: ScannerAdapter[]) => {
    const { ports } = setup(Object.fromEntries(Object.entries(outcomes).map(([id, text]) => [id, [report(text)]])));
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
  ] as [string, Hit[], number][])("one tool: %s", async (_name, hits, count) => {
    const result = await audit({ "tool-a": sarif(...hits) }, [adapter("tool-a", {}, { cwe: "CWE-798" })]);
    expect(result.findings).toHaveLength(count);
    expect(result.evidence).toHaveLength(hits.length);
    expect(new Set(result.findings.map((finding) => finding.fingerprint)).size).toBe(count);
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
  expect(await profile({ "a.py": "" })).toMatchObject({ languages: [], hasDocker: false });
});
