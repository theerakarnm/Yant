import { z } from "zod";
import { SCHEMA_VERSION, tierSchema } from "./common.ts";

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
});
export type JobManifestV1 = z.infer<typeof jobManifestV1Schema>;
