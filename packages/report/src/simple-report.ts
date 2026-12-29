import type { AuditResultV1, Category, Finding, ReportModelV1 } from "@yant/contracts";
import { countBySeverity, countGaps } from "./counts.ts";
import { compareFindings } from "./order.ts";

type SimpleReport = Extract<ReportModelV1, { tier: "simple" }>;
type CategorySummary<C> = { category: C } & (
  | { assessed: true; openFindings: number }
  | { assessed: false; openFindings: null }
);

const MAX_TOP_FINDINGS = 3;

/**
 * Names every field it reads and never sees a full report. Removing fields from a full report instead would show the
 * reader each new field that somebody forgets to remove.
 */
export function buildSimpleReport(result: AuditResultV1): SimpleReport {
  const { projectLabel, finishedAt, score, stages } = result;
  const open = result.findings.filter((finding) => finding.status === "open");
  const summarize = <C extends Category>(category: C): CategorySummary<C> => {
    if (score.categories[category] === null) return { category, assessed: false, openFindings: null };
    const openFindings = open.filter((finding) => finding.category === category).length;
    return { category, assessed: true, openFindings };
  };
  return {
    schemaVersion: 1,
    kind: "report-model",
    tier: "simple",
    cover: {
      ...(projectLabel === undefined ? {} : { projectLabel }),
      auditedAt: finishedAt,
      light: score.light,
    },
    summary: {
      score: score.overall,
      bySeverity: countBySeverity(open),
      categories: [summarize("security"), summarize("performance"), summarize("quality"), summarize("readiness")],
    },
    topFindings: open.toSorted(compareFindings).slice(0, MAX_TOP_FINDINGS).map(describeWithoutDetails),
    scope: { method: "automated-static-scan", complete: score.complete, gaps: countGaps(stages) },
  };
}

/** `titleTh` and `impactTh` of a finding can name a package or a file. The generic texts never do. */
function describeWithoutDetails({ genericTitleTh, genericImpactTh }: Finding): SimpleReport["topFindings"][number] {
  return { titleTh: genericTitleTh, impactTh: genericImpactTh };
}
