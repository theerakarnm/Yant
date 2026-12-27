// Installs the npm vulnerability database that osv-scanner reads offline. The image build and "bun run osv:db" use it.
// The image build copies this file alone, so it imports nothing but Node modules.
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

const TIMEOUT_MS = 10 * 60_000;
const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

export interface FetchOptions {
  url: string;
  dataRoot: string;
  /** A smaller file cannot be the whole database, even when the server says that it is. */
  minBytes: number;
}

/** Replaces the installed database only after every check has passed. Throws otherwise. */
export async function fetchOsvDb({ url, dataRoot, minBytes }: FetchOptions) {
  const dir = join(dataRoot, "osv-npm");
  // In the target folder, because a rename does not work across file systems.
  const download = join(dir, `.download-${randomUUID()}`);
  const newZip = `${download}.zip`;
  const newMetadata = `${download}.json`;
  await mkdir(dir, { recursive: true });
  // A signal would end the process without "finally" and leave the partial file behind, so it stops the download instead.
  const interrupted = new AbortController();
  const stop = (name: NodeJS.Signals) => interrupted.abort(new Error(`stopped by ${name}`));
  for (const name of STOP_SIGNALS) process.once(name, stop);
  try {
    const signal = AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), interrupted.signal]);
    // The checksum and the length describe the stored file, so it must arrive without another encoding.
    const response = await fetch(url, { headers: { "accept-encoding": "identity" }, signal });
    if (response.status !== 200 || response.body === null) throw new Error(`the server answered ${response.status}`);
    const publishedAt = parseHttpDate(response.headers.get("last-modified"));
    const expectedMd5 = /(?:^|[\s,])md5=([^\s,]+)/.exec(response.headers.get("x-goog-hash") ?? "")?.[1];
    if (expectedMd5 === undefined) throw new Error("the server sent no MD5 checksum");

    const md5 = createHash("md5");
    const hash = createHash("sha256");
    let bytes = 0;
    // Opened here and closed before the cleanup. A write stream could still create the file after it.
    const file = await open(newZip, "wx");
    try {
      for await (const chunk of response.body) {
        md5.update(chunk);
        hash.update(chunk);
        bytes += chunk.length;
        await file.writeFile(chunk);
      }
    } finally {
      await file.close();
    }

    if (String(bytes) !== response.headers.get("content-length")) throw new Error("the download is not complete");
    if (md5.digest("base64") !== expectedMd5) throw new Error("the MD5 checksum does not match");
    if (bytes < minBytes) throw new Error(`the file has ${bytes} bytes, which is too small`);
    await checkZipEnd(newZip, bytes);
    const metadata = { publishedAt, sha256: hash.digest("hex"), bytes };
    await writeFile(newMetadata, JSON.stringify(metadata), { flag: "wx" });

    // The image runs as another user, and the umask of whoever runs this must not lock that user out.
    await Promise.all([chmod(newZip, 0o644), chmod(newMetadata, 0o644)]);
    const zipDir = join(dir, "osv-scalibr", "npm");
    await mkdir(zipDir, { recursive: true });
    await Promise.all([dir, join(dir, "osv-scalibr"), zipDir].map((path) => chmod(path, 0o755)));

    // A crash between these two leaves the new database with the old metadata, or with none after a first download. The
    // engine then reports a date that is too old or no database, and the next run repairs it. Two runs at once could pair
    // one database with the date of the other. There is no lock, because a person or an image build starts one run.
    await rename(newZip, join(zipDir, "all.zip"));
    await rename(newMetadata, join(dir, "data.json"));
    return metadata;
  } finally {
    for (const name of STOP_SIGNALS) process.off(name, stop);
    await Promise.all([rm(newZip, { force: true }), rm(newMetadata, { force: true })]);
  }
}

/** HTTP allows one format. Date.parse accepts many more, and would read some of them in the local time zone. */
function parseHttpDate(value: string | null): string {
  const date = new Date(value ?? Number.NaN);
  if (Number.isNaN(date.getTime()) || date.toUTCString() !== value) {
    throw new Error("the server sent no valid Last-Modified date");
  }
  return date.toISOString();
}

const END_BYTES = 22;
const LOCATOR_BYTES = 20;
const RECORD_BYTES = 56;

/** Checks that the file ends like a zip whose directory lies exactly where the end says. */
async function checkZipEnd(path: string, bytes: number): Promise<void> {
  const tail = Buffer.alloc(RECORD_BYTES + LOCATOR_BYTES + END_BYTES);
  const file = await open(path);
  try {
    await file.read(tail, 0, tail.length, bytes - tail.length);
  } finally {
    await file.close();
  }

  const locator = tail.subarray(RECORD_BYTES);
  const end = locator.subarray(LOCATOR_BYTES);
  const entries = end.readUInt16LE(10);
  const size = end.readUInt32LE(12);
  const offset = end.readUInt32LE(16);
  // Disk numbers and the comment length are zero in a zip that is one file without a comment.
  let valid =
    end.readUInt32LE(0) === 0x06054b50 &&
    end.readUInt32LE(4) === 0 &&
    end.readUInt16LE(8) === entries &&
    end.readUInt16LE(20) === 0;

  if (locator.readUInt32LE(0) === 0x07064b50) {
    // ZIP64: the record in front holds the real numbers. The old field has the same number, or its highest value.
    const recordAt = bytes - tail.length;
    const realEntries = tail.readBigUInt64LE(32);
    const realSize = tail.readBigUInt64LE(40);
    const realOffset = tail.readBigUInt64LE(48);
    valid &&=
      locator.readBigUInt64LE(8) === BigInt(recordAt) &&
      tail.readUInt32LE(0) === 0x06064b50 &&
      tail.readBigUInt64LE(4) === BigInt(RECORD_BYTES - 12) &&
      tail.readBigUInt64LE(24) === realEntries &&
      realOffset + realSize === BigInt(recordAt) &&
      (entries === 0xffff || BigInt(entries) === realEntries) &&
      (size === 0xffffffff || BigInt(size) === realSize) &&
      (offset === 0xffffffff || BigInt(offset) === realOffset);
  } else {
    valid &&= offset + size === bytes - END_BYTES;
  }
  if (!valid) throw new Error("the file is not a complete zip");
}

if (import.meta.main) {
  try {
    // The same rule as resolveDataRoot in packages/sandbox/src/data-root.ts, so a scan finds what this installs.
    const dataRoot = process.env.YANT_DATA_DIR || join(homedir(), ".yant", "data");
    if (!isAbsolute(dataRoot)) throw new Error("YANT_DATA_DIR must be an absolute path");
    const { publishedAt, bytes } = await fetchOsvDb({
      url: "https://osv-vulnerabilities.storage.googleapis.com/npm/all.zip",
      dataRoot,
      minBytes: 100_000_000,
    });
    console.log(`Installed the npm vulnerability database of ${publishedAt} (${bytes} bytes) in ${dataRoot}`);
  } catch (error) {
    console.error(`fetch-osv-db: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
