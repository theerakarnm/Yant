import { isUtf8 } from "node:buffer";
import { crc32 } from "node:zlib";
import type { Entry } from "yauzl";
import { EXCLUDED_FILES, EXCLUDED_FOLDERS } from "./source-copy.ts";
import { readSegments } from "./zip-names.ts";

/** Some readers write an entry under the path in this field, and others under its name. */
const UNICODE_PATH_FIELD = 0x7075;
/** A version and the CRC of the name come before the path. */
const PATH_START = 5;
const SLASH = 0x2f;

/** The names below are compared byte by byte, as Latin-1 text with one character for each byte. */
const NON_ASCII = /[\x80-\xff]/;
/** What old tools write for a character that they cannot store. */
const REPLACEMENT = /[?_#]/;

export type NameProblem = "zip_unsafe_path" | "zip_inconsistent";
type Comparison = "same" | "replaced" | "zip_inconsistent";

/** The segments of the path that every rule for the entry goes by, or why the archive is rejected. */
export function readEntryPath({ fileNameRaw: name, extraFields }: Entry): string[] | NameProblem {
  const segments = readSegments(name);
  if (segments === undefined) return "zip_unsafe_path";
  const fields = extraFields.flatMap(({ id, data }) => (id === UNICODE_PATH_FIELD ? [data] : []));
  const [path, ...others] = readPaths(name, fields);
  if (path === undefined) return segments;
  const result = comparePaths(name, path, others);
  // Some tools garble the path in the field and not the name, so a name that says everything comes first.
  if (result === "same" && isUtf8(name)) return segments;
  return result === "same" || result === "replaced" ? (readSegments(path) ?? "zip_unsafe_path") : result;
}

/** Undefined when the paths in the local header fit its name and the paths in the central directory. */
export function findLocalPathProblem(
  local: { fileName: Buffer; extraField: Buffer },
  central: { fileName: Buffer; extraField: Buffer },
): NameProblem | undefined {
  const [path, ...others] = readPaths(local.fileName, listUnicodeFields(local.extraField));
  if (path === undefined) return undefined;
  const centralPaths = readPaths(central.fileName, listUnicodeFields(central.extraField));
  const result = comparePaths(local.fileName, path, [...others, ...centralPaths]);
  return result === "same" || result === "replaced" ? undefined : result;
}

/** Stops at a field that is cut off, because padding in a local header is no reason to reject the archive. */
function listUnicodeFields(extra: Buffer): Buffer[] {
  const fields: Buffer[] = [];
  for (let at = 0; at + 4 <= extra.length; ) {
    const start = at + 4;
    const end = start + extra.readUInt16LE(at + 2);
    if (end > extra.length) break;
    if (extra.readUInt16LE(at) === UNICODE_PATH_FIELD) fields.push(extra.subarray(start, end));
    at = end;
  }
  return fields;
}

/**
 * The paths that count, whatever the version of their field is.
 * A field that is too short, for another name or without valid UTF-8 is ignored.
 */
function readPaths(name: Buffer, fields: readonly Buffer[]): Buffer[] {
  const known = fields.filter((field) => field.length >= PATH_START);
  if (known.length === 0) return [];
  const nameCrc = crc32(name);
  return known
    .filter((field) => field.readUInt32LE(1) === nameCrc)
    .map((field) => field.subarray(PATH_START))
    .filter((path) => isUtf8(path));
}

/** Readers differ in which of several paths they use, so all of them have to be the same. */
function comparePaths(name: Buffer, path: Buffer, others: readonly Buffer[]): Comparison | "zip_unsafe_path" {
  if ([path, ...others].some(isUnsafe)) return "zip_unsafe_path";
  return others.every((other) => other.equals(path)) ? compareNames(name, path) : "zip_inconsistent";
}

function isUnsafe(path: Buffer): boolean {
  const segments = readSegments(path);
  return segments === undefined || (segments.length === 0 && path.at(-1) !== SLASH);
}

/**
 * Only the spelling of what is not ASCII may differ. The names of excluded folders and the extensions of binary files
 * are ASCII, so both names always give the same answer to what is scanned.
 */
function compareNames(name: Buffer, path: Buffer): Comparison {
  const nameSegments = name.toString("latin1").split("/");
  const pathSegments = path.toString("latin1").split("/");
  if (nameSegments.length !== pathSegments.length) return "zip_inconsistent";
  const results = nameSegments.map((segment, index) => comparePart(segment, pathSegments[index] ?? ""));
  if (results.includes("zip_inconsistent")) return "zip_inconsistent";
  if (name.at(-1) !== SLASH) {
    const last = nameSegments.findLastIndex((segment) => segment !== "" && segment !== ".");
    const extension = comparePart(readExtension(nameSegments[last]), readExtension(pathSegments[last]));
    if (extension === "zip_inconsistent") return extension;
  }
  return results.includes("replaced") ? "replaced" : "same";
}

function comparePart(name: string, path: string): Comparison {
  if (name === path) return "same";
  if (!NON_ASCII.test(path)) return "zip_inconsistent";
  if (NON_ASCII.test(name)) return "same";
  const isExcluded = EXCLUDED_FOLDERS.has(name) || EXCLUDED_FILES.has(name); // Some of these have a "_".
  return REPLACEMENT.test(name) && !isExcluded ? "replaced" : "zip_inconsistent";
}

/** Empty when there is none, which fits no other extension. */
const readExtension = (segment = "") => (segment.includes(".") ? segment.slice(segment.lastIndexOf(".")) : "");
