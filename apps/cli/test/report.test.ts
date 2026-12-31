// The reports of a real scan. Invented findings cannot show that the texts a scanner really writes give nothing away.
import { describe, expect, test } from "bun:test";
import { buildReportModel } from "@yant/report";
import { sampleRepo, scan, setDependencies, setUpScans, skipGitleaks, skipOsv } from "./helpers.ts";

setUpScans();

// Two dots in each version, so none of them can match a score or a time.
const VULNERABLE = [
  { name: "yant-fixture-cvss", version: "0.7.31", fixedVersion: "1.2.0" },
  { name: "yant-fixture-label", version: "1.9.47", fixedVersion: "2.0.1" },
];

function vulnerableRepo(): string {
  const repo = sampleRepo("clean");
  setDependencies(repo, Object.fromEntries(VULNERABLE.map(({ name, version }) => [name, version])));
  return repo;
}

describe.skipIf(skipGitleaks || skipOsv)("with both tools", () => {
  test("AC-22: the simple report counts vulnerable packages and does not say which", async () => {
    const { result } = await scan(vulnerableRepo());
    expect(result.findings.map((finding) => finding.package)).toEqual(
      expect.arrayContaining(VULNERABLE.map((details) => expect.objectContaining(details))),
    );

    const simple = buildReportModel(result, "simple");
    expect(simple.summary.bySeverity).toEqual({ critical: 1, high: 1, medium: 0, low: 0, info: 0 });
    expect(simple).toMatchObject({ topFindings: [{}, {}] });

    const details = VULNERABLE.flatMap((details) => Object.values(details));
    const mentionedIn = (report: object) => details.filter((detail) => JSON.stringify(report).includes(detail));
    expect(mentionedIn(simple)).toEqual([]);
    // Without this a search that never matches would pass as well.
    expect(mentionedIn(buildReportModel(result, "full"))).toEqual(details);
  });
});
