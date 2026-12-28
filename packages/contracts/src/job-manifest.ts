import { z } from "zod";
import { projectLabelSchema, SCHEMA_VERSION, tierSchema } from "./common.ts";

const limitSchema = z.int().min(1).optional();

/** What a host hands to `yant-runner`. Strict on purpose: a manifest with an extra field, such as a credential, is rejected. */
export const jobManifestV1Schema = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION),
  jobId: z.uuid(),
  tier: tierSchema,
  stage: z.enum(["scan", "deep", "ai-pass"]),
  model: z.string().min(1).optional(),
  inputKey: z.string().min(1),
  outputKey: z.string().min(1),
  budget: z.strictObject({
    maxMinutes: z.number().positive(),
    maxUsd: z.number().nonnegative().optional(),
  }),
  /** Lowers the limits of the engine for this job. A limit that is left out keeps its default. */
  limits: z
    .strictObject({
      maxArchiveBytes: limitSchema,
      maxEntries: limitSchema,
      maxFiles: limitSchema,
      maxTotalBytes: limitSchema,
      maxFileBytes: limitSchema,
      maxPathBytes: limitSchema,
      maxPathDepth: limitSchema,
      maxExtractSeconds: limitSchema,
    })
    .optional(),
  projectLabel: projectLabelSchema.optional(),
});
export type JobManifestV1 = z.infer<typeof jobManifestV1Schema>;
