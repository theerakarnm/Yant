#!/usr/bin/env -S bun --config=/dev/null --no-env-file
// The flags above matter: people run "yant scan ." inside the scanned repo, and without them Bun would run that repo's
// bunfig.toml preload scripts and load its .env before this file starts.
import { randomUUID } from "node:crypto";
import { stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { parseArgs } from "node:util";
import { auditDirectory, InputError, RejectedInputError, resolveDataRoot } from "@yant/sandbox";
import { gitleaks } from "@yant/scanner-gitleaks";
import { osv } from "@yant/scanner-osv";

const USAGE = "usage: yant scan <dir|zip> [--out <file>]";

async function main(): Promise<void> {
  const { input, out } = readArguments();
  if (out !== undefined && (await isSameFile(input, out))) throw new InputError("--out must not be the input itself");
  const { dataRoot, warning } = resolveDataRoot({ env: process.env, execArgv: process.execArgv, home: homedir() });
  if (warning !== undefined) console.error(`yant: ${warning}`);
  const result = await auditDirectory(input, {
    jobId: randomUUID(),
    tier: "basic",
    adapters: [gitleaks, osv],
    dataRoot,
    log: (message) => console.error(`yant: ${message}`),
    ...(out === undefined ? {} : { ignoreFile: out }),
  });
  const json = `${JSON.stringify(result, null, 2)}\n`;
  if (out === undefined) process.stdout.write(json);
  else await writeFile(out, json);
}

function readArguments(): { input: string; out: string | undefined } {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: "string" } } });
    const [command, input, ...extra] = positionals;
    if (command === "scan" && input !== undefined && extra.length === 0) return { input, out: values.out };
  } catch {
    // Unknown option or missing value: the usage line says what is allowed.
  }
  throw new InputError(USAGE);
}

/** Compares the files and not the paths, because writing goes through a link. A path without a file is no match. */
async function isSameFile(a: string, b: string): Promise<boolean> {
  const [first, second] = await Promise.all([a, b].map((path) => stat(path).catch(() => undefined)));
  return first !== undefined && first.dev === second?.dev && first.ino === second.ino;
}

try {
  await main();
} catch (error) {
  if (error instanceof RejectedInputError) {
    console.error(`yant: input rejected (${error.code}): ${error.message}`);
    process.exitCode = 3;
  } else {
    const message = error instanceof Error ? error.message : String(error);
    console.error(error instanceof InputError ? `yant: ${message}` : `yant: engine error: ${message}`);
    process.exitCode = 2;
  }
}
