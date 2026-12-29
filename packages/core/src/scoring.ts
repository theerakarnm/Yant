import { CATEGORIES, type Category, type Finding, type Scorecard } from "@yant/contracts";

/** Goes up when the same findings could get another score or light. */
export const SCORING_VERSION = 1;

/** First guess, not calibrated against real audits yet. Changing a weight changes every user's score. */
export const SCORING = {
  severity: { critical: 40, high: 20, medium: 8, low: 3, info: 0 },
  confidence: { high: 1, medium: 0.6, low: 0.3 },
  /** What one tool can take from one category. Without it a long list from one tool hides what the others found. */
  maxDeductionPerTool: 50,
} as const;

export interface ScoringInput {
  findings: readonly Pick<Finding, "category" | "severity" | "confidence" | "status" | "sources">[];
  /** Categories with at least one stage that finished. */
  assessed: ReadonlySet<Category>;
  /** False when a stage that applies to this repo did not finish. */
  complete: boolean;
}

export function scoreFindings({ findings, assessed, complete }: ScoringInput): Scorecard {
  const open = findings.filter((finding) => finding.status === "open");
  const scoreCategory = (category: Category): number | null => {
    if (!assessed.has(category)) return null;
    const lostByTool = new Map<string | undefined, number>();
    for (const { severity, confidence, sources } of open.filter((finding) => finding.category === category)) {
      const tool = sources[0]?.tool; // The most serious source, which also gave the severity.
      const points = SCORING.severity[severity] * SCORING.confidence[confidence];
      lostByTool.set(tool, (lostByTool.get(tool) ?? 0) + points);
    }
    const lost = [...lostByTool.values()].reduce(
      (sum, points) => sum + Math.min(points, SCORING.maxDeductionPerTool),
      0,
    );
    return Math.max(0, Math.round((100 - lost) * 10) / 10);
  };
  const categories = Object.fromEntries(
    CATEGORIES.map((name) => [name, scoreCategory(name)]),
  ) as Scorecard["categories"];
  const scores = Object.values(categories).filter((score) => score !== null);
  return {
    categories,
    overall: scores.length === 0 ? null : Math.min(...scores),
    light: pickLight(open, complete && assessed.size > 0),
    complete,
  };
}

/** Reads the findings and not the score, so the limit per tool can never hide a serious one. */
function pickLight(open: ScoringInput["findings"], canBeGreen: boolean): Scorecard["light"] {
  if (open.some((finding) => finding.severity === "critical")) return "red";
  if (open.some((finding) => finding.severity === "high")) return "amber";
  // Green after an incomplete scan would call unchecked code safe.
  return canBeGreen ? "green" : null;
}
