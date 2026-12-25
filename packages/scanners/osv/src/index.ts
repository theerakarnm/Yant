import { DEFAULT_TIMEOUT_MS, type ScannerAdapter } from "@yant/core";
import { findGaps, hasNpmDependencies } from "./coverage.ts";
import { describePackage } from "./description.ts";
import { readReport } from "./report.ts";
import { toSarifResults } from "./results.ts";

/** Keep equal to the version in images/scan/Dockerfile. */
export const OSV_SCANNER_VERSION = "2.8.1";

// With all plugins the repo can add packages to the report with a file of its own, and a Python file fails the scan
// because there is no database for it.
const NPM_PLUGINS = [
  "javascript/packagelockjson",
  "javascript/pnpmlock",
  "javascript/yarnlock",
  "javascript/bunlock",
].join(",");

export const osv: ScannerAdapter = {
  id: "osv",
  stage: "B2.osv",
  category: "security",
  toolVersion: OSV_SCANNER_VERSION,
  ecosystems: ["npm"],
  dataId: "osv-npm",
  appliesTo: hasNpmDependencies,

  command: ({ sourceDir, reportPath, dataDir }) => {
    if (dataDir === undefined) throw new Error("osv-scanner needs its database");
    return {
      argv: [
        "osv-scanner",
        "scan",
        "source",
        "--offline",
        // The scanned repo must not be able to switch the scan off with a .gitignore or an osv-scanner.toml.
        "--no-ignore",
        "--config",
        "/dev/null",
        "--recursive",
        // Without it a lockfile with nothing to report is missing, like one the tool could not read.
        "--all-packages",
        "--x-no-default-plugins",
        "--x-plugins",
        NPM_PLUGINS,
        // SARIF does not say which packages are for development only.
        "--format",
        "json",
        "--output-file",
        reportPath,
        `./${sourceDir}`,
      ],
      env: { OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY: dataDir },
      timeoutMs: DEFAULT_TIMEOUT_MS,
      reportPath,
      exitCodes: {
        0: { read: true },
        1: { read: true },
        // Can come with a report that lists every package as safe.
        127: {
          read: false,
          retry: false,
          note: "The scanner could not read a lockfile or its database, or could not check a git package.",
        },
        128: {
          read: false,
          retry: false,
          note: "The scanner found no lockfile it can read, so no dependency was checked.",
        },
      },
    };
  },

  toSarif: (output, context) => {
    const { vulnerable } = readReport(output, context);
    return { runs: [{ results: vulnerable.flatMap((found) => toSarifResults(found, context.sourceDir)) }] };
  },
  describe: ({ properties }) => describePackage(properties),
  coverage: (output, target, context) => findGaps(target, readReport(output, context)),
};
