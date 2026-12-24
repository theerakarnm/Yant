import type { RawFinding } from "./sarif.ts";

const MAX_LINE_CHARS = 2000;

/**
 * Removes every value that could be a secret from a line of code and keeps its shape.
 *
 * Tool columns are not used to cut the secret out: gitleaks counts bytes, so one Thai character earlier on the line
 * would leave part of the secret in place. Over-masking is fine here, a leftover secret is not.
 */
export function maskLine(line: string): string {
  return line
    .slice(0, MAX_LINE_CHARS) // Bounds the work a hostile one-line file can cause.
    .replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, "$1*$1")
    .replace(/([=:]\s*)[^\s"'`]+/g, "$1*")
    .replace(/[A-Za-z0-9+/_\-.~%]{10,}/g, "*")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Creates the fingerprint function for one audit. It must be called in file order.
 *
 * A fingerprint covers tool, rule, path and the masked first line of the finding, but no line number, so it survives
 * edits elsewhere in the file. Identical lines get a counter, which keeps fingerprints unique within a result.
 * Known limit: when the first of two identical lines is fixed, the second one takes over its fingerprint.
 */
export function createFingerprinter(readText: (path: string) => Promise<string>) {
  let current: { path: string; lines: string[]; masked: Map<number, string> } | undefined;
  const seen = new Map<string, number>();
  return async (finding: RawFinding): Promise<string> => {
    if (current?.path !== finding.path) {
      current = { path: finding.path, lines: (await readText(finding.path)).split("\n"), masked: new Map() };
    }
    const masked = current.masked.get(finding.startLine) ?? maskLine(current.lines[finding.startLine - 1] ?? "");
    current.masked.set(finding.startLine, masked);
    const key = JSON.stringify([finding.tool, finding.ruleId, finding.path, masked]);
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);
    return sha256Hex(occurrence === 1 ? key : `${key}#${occurrence}`);
  };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
