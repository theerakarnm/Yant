#!/usr/bin/env -S bun --config=/dev/null --no-env-file
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { parseArgs } from "node:util";
import { type AuditFailureV1, type AuditResultV1, type JobManifestV1, jobManifestV1Schema } from "@yant/contracts";
import {
  auditDirectory,
  buildAuditFailure,
  INTAKE_LIMITS,
  InputError,
  RejectedInputError,
  resolveDataRoot,
} from "@yant/sandbox";
import { gitleaks } from "@yant/scanner-gitleaks";
import { osv } from "@yant/scanner-osv";
import { resolveKeys, writeOutput } from "./store.ts";

const USAGE = "usage: yant-runner <manifest.json> --store <dir>";

/** The contract cannot know the defaults of the engine, which are also the highest limits a host may ask for. */
const manifestSchema = jobManifestV1Schema.superRefine(({ limits }, context) => {
  const wanted: Record<string, number | undefined> = limits ?? {};
  for (const [name, maximum] of Object.entries(INTAKE_LIMITS)) {
    if ((wanted[name] ?? 0) <= maximum) continue;
    context.addIssue({ code: "too_big", origin: "number", maximum, path: ["limits", name] });
  }
});

async function main(): Promise<void> {
  const { manifestPath, store } = readArguments();
  const manifest = await readManifest(manifestPath);
  if (manifest.tier !== "basic" || manifest.stage !== "scan") {
    throw new InputError(`only tier "basic" with stage "scan" works, got "${manifest.tier}" with "${manifest.stage}"`);
  }
  const { input, output } = await resolveKeys(store, manifest.inputKey, manifest.outputKey);
  const { dataRoot, warning } = resolveDataRoot({ env: process.env, execArgv: process.execArgv, home: homedir() });
  if (warning !== undefined) console.error(`yant-runner: ${warning}`);
  const log = (message: string) => console.error(`yant-runner: ${message}`);
  let payload: AuditResultV1 | AuditFailureV1;
  try {
    payload = await auditDirectory(input, {
      ...manifest.limits,
      jobId: manifest.jobId,
      tier: manifest.tier,
      maxMinutes: manifest.budget.maxMinutes,
      ...(manifest.projectLabel === undefined ? {} : { projectLabel: manifest.projectLabel }),
      adapters: [gitleaks, osv],
      dataRoot,
      log,
    });
  } catch (error) {
    if (!(error instanceof RejectedInputError)) throw error;
    payload = buildAuditFailure(error, manifest.jobId);
  }
  await writeOutput(output, `${JSON.stringify(payload, null, 2)}\n`);
  if (payload.kind === "audit-failure") {
    log(`input rejected (${payload.code}): ${payload.message}`);
    process.exitCode = 3;
  }
}

function readArguments(): { manifestPath: string; store: string } {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { store: { type: "string" } } });
    const [manifestPath, ...extra] = positionals;
    if (manifestPath !== undefined && values.store && extra.length === 0) return { manifestPath, store: values.store };
  } catch {
    // Unknown option or missing value: the usage line says what is allowed.
  }
  throw new InputError(USAGE);
}

async function readManifest(path: string): Promise<JobManifestV1> {
  const text = await readFile(path, "utf8").catch(() => {
    throw new InputError(`cannot read the manifest: ${path}`);
  });
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new InputError("the manifest is not valid JSON");
  }
  const manifest = manifestSchema.safeParse(json);
  if (manifest.success) return manifest.data;
  // Only names of fields and rules. A value could be a credential somebody put there by mistake.
  const problems = manifest.error.issues.map((issue) => `${issue.path.join(".") || "manifest"}: ${issue.code}`);
  throw new InputError(`the manifest is not a valid JobManifestV1 (${problems.join("; ")})`);
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(error instanceof InputError ? `yant-runner: ${message}` : `yant-runner: engine error: ${message}`);
  process.exitCode = 2;
}
