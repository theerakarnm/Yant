import type { StackProfile } from "@yant/contracts";
import { baseName, type NpmManifests } from "./dependency-files.ts";

/** JavaScript, TypeScript, Next.js and Docker are the only things detected so far. */
export function detectStack(files: readonly string[], manifests: NpmManifests): StackProfile {
  const dependencies = new Set([...manifests.values()].flatMap((manifest) => manifest?.names ?? []));
  const languages = manifests.size > 0 ? ["javascript"] : [];
  if (dependencies.has("typescript")) languages.push("typescript");
  return {
    languages,
    frameworks: dependencies.has("next") ? ["nextjs"] : [],
    databases: [],
    authProviders: [],
    deployTargets: [],
    hasDocker: files.some((path) => /^Dockerfile(\..+)?$/.test(baseName(path))),
  };
}
