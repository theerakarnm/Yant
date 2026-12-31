import { closeSync, constants, existsSync, fstatSync, openSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { ArchiveReader } from "./archive-reader.ts";
import { InputError, RejectedInputError } from "./input-error.ts";
import type { IntakeLimits } from "./limits.ts";
import type { SourceCopy } from "./source-copy.ts";
import { checkUnreadData, readContent } from "./zip-content.ts";
import { type Checkpoint, checkLocalHeaders, isFileToUnpack, listEntries } from "./zip-directory.ts";
import { readArchiveEnd } from "./zip-end.ts";

/** The first bytes of an archive with entries, and of one without. */
const START_SIGNATURES = [Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from([0x50, 0x4b, 0x05, 0x06])];
const CHECKPOINTS_PER_PAUSE = 256;

export interface ZipPorts {
  now(): number;
  /** Whether names that differ only in case are two files in this folder. */
  isCaseSensitive(folder: string): boolean;
}

/** Unpacks an archive into the copy. The archive is only read, and every check on it is done before the first write. */
export async function unpackZip(
  path: string,
  probeFolder: string,
  limits: IntakeLimits,
  copy: SourceCopy,
  { now, isCaseSensitive }: ZipPorts,
): Promise<void> {
  const file = openRegularFile(path);
  try {
    const archive = new ArchiveReader(file);
    checkStart(archive, limits);
    const checkpoint = startDeadline(limits.maxExtractSeconds, now);
    const end = readArchiveEnd(archive, limits);
    const listed = await listEntries(archive, end, limits, isCaseSensitive(probeFolder), copy, checkpoint);
    await checkLocalHeaders(archive, end, listed, checkpoint);
    const buffer = Buffer.allocUnsafeSlow(limits.maxFileBytes);
    for (const entry of listed) {
      await checkpoint();
      if (isFileToUnpack(entry)) {
        const content = await readContent(archive, entry, buffer, checkpoint);
        if (content !== undefined) {
          copy.add(entry.path, content);
          continue;
        }
        copy.skip("binary", entry.path);
      }
      await checkUnreadData(archive, entry, checkpoint);
    }
  } finally {
    closeSync(file);
  }
}

/** The flags cover a file that is swapped for a link or a pipe after the caller looked at it. */
function openRegularFile(path: string): number {
  let file: number;
  try {
    file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    throw new InputError("the input file cannot be read");
  }
  if (fstatSync(file).isFile()) return file;
  closeSync(file);
  throw new InputError("the input is not a regular file");
}

function checkStart(archive: ArchiveReader, limits: IntakeLimits): void {
  if (archive.size === 0) throw new RejectedInputError("zip_empty");
  if (archive.size > limits.maxArchiveBytes) {
    throw new RejectedInputError("zip_too_large", { name: "maxArchiveBytes", max: limits.maxArchiveBytes });
  }
  const start = archive.bytes(0, Math.min(4, archive.size));
  if (!START_SIGNATURES.some((signature) => signature.equals(start))) throw new RejectedInputError("input_not_zip");
}

function startDeadline(maxSeconds: number, now: () => number): Checkpoint {
  const deadline = now() + maxSeconds * 1000;
  let calls = 0;
  return async () => {
    if (now() > deadline) throw new RejectedInputError("input_timeout", { name: "maxExtractSeconds", max: maxSeconds });
    calls++;
    if (calls % CHECKPOINTS_PER_PAUSE === 0) await setImmediate();
  };
}

/** Asks the disk, because every system has disks of both kinds. */
export function isCaseSensitive(folder: string): boolean {
  const probe = join(folder, "case-probe");
  writeFileSync(probe, "", { flag: "wx" });
  try {
    return !existsSync(join(folder, "CASE-PROBE"));
  } finally {
    rmSync(probe);
  }
}
