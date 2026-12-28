// The golden samples in ../samples/v1. A schema change that breaks a payload somebody already stored fails here.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import {
  auditFailureV1Schema,
  auditResultV1Schema,
  jobManifestV1Schema,
  jobOutputV1Schema,
  reportModelV1Schema,
} from "./index.ts";

const readText = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const readSample = (path: string): unknown => JSON.parse(readText(`samples/v1/${path}`));

const contracts = new Map<string, { schema: z.ZodType; fromJson: z.ZodType }>(
  Object.entries({
    "audit-failure": auditFailureV1Schema,
    "audit-result": auditResultV1Schema,
    "job-manifest": jobManifestV1Schema,
    "job-output": jobOutputV1Schema,
    "report-model": reportModelV1Schema,
  }).map(([name, schema]) => {
    // The committed file and not a fresh rendering, because the file is what a host without Zod reads.
    return [name, { schema, fromJson: z.fromJSONSchema(JSON.parse(readText(`schemas/${name}.v1.json`))) }];
  }),
);
function contractOf(file: string) {
  const contract = contracts.get(file.split("/")[0] ?? "");
  if (contract === undefined) throw new Error(`${file} is not in the folder of a contract`);
  return contract;
}

/** Everything except the contract folders themselves, so a stray file or folder is noticed as well. */
const listSamples = (kind: "valid" | "invalid") =>
  readdirSync(new URL(`../samples/v1/${kind}/`, import.meta.url), { recursive: true, encoding: "utf8" })
    .filter((name) => !contracts.has(name))
    .sort();
const valid = listSamples("valid");
const invalid = listSamples("invalid");
const UNKNOWN_FIELDS = "audit-result/unknown-fields.json";

/** `base` is the valid sample that an invalid one was made from, and `path` is where Zod reports the problem. */
const index = z
  .record(z.string(), z.strictObject({ base: z.string(), path: z.array(z.union([z.string(), z.int()])) }))
  .parse(readSample("invalid-index.json"));

/** The number of values that differ. A key that only one side has is one difference, whatever it holds. */
function countChanges(before: unknown, after: unknown): number {
  if (Object.is(before, after)) return 0;
  if (typeof before !== "object" || typeof after !== "object" || before === null || after === null) return 1;
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].reduce((sum, key) => sum + countChanges(Reflect.get(before, key), Reflect.get(after, key)), 0);
}

describe("AC-15: the sample files", () => {
  test.each([...contracts.keys()])("%s has valid and invalid samples", (contract) => {
    expect(valid.filter((file) => file.startsWith(`${contract}/`))).not.toBeEmpty();
    expect(invalid.filter((file) => file.startsWith(`${contract}/`))).not.toBeEmpty();
  });

  test("the index lists exactly the invalid samples", () => {
    expect(invalid).toEqual(Object.keys(index).sort());
  });
});

describe("AC-15: a valid sample passes Zod and the committed JSON Schema", () => {
  test.each(valid)("%s", (file) => {
    const { schema, fromJson } = contractOf(file);
    const sample = readSample(`valid/${file}`);
    expect(fromJson.safeParse(sample).error).toBeUndefined();
    const parsed = schema.parse(sample);
    // Most schemas drop unknown keys, so without this a misspelled optional field would pass.
    if (file !== UNKNOWN_FIELDS) expect(parsed).toStrictEqual(sample);
  });
});

describe("AC-15: an invalid sample breaks one rule", () => {
  test.each(Object.entries(index))("%s", (file, { base, path }) => {
    const { schema, fromJson } = contractOf(file);
    const sample = readSample(`invalid/${file}`);
    expect(countChanges(readSample(`valid/${base}`), sample)).toBe(1);
    expect(schema.safeParse(sample).error?.issues.map((issue) => issue.path)).toEqual([path]);
    // Success only: this side reports a problem inside a union at the root.
    expect(fromJson.safeParse(sample).success).toBe(false);
  });
});

test("AC-25: unknown fields at every level are dropped and nothing else is", () => {
  let objects = 0;
  let unknownFields = 0;
  const known: unknown = JSON.parse(readText(`samples/v1/valid/${UNKNOWN_FIELDS}`), (key, value) => {
    if (key === "addedLater") {
      unknownFields++;
      return undefined; // Removes the key.
    }
    if (typeof value === "object" && value !== null && !Array.isArray(value)) objects++;
    return value;
  });
  expect(unknownFields).toBe(objects);

  const kept = auditResultV1Schema.parse(readSample(`valid/${UNKNOWN_FIELDS}`));
  expect(kept as unknown).toStrictEqual(known);
  // Every optional object is in the sample, so "every level" includes them.
  expect(kept.findings[0]).toMatchObject({
    location: { startLine: 40, endLine: 41 },
    package: expect.any(Object),
    codeEvidence: expect.any(Object),
    fix: expect.any(Object),
  });
});

describe("AC-15: the valid samples include", () => {
  const read = <Payload>(contract: string, schema: z.ZodType<Payload>) =>
    valid.filter((file) => file.startsWith(`${contract}/`)).map((file) => schema.parse(readSample(`valid/${file}`)));
  const results = read("audit-result", auditResultV1Schema);
  const findings = results.flatMap((result) => result.findings);
  const failures = read("audit-failure", auditFailureV1Schema);
  const manifests = read("job-manifest", jobManifestV1Schema);
  const outputs = read("job-output", jobOutputV1Schema);
  const reports = read("report-model", reportModelV1Schema);
  const manifestKeys = Object.entries(jobManifestV1Schema.shape);
  const requiredKeys = manifestKeys.filter(([, field]) => !field.safeParse(undefined).success);

  test.each([
    ["a complete result", results.some(({ score }) => score.complete)],
    ["an incomplete result", results.some(({ score }) => !score.complete)],
    ["a finding with lines", findings.some(({ location }) => location.startLine !== undefined)],
    ["a finding without lines", findings.some(({ location }) => location.startLine === undefined)],
    ["a finding about a package", findings.some((finding) => finding.package !== undefined)],
    ["a finding with only codeEvidence", findings.some((f) => f.codeEvidence && f.evidenceIds.length === 0)],
    ["a failure with a limit", failures.some(({ limit }) => limit !== undefined)],
    ["a failure without a limit", failures.some(({ limit }) => limit === undefined)],
    ["a minimal manifest", manifests.some((manifest) => Object.keys(manifest).length === requiredKeys.length)],
    ["a full manifest", manifests.some((manifest) => Object.keys(manifest).length === manifestKeys.length)],
    ["a result as job output", outputs.some(({ kind }) => kind === "audit-result")],
    ["a failure as job output", outputs.some(({ kind }) => kind === "audit-failure")],
    ["a simple report", reports.some(({ tier }) => tier === "simple")],
    ["a full report", reports.some(({ tier }) => tier === "full")],
    // 120 characters and 240 UTF-16 units. JSON Schema counts the characters.
    ["a label of 120 emoji", results.some(({ projectLabel }) => projectLabel === "\u{1f642}".repeat(120))],
  ])("%s", (_variant, present) => {
    expect(present).toBe(true);
  });
});
