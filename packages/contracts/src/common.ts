import { z } from "zod";

export const SCHEMA_VERSION = 1;

export const tierSchema = z.enum(["basic", "full"]);
export type Tier = z.infer<typeof tierSchema>;

/** The name the host gives the scanned project. It comes from a person, so it is text and never an identifier. */
export const projectLabelSchema = z
  .string()
  .min(1)
  .max(120)
  .regex(
    // Bidirectional controls could make a report show another name, but emoji and some scripts need the joiners.
    // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting them is the purpose of this pattern
    /^(?!\s+$)[^\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]*$/,
  );

/**
 * A path relative to the scanned root, with "/" separators.
 * Rejects absolute paths and ".." segments only: every other name that can exist on disk must stay valid,
 * otherwise a scanned repo could break its own audit with an odd file name.
 */
export const relativePathSchema = z.string().regex(/^(?!\/)(?![\s\S]*(?:^|\/)\.\.(?:\/|$))[\s\S]+$/);

/**
 * 1-based, inclusive lines, or no lines at all when a problem belongs to a whole file. A made-up line would point the
 * reader at innocent code. The line order is checked by Zod only; JSON Schema cannot express it.
 *
 * The variant without lines forbids them. It ignores unknown keys, so without that it would accept every location and
 * drop the lines.
 */
export const locationSchema = z.union([
  z.object({ path: relativePathSchema, startLine: z.never().optional(), endLine: z.never().optional() }),
  z
    .object({
      path: relativePathSchema,
      startLine: z.int().min(1),
      endLine: z.int().min(1),
    })
    .refine((location) => location.endLine >= location.startLine, "endLine must not be before startLine"),
]);
export type Location = z.infer<typeof locationSchema>;
