import { z } from "zod";
import { SCHEMA_VERSION } from "./common.ts";

/** Every reason this version gives for rejecting an input. A newer engine can add one. */
export const AUDIT_FAILURE_CODES = [
  "input_not_zip",
  "zip_empty",
  "zip_too_large",
  "zip_truncated",
  "zip_corrupt",
  "zip_encrypted",
  "zip_unsupported_method",
  "zip_unsafe_path",
  "zip_path_too_long",
  "zip_too_many_entries",
  "zip_inconsistent",
  "zip_duplicate_name",
  "zip_case_collision",
  "input_too_many_files",
  "input_too_large",
  "input_no_files",
  "input_timeout",
] as const;
export type AuditFailureCode = (typeof AUDIT_FAILURE_CODES)[number];

/**
 * What the engine hands to a host instead of a result when it rejects the input. Like a result it ignores unknown keys.
 * It holds no text from the input.
 */
export const auditFailureV1Schema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  kind: z.literal("audit-failure"),
  jobId: z.uuid(),
  engineVersion: z.string().min(1),
  /** Not an enum: a new code would break every reader of an older schema. See `AUDIT_FAILURE_CODES`. */
  code: z.string().regex(/^[a-z][a-z0-9_]*$/),
  message: z.string().min(1),
  messageTh: z.string().min(1),
  /** The limit that was exceeded, with the value that applied to this job. */
  limit: z.object({ name: z.string().min(1), max: z.number().positive() }).optional(),
  failedAt: z.iso.datetime(),
});
export type AuditFailureV1 = z.infer<typeof auditFailureV1Schema>;
