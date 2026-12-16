import { z } from "zod";

export const WAITLIST_ERROR_CODES = [
  "INVALID_REQUEST",
  "INVALID_EMAIL",
  "INVALID_SOURCE",
  "RATE_LIMITED",
  "METHOD_NOT_ALLOWED",
  "SERVER_ERROR",
] as const;

export type WaitlistErrorCode = (typeof WAITLIST_ERROR_CODES)[number];

export const waitlistRequestSchema = z.object({
  email: z.string().max(1000),
  source: z.string().max(1000).optional(),
  website: z.string().max(1000).optional(),
});

export const waitlistEmailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

export const waitlistSourceSchema = z
  .string()
  .trim()
  .max(200)
  .transform((value) => (value.length > 0 ? value : null));

export const waitlistResponseSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), code: z.enum(WAITLIST_ERROR_CODES) }),
]);

export type WaitlistRequest = z.infer<typeof waitlistRequestSchema>;
export type WaitlistResponse = z.infer<typeof waitlistResponseSchema>;
