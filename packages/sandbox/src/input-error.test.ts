import { describe, expect, test } from "bun:test";
import { AUDIT_FAILURE_CODES, auditFailureV1Schema, jobManifestV1Schema } from "@yant/contracts";
import { ENGINE_VERSION } from "@yant/core";
import { buildAuditFailure, type ExceededLimit, InputError, RejectedInputError } from "./input-error.ts";
import { INTAKE_LIMITS, resolveLimits } from "./limits.ts";

const LIMITS = {
  zip_too_large: { name: "maxArchiveBytes", max: INTAKE_LIMITS.maxArchiveBytes },
  zip_path_too_long: { name: "maxPathBytes", max: INTAKE_LIMITS.maxPathBytes },
  zip_too_many_entries: { name: "maxEntries", max: INTAKE_LIMITS.maxEntries },
  input_too_many_files: { name: "maxFiles", max: INTAKE_LIMITS.maxFiles },
  input_too_large: { name: "maxTotalBytes", max: INTAKE_LIMITS.maxTotalBytes },
  input_timeout: { name: "maxExtractSeconds", max: INTAKE_LIMITS.maxExtractSeconds },
} as const satisfies Record<string, ExceededLimit>;

const reject = (code: (typeof AUDIT_FAILURE_CODES)[number]) => {
  switch (code) {
    case "zip_too_large":
    case "zip_path_too_long":
    case "zip_too_many_entries":
    case "input_too_many_files":
    case "input_too_large":
    case "input_timeout":
      return new RejectedInputError(code, LIMITS[code]);
    default:
      return new RejectedInputError(code);
  }
};

describe("RejectedInputError", () => {
  test("AC-20: every code has an English and a Thai message of its own", () => {
    const errors = AUDIT_FAILURE_CODES.map(reject);
    for (const { code, message, messageTh } of errors) {
      expect(message, code).toMatch(/^The[^<>\u0e00-\u0e7f]+[.)]$/);
      expect(messageTh, code).toMatch(/[\u0e00-\u0e7f]/);
      expect(messageTh, code).not.toContain("<");
    }
    expect(new Set(errors.map(({ message }) => message)).size).toBe(AUDIT_FAILURE_CODES.length);
    expect(new Set(errors.map(({ messageTh }) => messageTh)).size).toBe(AUDIT_FAILURE_CODES.length);
  });

  test.each<[string, string, ExceededLimit]>([
    ["100 MB", "100 MB", { name: "maxArchiveBytes", max: 100 * 1024 * 1024 }],
    ["1500 bytes", "1500 ไบต์", { name: "maxTotalBytes", max: 1500 }],
    ["1048577 bytes", "1048577 ไบต์", { name: "maxTotalBytes", max: 1024 * 1024 + 1 }],
    ["800 bytes", "800 ไบต์", { name: "maxPathBytes", max: 800 }],
    ["255 bytes", "255 ไบต์", { name: "maxSegmentBytes", max: 255 }],
    ["64 levels", "64 ระดับ", { name: "maxPathDepth", max: 64 }],
    ["1.5 seconds", "1.5 วินาที", { name: "maxExtractSeconds", max: 1.5 }],
    ["250000", "250000", { name: "maxEntries", max: 250_000 }],
  ])("AC-20: a limit reads as %s and %s", (en, th, limit) => {
    const { message, messageTh } = new RejectedInputError("zip_path_too_long", limit);
    expect(message).toEndWith(`(limit: ${en}).`);
    expect(messageTh).toEndWith(`(${th})`);
  });

  test("is an InputError, so a caller that knows only that one still works", () => {
    expect(reject("zip_empty")).toBeInstanceOf(InputError);
  });

  test("becomes a valid failure for the host, with the limit only when there is one", () => {
    const jobId = crypto.randomUUID();
    for (const code of AUDIT_FAILURE_CODES) {
      const error = reject(code);
      const failure = buildAuditFailure(error, jobId);
      expect(auditFailureV1Schema.parse(failure)).toEqual(failure);
      expect(failure).toMatchObject({ jobId, code, engineVersion: ENGINE_VERSION, message: error.message });
      expect("limit" in failure, code).toBe(code in LIMITS);
      if (error.limit !== undefined) expect(failure.limit).toEqual(error.limit);
    }
  });
});

describe("INTAKE_LIMITS", () => {
  test("has the agreed defaults", () => {
    expect(INTAKE_LIMITS).toEqual({
      maxArchiveBytes: 104_857_600,
      maxEntries: 250_000,
      maxFiles: 100_000,
      maxTotalBytes: 524_288_000,
      maxFileBytes: 5_242_880,
      maxPathBytes: 800,
      maxPathDepth: 64,
      maxExtractSeconds: 120,
    });
  });

  test("has the same names as the limits of a manifest", () => {
    const { limits } = jobManifestV1Schema.shape;
    expect(Object.keys(limits.unwrap().shape).sort()).toEqual(Object.keys(INTAKE_LIMITS).sort());
  });

  test("a lowered limit replaces its default, and a missing or undefined one does not", () => {
    expect(resolveLimits({})).toEqual({ ...INTAKE_LIMITS });
    expect(resolveLimits({ maxFiles: 3, maxEntries: undefined })).toEqual({ ...INTAKE_LIMITS, maxFiles: 3 });
    for (const name of Object.keys(INTAKE_LIMITS)) expect(resolveLimits({ [name]: 1 })).toMatchObject({ [name]: 1 });
  });
});
