import type { AuditResultV1, Category, Evidence, Finding, Location, ReportModelV1, StageRun } from "@yant/contracts";
import { countBySeverity, countGaps } from "./counts.ts";
import type { LinkedFinding } from "./evidence.ts";
import { compareEvidence, compareFindings, compareText } from "./order.ts";

type FullReport = Extract<ReportModelV1, { tier: "full" }>;
type ReportFinding = FullReport["findings"][number];
type ReportTool = FullReport["scope"]["tools"][number];
type CategorySummary<C> = { category: C } & (
  | { assessed: true; openFindings: number; score: number }
  | { assessed: false; openFindings: null; score: null }
);

/** Copies field by field, so a key that the contract does not know never reaches a reader. */
export function buildFullReport(result: AuditResultV1, findings: readonly LinkedFinding[]): FullReport {
  const { projectLabel, finishedAt, contentHash, score, stages } = result;
  const { engineVersion, fingerprintVersion, scoringVersion } = result;
  const open = result.findings.filter((finding) => finding.status === "open");
  const summarize = <C extends Category>(category: C): CategorySummary<C> => {
    const categoryScore = score.categories[category];
    if (categoryScore === null) return { category, assessed: false, openFindings: null, score: null };
    const openFindings = open.filter((finding) => finding.category === category).length;
    return { category, assessed: true, openFindings, score: categoryScore };
  };
  return {
    schemaVersion: 1,
    kind: "report-model",
    tier: "full",
    cover: {
      ...(projectLabel === undefined ? {} : { projectLabel }),
      auditedAt: finishedAt,
      light: score.light,
      contentHash,
    },
    summary: {
      score: score.overall,
      bySeverity: countBySeverity(open),
      categories: [summarize("security"), summarize("performance"), summarize("quality"), summarize("readiness")],
    },
    findings: findings.toSorted((a, b) => compareFindings(a.finding, b.finding)).map(copyFinding),
    scope: {
      method: "automated-static-scan",
      complete: score.complete,
      gaps: countGaps(stages),
      engineVersion,
      fingerprintVersion,
      scoringVersion,
      tools: stages.toSorted((a, b) => compareText(a.stage, b.stage)).map(copyTool),
    },
  };
}

function copyFinding({ finding, evidence }: LinkedFinding): ReportFinding {
  const { fingerprint, category, severity, confidence, status, titleTh, impactTh, location, cwe, fix } = finding;
  return {
    fingerprint,
    category,
    severity,
    confidence,
    status,
    titleTh,
    impactTh,
    location: copyLocation(location),
    evidence: evidence.toSorted(compareEvidence).map(copyEvidence),
    ...(finding.package === undefined ? {} : { package: copyPackage(finding.package) }),
    ...(cwe === undefined ? {} : { cwe }),
    ...(fix === undefined ? {} : { fix: copyFix(fix) }),
  };
}

function copyEvidence({ tool, ruleId, location }: Evidence): ReportFinding["evidence"][number] {
  return { tool, ruleId, location: copyLocation(location) };
}

function copyLocation({ path, startLine, endLine }: Location): Location {
  const shownPath = escapeControls(path);
  return startLine === undefined ? { path: shownPath } : { path: shownPath, startLine, endLine };
}

function copyPackage(source: NonNullable<Finding["package"]>): NonNullable<ReportFinding["package"]> {
  const { ecosystem, name, version, fixedVersion, cves, developmentOnly } = source;
  return {
    ecosystem,
    name,
    version,
    ...(fixedVersion === undefined ? {} : { fixedVersion }),
    cves: [...cves],
    developmentOnly,
  };
}

function copyFix({ summaryTh, stepsTh, effort }: NonNullable<Finding["fix"]>): NonNullable<ReportFinding["fix"]> {
  return { summaryTh, stepsTh: [...stepsTh], effort };
}

function copyTool(run: StageRun): ReportTool {
  const { stage, toolVersion, dataPublishedAt } = run;
  const published = dataPublishedAt === undefined ? {} : { dataPublishedAt };
  if (run.status !== "ok") {
    return { stage, toolVersion, status: run.status, ...published, coverageNote: run.coverageNote };
  }
  const note = run.coverageNote === undefined ? {} : { coverageNote: run.coverageNote };
  return { stage, toolVersion, status: run.status, ...published, ...note };
}

/** The scanned repo chooses its file names. A newline or a change of direction in one could forge text in a report. */
function escapeControls(path: string): string {
  return path.replace(/[\p{Cc}\p{Bidi_Control}]/gu, (character) => {
    // All of these characters are one code unit long.
    const hex = character.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0");
    return `\\u{${hex}}`;
  });
}
