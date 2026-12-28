import { z } from "zod";
import { auditResultV1Schema, scorecardSchema, stageRunSchema } from "./audit-result.ts";
import { SCHEMA_VERSION } from "./common.ts";
import { type Category, evidenceSchema, findingSchema } from "./finding.ts";

const result = auditResultV1Schema.shape;
const score = scorecardSchema.shape;
const countSchema = z.int().min(0);

// What both reports show. A field belongs here only when a reader of the simple report may see it.
const reportFields = { schemaVersion: z.literal(SCHEMA_VERSION), kind: z.literal("report-model") };
const coverFields = { projectLabel: result.projectLabel, auditedAt: result.finishedAt, light: score.light };
const summaryFields = {
  score: score.overall,
  /** Open findings only, like `openFindings`. */
  bySeverity: z.object({
    critical: countSchema,
    high: countSchema,
    medium: countSchema,
    low: countSchema,
    info: countSchema,
  }),
};
const scopeFields = {
  method: z.literal("automated-static-scan"),
  complete: score.complete,
  /** Numbers of stages. `partial` counts those that are ok and still left something out. */
  gaps: z.object({ failed: countSchema, timeout: countSchema, skipped: countSchema, partial: countSchema }),
};

// A category nobody checked has null and no number, so it can never be read as clean.
const simpleCategory = <C extends Category>(category: C) =>
  z.discriminatedUnion("assessed", [
    z.object({ category: z.literal(category), assessed: z.literal(true), openFindings: countSchema }),
    z.object({ category: z.literal(category), assessed: z.literal(false), openFindings: z.null() }),
  ]);
const fullCategory = <C extends Category>(category: C) =>
  z.discriminatedUnion("assessed", [
    z.object({
      category: z.literal(category),
      assessed: z.literal(true),
      openFindings: countSchema,
      score: score.overall.unwrap(),
    }),
    z.object({
      category: z.literal(category),
      assessed: z.literal(false),
      openFindings: z.null(),
      score: z.null(),
    }),
  ]);

const simpleReportSchema = z.object({
  ...reportFields,
  tier: z.literal("simple"),
  cover: z.object(coverFields),
  summary: z.object({
    ...summaryFields,
    categories: z.tuple([
      simpleCategory("security"),
      simpleCategory("performance"),
      simpleCategory("quality"),
      simpleCategory("readiness"),
    ]),
  }),
  /** The generic texts of the most serious open findings. */
  topFindings: z.array(z.object({ titleTh: z.string().min(1), impactTh: z.string().min(1) })).max(3),
  scope: z.object(scopeFields),
});

const reportFindingSchema = findingSchema.options[0]
  .pick({
    fingerprint: true,
    category: true,
    severity: true,
    confidence: true,
    status: true,
    titleTh: true,
    impactTh: true,
    location: true,
    package: true,
    cwe: true,
    fix: true,
  })
  .extend({ evidence: z.array(evidenceSchema.omit({ id: true })) });

const [finishedStage, unfinishedStage] = stageRunSchema.options;
const reportToolSchema = z.discriminatedUnion("status", [
  finishedStage.omit({ durationMs: true, costUsd: true }),
  unfinishedStage.omit({ durationMs: true, costUsd: true }),
]);

const fullReportSchema = z.object({
  ...reportFields,
  tier: z.literal("full"),
  cover: z.object({ ...coverFields, contentHash: result.contentHash }),
  summary: z.object({
    ...summaryFields,
    categories: z.tuple([
      fullCategory("security"),
      fullCategory("performance"),
      fullCategory("quality"),
      fullCategory("readiness"),
    ]),
  }),
  findings: z.array(reportFindingSchema),
  scope: z.object({
    ...scopeFields,
    engineVersion: result.engineVersion,
    fingerprintVersion: result.fingerprintVersion,
    scoringVersion: result.scoringVersion,
    tools: z.array(reportToolSchema),
  }),
});

/**
 * The data a host renders. `tier` names the report and not the checks that ran, which is `tier` of the result.
 *
 * The simple report has no field, not even an optional one, for what only the full report shows. Parsing one drops
 * such a field. Like a result, both ignore unknown keys.
 */
export const reportModelV1Schema = z.discriminatedUnion("tier", [simpleReportSchema, fullReportSchema]);
export type ReportModelV1 = z.infer<typeof reportModelV1Schema>;
