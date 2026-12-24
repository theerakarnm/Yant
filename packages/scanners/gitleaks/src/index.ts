import { DEFAULT_TIMEOUT_MS, type ScannerAdapter } from "@yant/core";
import { describeRule } from "./rules.ts";

/** Keep equal to GITLEAKS_VERSION in images/scan/Dockerfile. A test compares the two. */
export const GITLEAKS_VERSION = "8.30.1";

export const gitleaks: ScannerAdapter = {
  id: "gitleaks",
  stage: "B2.gitleaks",
  category: "security",
  // Not read from the report: gitleaks always writes v8.0.0 there.
  toolVersion: GITLEAKS_VERSION,
  ecosystems: [],
  appliesTo: () => true,

  // The scanned repo must not be able to switch the scan off:
  // - .gitleaks.toml and .gitleaksignore are only read from the scan target. No flag disables the second one, so the
  //   target is the engine's own folder above the copy, where neither file exists.
  // - "gitleaks:allow" comments are ignored by flag.
  // Never add --verbose or a debug log level: both can print a secret in spite of --redact.
  command: ({ reportPath }) => ({
    argv: [
      "gitleaks",
      "dir",
      ".",
      "--no-banner",
      "--no-color",
      "--log-level=info",
      "--redact=100",
      "--ignore-gitleaks-allow",
      // By default leaks and crashes both exit with 1. With 0 for leaks, any other code is a real failure.
      "--exit-code=0",
      "--report-format=sarif",
      `--report-path=${reportPath}`,
    ],
    timeoutMs: DEFAULT_TIMEOUT_MS,
    reportPath,
    exitCodes: { 0: { read: true } },
  }),

  toSarif: (output) => repairRegions(output.report),
  describe: ({ ruleId }) => describeRule(ruleId),

  // gitleaks silently skips files by name or type, for example lock files, *.svg and any name that contains ".br".
  // Its byte count is the only trace of that.
  coverage: ({ stderr }, { totalBytes }) => {
    const count = /scanned ~(\d+) bytes/.exec(stderr)?.[1];
    if (count === undefined) return { status: "ok", note: "gitleaks did not say how much it scanned." };
    const missing = totalBytes - Number(count);
    if (missing <= 0) return undefined;
    return { status: "ok", note: `gitleaks skipped files with ${missing} of ${totalBytes} bytes.` };
  },
};

/** gitleaks writes endColumn 0 when a match ends at the end of a file. SARIF columns start at 1, so 0 means "unknown". */
function repairRegions(report: string): unknown {
  return JSON.parse(report, (key, value) => (key === "endColumn" && value === 0 ? undefined : value));
}
