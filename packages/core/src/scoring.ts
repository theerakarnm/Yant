import { CATEGORIES, type Category, type Finding, type Scorecard } from "@yant/contracts";

/** First guess, not calibrated against real audits yet. Changing a weight changes every user's score. */
export const SCORING = {
  severity: { critical: 40, high: 20, medium: 8, low: 3, info: 0 },
  confidence: { high: 1, medium: 0.6, low: 0.3 },
} as const;

export interface ScoringInput {
  findings: readonly Pick<Finding, "category" | "severity" | "confidence" | "status">[];
  /** Categories with at least one stage that finished. */
  assessed: ReadonlySet<Category>;
  /** False when a stage that applies to this repo did not finish. */
  complete: boolean;
}

export function scoreFindings({ findings, assessed, complete }: ScoringInput): Scorecard {
  const open = findings.filter((finding) => finding.status === "open");
  const scoreCategory = (category: Category): number | null => {
    if (!assessed.has(category)) return null;
    const lost = open
      .filter((finding) => finding.category === category)
      .reduce((sum, { severity, confidence }) => sum + SCORING.severity[severity] * SCORING.confidence[confidence], 0);
    return Math.max(0, Math.round((100 - lost) * 10) / 10);
  };
  return {
    categories: Object.fromEntries(CATEGORIES.map((name) => [name, scoreCategory(name)])) as Scorecard["categories"],
    light: pickLight(open, complete && assessed.size > 0),
    complete,
  };
}

function pickLight(open: ScoringInput["findings"], canBeGreen: boolean): Scorecard["light"] {
  if (open.some((finding) => finding.severity === "critical")) return "red";
  if (open.some((finding) => finding.severity === "high")) return "amber";
  // Green after an incomplete scan would call unchecked code safe.
  return canBeGreen ? "green" : null;
}
