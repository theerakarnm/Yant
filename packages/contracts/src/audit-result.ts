import { z } from "zod";
import { projectLabelSchema, SCHEMA_VERSION, tierSchema } from "./common.ts";
import { evidenceSchema, findingSchema } from "./finding.ts";

export const stackProfileSchema = z.object({
  languages: z.array(z.string()),
  frameworks: z.array(z.string()),
  databases: z.array(z.string()),
  authProviders: z.array(z.string()),
  deployTargets: z.array(z.string()),
  hasDocker: z.boolean(),
});
export type StackProfile = z.infer<typeof stackProfileSchema>;

const stageFields = {
  /** Pipeline step and tool, for example "B2.gitleaks". */
  stage: z.string().min(1),
  toolVersion: z.string().min(1),
  durationMs: z.number().nonnegative(),
  costUsd: z.number().nonnegative(),
  /** When the data the tool compares against was published, for tools that use any. Old data misses new problems. */
  dataPublishedAt: z.iso.datetime().optional(),
};

/** `coverageNote` says what was not checked. It is required unless the stage is ok, and allowed when it is. */
export const stageRunSchema = z.discriminatedUnion("status", [
  z.object({ ...stageFields, status: z.literal("ok"), coverageNote: z.string().min(1).optional() }),
  z.object({
    ...stageFields,
    status: z.enum(["failed", "skipped", "timeout"]),
    coverageNote: z.string().min(1),
  }),
]);
export type StageRun = z.infer<typeof stageRunSchema>;

const categoryScoreSchema = z.number().min(0).max(100).nullable();

export const scorecardSchema = z.object({
  /** null means no scanner covered the category, which is not the same as a perfect score. */
  categories: z.object({
    security: categoryScoreSchema,
    performance: categoryScoreSchema,
    quality: categoryScoreSchema,
    readiness: categoryScoreSchema,
  }),
  /** null means the scan was incomplete and found nothing serious, so no verdict is possible. */
  light: z.enum(["red", "amber", "green"]).nullable(),
  complete: z.boolean(),
});
export type Scorecard = z.infer<typeof scorecardSchema>;

/**
 * What the engine hands to a host. Every object in it ignores unknown keys, so a host with an older schema still reads
 * the result of an engine that added a field.
 */
export const auditResultV1Schema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  jobId: z.uuid(),
  /** Copied from the manifest. */
  projectLabel: projectLabelSchema.optional(),
  tier: tierSchema,
  engineVersion: z.string().min(1),
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
  stack: stackProfileSchema,
  stages: z.array(stageRunSchema),
  evidence: z.array(evidenceSchema),
  findings: z.array(findingSchema),
  score: scorecardSchema,
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
});
export type AuditResultV1 = z.infer<typeof auditResultV1Schema>;
