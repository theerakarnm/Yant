import type { z } from "zod";
import type { ResultProperties } from "./description.ts";
import {
  type Advisory,
  type AliasGroup,
  packageVersionSchema,
  severityLabelSchema,
  type VulnerablePackage,
} from "./report.ts";
import { compareVersions, parseVersion, type Version } from "./semver.ts";

type Severity = ResultProperties["severity"];

const CVE = /^CVE-\d{4}-\d{4,}$/;
const CVSS_SCORE = /^(?:10|\d)(?:\.\d+)?$/;
const LABEL_SEVERITY: Record<z.infer<typeof severityLabelSchema>, Severity> = {
  CRITICAL: "critical",
  HIGH: "high",
  MODERATE: "medium",
  LOW: "low",
};

/** One SARIF result per alias group. The shared identity makes core merge them into one finding. */
export function toSarifResults(found: VulnerablePackage, sourceDir: string) {
  const { lockfile, name, version, developmentOnly, groups } = found;
  const shared: Omit<ResultProperties, "severity" | "confidence"> = {
    isMalware: groups.some(isMalware),
    advisoryCount: groups.length,
    package: {
      ecosystem: "npm",
      name,
      version,
      fixedVersion: findFixedVersion(found),
      cves: [...new Set(groups.flatMap(namesOf).filter((id) => CVE.test(id)))].sort(),
      developmentOnly,
    },
  };
  return groups.map((group) => ({
    ruleId: evidenceId(group.ids),
    // No percent-encoding, because core compares the path with the names of the copied files.
    locations: [{ physicalLocation: { artifactLocation: { uri: `${sourceDir}/${lockfile}` } } }],
    partialFingerprints: { "yantIdentity/v1": `npm:${name}@${version}` },
    properties: { ...shared, ...rate(group, found) } satisfies ResultProperties,
  }));
}

const namesOf = ({ ids, aliases }: AliasGroup) => [...ids, ...aliases];
const isMalware = (group: AliasGroup) => namesOf(group).some((id) => id.startsWith("MAL-"));

function rate(
  group: AliasGroup,
  { advisories, developmentOnly }: VulnerablePackage,
): Pick<ResultProperties, "severity" | "confidence"> {
  // Installing malware is enough to run it, so it is as serious on a developer's machine.
  if (isMalware(group)) return { severity: "critical", confidence: "high" };
  const known = severityOfScore(group.max_severity) ?? severityOfLabels(group.ids, advisories);
  const severity = known ?? "medium";
  const isCapped = developmentOnly && (severity === "critical" || severity === "high");
  return { severity: isCapped ? "medium" : severity, confidence: known === undefined ? "medium" : "high" };
}

/** Undefined without a score. The tool writes an empty text then, which `Number` would turn into 0. */
function severityOfScore(text: string): Severity | undefined {
  if (!CVSS_SCORE.test(text)) return undefined;
  const score = Number(text);
  if (score >= 9) return "critical";
  if (score >= 7) return "high";
  if (score >= 4) return "medium";
  return score > 0 ? "low" : "info";
}

function severityOfLabels(ids: readonly string[], advisories: VulnerablePackage["advisories"]): Severity | undefined {
  const labels = new Set(ids.map((id) => advisories.get(id)?.database_specific?.severity));
  const highest = severityLabelSchema.options.find((label) => labels.has(label));
  return highest && LABEL_SEVERITY[highest];
}

function evidenceId(ids: readonly string[]): string {
  const rank = (id: string) => (id.startsWith("GHSA-") ? 0 : id.startsWith("MAL-") ? 1 : 2);
  return ids.reduce((best, id) => ((rank(id) - rank(best) || (id < best ? -1 : 1)) < 0 ? id : best));
}

/** The version that fixes everything: the highest of the first fixes. Undefined when one advisory has no fix. */
function findFixedVersion({ name, version, groups, advisories }: VulnerablePackage): string | undefined {
  const installed = parseVersion(version);
  if (installed === undefined) return undefined;
  const ids = groups.flatMap((group) => group.ids);
  const fixes = ids.map((id) => findFirstFix(advisories.get(id), name, installed));
  const known = fixes.filter((fix) => fix !== undefined);
  if (known.length < fixes.length) return undefined;
  return packageVersionSchema.safeParse(known.sort(compareVersions).at(-1)?.text).data;
}

function findFirstFix(advisory: Advisory | undefined, name: string, installed: Version): Version | undefined {
  return (advisory?.affected ?? [])
    .filter((affected) => affected?.package.ecosystem === "npm" && affected.package.name === name)
    .flatMap((affected) => affected?.ranges ?? [])
    .filter(({ type }) => type !== "GIT") // Its events are commits.
    .flatMap(({ events }) => events.map(({ fixed }) => parseVersion(fixed ?? "")))
    .filter((fix) => fix !== undefined)
    .filter((fix) => compareVersions(fix, installed) > 0)
    .sort(compareVersions)[0];
}
