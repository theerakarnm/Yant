import { z } from "zod";

/**
 * Text that ends up in reports and terminals, where a control character could forge or hide output.
 * The range is spelled out because JSON Schema patterns carry no flags, and \p{Cc} needs one.
 */
export const printableText = (maxLength: number) =>
  z
    .string()
    .min(1)
    .max(maxLength)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting them is the purpose of this pattern
    .regex(/^[^\u0000-\u001f\u007f-\u009f]*$/);
