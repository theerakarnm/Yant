import { type Entry, getFileNameLowLevel } from "yauzl";
import { RejectedInputError } from "./input-error.ts";
import type { IntakeLimits } from "./limits.ts";
import { EXCLUDED_FILES, EXCLUDED_FOLDERS } from "./source-copy.ts";

/** The longest file name on ext4 and APFS. */
const MAX_SEGMENT_BYTES = 255;

const TYPE_BITS = 0o170000;
const FOLDER_BITS = 0o040000;
const FILE_BITS = 0o100000;

/** A BOM is part of the name, or two different names would become one. */
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export type EntryKind = "file" | "folder" | "link";

/** The parts of the name between the slashes, or undefined when the name could lead out of the target folder. */
export function readSegments(raw: Buffer): string[] | undefined {
  const name = decodeName(raw);
  if (name === "" || name.includes("\0") || name.includes("\\") || /^(\/|[A-Za-z]:)/.test(name)) return undefined;
  const segments = name.split("/");
  if (segments.includes("..")) return undefined;
  return segments.filter((segment) => segment !== "" && segment !== ".");
}

/** Many tools leave the UTF-8 flag out, so the bytes decide. */
function decodeName(raw: Buffer): string {
  try {
    return utf8.decode(raw);
  } catch {
    return getFileNameLowLevel(0, raw, [], true); // CP437, which has a character for every byte.
  }
}

/** The type bits count whatever system the entry claims to come from. */
const readType = (entry: Entry) => (entry.externalFileAttributes >>> 16) & TYPE_BITS;

const hasFolderName = (entry: Entry) => entry.fileNameRaw.at(-1) === 0x2f;

/** Anything that is not a file or folder is a link. */
export function readKind(entry: Entry): EntryKind {
  const type = readType(entry);
  if (hasFolderName(entry) || type === FOLDER_BITS) return "folder";
  return type === 0 || type === FILE_BITS ? "file" : "link";
}

/** The outermost folder on the path that is never scanned. */
export function findExcludedFolder(segments: readonly string[], kind: EntryKind): string | undefined {
  const folders = kind === "folder" ? segments : segments.slice(0, -1);
  return folders.find((name) => EXCLUDED_FOLDERS.has(name));
}

/** Such data would go unscanned: a folder is skipped, but `unzip` writes a file when only the type bits say folder. */
export function isContradictoryFolder(entry: Entry, segments: readonly string[]): boolean {
  const isNamedFolder = hasFolderName(entry);
  const isContradictory = isNamedFolder ? entry.uncompressedSize > 0 : readType(entry) === FOLDER_BITS;
  return isContradictory && findExcludedFolder(segments, isNamedFolder ? "folder" : "file") === undefined;
}

export const isExcludedFile = (segments: readonly string[], kind: EntryKind) =>
  kind === "file" && EXCLUDED_FILES.has(segments.at(-1) ?? "");

export function checkPathLimits(segments: readonly string[], limits: IntakeLimits): void {
  if (segments.some((segment) => Buffer.byteLength(segment) > MAX_SEGMENT_BYTES)) {
    throw new RejectedInputError("zip_path_too_long", { name: "maxSegmentBytes", max: MAX_SEGMENT_BYTES });
  }
  if (Buffer.byteLength(segments.join("/")) > limits.maxPathBytes) {
    throw new RejectedInputError("zip_path_too_long", { name: "maxPathBytes", max: limits.maxPathBytes });
  }
  if (segments.length > limits.maxPathDepth) {
    throw new RejectedInputError("zip_path_too_long", { name: "maxPathDepth", max: limits.maxPathDepth });
  }
}

/** Finds names that would end up in the same place. */
export class NameRegister {
  readonly #limits: IntakeLimits;
  readonly #isCaseSensitive: boolean;
  /** By NFC path. */
  readonly #kinds = new Map<string, "file" | "folder">();
  /** The exact spelling by folded path. */
  readonly #spellings = new Map<string, string>();

  constructor(limits: IntakeLimits, isCaseSensitive: boolean) {
    this.#limits = limits;
    this.#isCaseSensitive = isCaseSensitive;
  }

  /** Adds a file or link with every folder above it. */
  add(segments: readonly string[]): void {
    let path = "";
    for (const [index, segment] of segments.entries()) {
      path = index === 0 ? segment : `${path}/${segment}`;
      // Such a path is rejected below and cannot be in the register, and a hostile one has thousands of folders.
      if (index >= this.#limits.maxPathDepth || path.length > this.#limits.maxPathBytes) break;
      this.#addPath(path, index === segments.length - 1 ? "file" : "folder");
    }
    checkPathLimits(segments, this.#limits);
    // Folders that have no entry of their own need memory and disk space too.
    if (this.#kinds.size > this.#limits.maxEntries) {
      throw new RejectedInputError("zip_too_many_entries", { name: "maxEntries", max: this.#limits.maxEntries });
    }
  }

  #addPath(path: string, kind: "file" | "folder"): void {
    const key = path.normalize("NFC");
    const known = this.#kinds.get(key);
    if (known !== undefined && (known === "file" || kind === "file"))
      throw new RejectedInputError("zip_duplicate_name");
    this.#kinds.set(key, kind);
    if (this.#isCaseSensitive) return;
    const folded = foldCase(key);
    const spelling = this.#spellings.get(folded);
    if (spelling !== undefined && spelling !== path) throw new RejectedInputError("zip_case_collision");
    this.#spellings.set(folded, path);
  }
}

/** Both directions, because lower case alone keeps pairs such as ß and ss apart that a disk can treat as equal. */
const foldCase = (path: string) => path.toLowerCase().toUpperCase().toLowerCase();
