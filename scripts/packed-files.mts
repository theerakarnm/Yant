// The rules for what a published package may contain. The build and the check of the tarballs share them.
import { publishedPackages } from "./published-packages.mts";

/** Points the imports of emitted code at the published names. */
export function usePublishedNames(text: string): string {
  return publishedPackages.reduce((code, { source, name }) => code.replaceAll(`"${source}"`, `"${name}"`), text);
}

// Workspace names, workspace ranges and test files mean nothing outside this repository.
const FORBIDDEN = ["@yant/", "workspace:", "fixtures", ".test."];

/** `files` maps each file name to its text. The names are checked too. */
export function forbiddenText(files: ReadonlyMap<string, string>): string[] {
  return [...files].flatMap(([file, text]) =>
    FORBIDDEN.filter((part) => file.includes(part) || text.includes(part)).map((part) => `${file} contains "${part}"`),
  );
}

/** Every file a tarball must have, from the names in `src` and `schemas`. waitlist.ts belongs to the site. */
export function expectedFiles(sources: readonly string[], schemas: readonly string[]): string[] {
  const modules = sources
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts") && name !== "waitlist.ts")
    .map((name) => name.slice(0, -".ts".length));
  return [
    "LICENSE",
    "README.md",
    "package.json",
    ...modules.flatMap((name) => [`${name}.d.ts`, `${name}.js`]),
    ...schemas.map((name) => `schemas/${name}`),
  ].sort();
}

export function fileListProblems(actual: readonly string[], expected: readonly string[]): string[] {
  return [
    ...[...new Set(actual)].filter((name) => !expected.includes(name)).map((name) => `${name} is not allowed`),
    ...expected.filter((name) => !actual.includes(name)).map((name) => `${name} is missing`),
    ...actual.filter((name, index) => actual.indexOf(name) !== index).map((name) => `${name} is packed twice`),
  ];
}
