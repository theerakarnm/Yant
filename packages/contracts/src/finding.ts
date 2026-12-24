import { z } from "zod";
import { locationSchema, relativePathSchema } from "./common.ts";

export const CATEGORIES = ["security", "performance", "quality", "readiness"] as const;
export const categorySchema = z.enum(CATEGORIES);
export type Category = z.infer<typeof categorySchema>;

export const severitySchema = z.enum(["critical", "high", "medium", "low", "info"]);
export type Severity = z.infer<typeof severitySchema>;

export const confidenceSchema = z.enum(["high", "medium", "low"]);
export type Confidence = z.infer<typeof confidenceSchema>;

export const evidenceSchema = z.strictObject({
  id: z.string().min(1),
  tool: z.string().min(1),
  ruleId: z.string().min(1),
  location: locationSchema,
});
export type Evidence = z.infer<typeof evidenceSchema>;

/**
 * Text that ends up in reports and terminals, where a control character could forge or hide output.
 * The range is spelled out because JSON Schema patterns carry no flags, and \p{Cc} needs one.
 */
const printableText = (maxLength: number) =>
  z
    .string()
    .min(1)
    .max(maxLength)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting them is the purpose of this pattern
    .regex(/^[^\u0000-\u001f\u007f-\u009f]*$/);

const packageSchema = z.strictObject({
  /** Not an enum: a new ecosystem would break every reader of an older schema. */
  ecosystem: printableText(32),
  name: printableText(214),
  version: printableText(256),
  /** Absent when no version fixes every known problem. */
  fixedVersion: printableText(256).optional(),
  cves: z.array(z.string()),
  /** True only when the lockfile says so. False means production or unknown. */
  developmentOnly: z.boolean(),
});

const codeEvidenceSchema = z.strictObject({
  path: relativePathSchema,
  startLine: z.int().min(1),
  endLine: z.int().min(1),
  text: z.string().max(2000),
});

const findingFields = {
  id: z.string().min(1),
  jobId: z.uuid(),
  /** Stable across line shifts and unique within one result. */
  fingerprint: z.string().min(1),
  category: categorySchema,
  severity: severitySchema,
  confidence: confidenceSchema,
  sources: z.array(z.strictObject({ tool: z.string().min(1), ruleId: z.string().min(1) })).min(1),
  location: locationSchema,
  /** The dependency a finding is about. */
  package: packageSchema.optional(),
  cwe: z
    .string()
    .regex(/^CWE-\d+$/)
    .optional(),
  asvs: z.array(z.string()).optional(),
  status: z.enum(["open", "false_positive", "needs_review", "fixed"]),
  triagedBy: z.enum(["tool", "ai", "human"]),
  titleTh: z.string().min(1),
  impactTh: z.string().min(1),
  fix: z
    .strictObject({
      summaryTh: z.string().min(1),
      stepsTh: z.array(z.string().min(1)),
      effort: z.enum(["S", "M", "L"]),
    })
    .optional(),
};

/** A union, not a refinement, so "evidenceIds or codeEvidence" also survives in the exported JSON Schema. */
export const findingSchema = z.union([
  z.strictObject({
    ...findingFields,
    evidenceIds: z.array(z.string().min(1)).min(1),
    codeEvidence: codeEvidenceSchema.optional(),
  }),
  z.strictObject({
    ...findingFields,
    evidenceIds: z.array(z.string().min(1)),
    codeEvidence: codeEvidenceSchema,
  }),
]);
export type Finding = z.infer<typeof findingSchema>;
