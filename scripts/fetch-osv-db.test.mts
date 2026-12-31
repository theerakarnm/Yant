import { afterAll, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchOsvDb } from "./fetch-osv-db.mts";

const script = fileURLToPath(new URL("./fetch-osv-db.mts", import.meta.url));
const ZIP = "osv-npm/osv-scalibr/npm/all.zip";
const METADATA = "osv-npm/data.json";

const temp = mkdtempSync(join(tmpdir(), "yant-osv-db-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));
let dataRoot: string;
beforeEach(() => {
  dataRoot = mkdtempSync(join(temp, "data-"));
});

// Only the end of a zip is checked, so 100 bytes stand for the entries and 50 for the directory.
const BODY = Buffer.concat([Buffer.alloc(100, "e"), Buffer.alloc(50, "d")]);
const classicZip = Buffer.concat([BODY, Buffer.from("504b0506000000000200020032000000640000000000", "hex")]);
/** Ends like the real file: 70,000 entries do not fit in the old field, but the size and offset do. */
const zip64 = Buffer.concat([
  BODY,
  Buffer.from("504b06062c000000000000002d002d000000000000000000", "hex"),
  Buffer.from("7011010000000000701101000000000032000000000000006400000000000000", "hex"),
  Buffer.from("504b060700000000960000000000000001000000", "hex"),
  Buffer.from("504b050600000000ffffffff32000000640000000000", "hex"),
]);

/** The other way to write the same end: every old field holds its highest value. */
const fullZip64 = damage(zip64, -14, "ffffffffffffffffffffffff");

/** Overwrites bytes from `at`, counted from the end when it is negative. */
function damage(zip: Buffer, at: number, hex: string): Buffer {
  const copy = Buffer.from(zip);
  copy.write(hex, at < 0 ? copy.length + at : at, "hex");
  return copy;
}

const md5 = (body: Buffer) => createHash("md5").update(body).digest("base64");
interface Answer {
  status: string;
  headers: Record<string, string>;
  body: Buffer;
}
const answer = (body: Buffer, headers: Record<string, string | undefined> = {}, status = "200 OK"): Answer => {
  const all = {
    "Content-Length": String(body.length),
    "Last-Modified": "Fri, 25 Dec 2026 04:33:54 GMT",
    "x-goog-hash": `crc32c=AAAAAA==\r\nx-goog-hash: md5=${md5(body)}`,
    ...headers,
  };
  const sent = Object.entries(all).filter((entry): entry is [string, string] => entry[1] !== undefined);
  return { status, headers: Object.fromEntries(sent), body };
};

/** Speaks HTTP by hand, because a real server refuses to send a Content-Length that is wrong. */
async function withServer<T>(reply: Answer | undefined, use: (port: number, requests: string[]) => Promise<T>) {
  const requests: string[] = [];
  const server = createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", (data) => {
      requests.push(data.toString());
      if (reply === undefined) return socket.destroy();
      const headers = Object.entries(reply.headers).map(([name, value]) => `${name}: ${value}\r\n`);
      socket.write(`HTTP/1.1 ${reply.status}\r\n${headers.join("")}Connection: close\r\n\r\n`);
      socket.end(reply.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await use((server.address() as AddressInfo).port, requests);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
const fetchFrom = (reply: Answer, minBytes = 1) =>
  withServer(reply, (port) => fetchOsvDb({ url: `http://127.0.0.1:${port}/all.zip`, dataRoot, minBytes }));

/** Every file with its content, so a temporary file left behind shows up too. */
function files(): Record<string, string> {
  const names = readdirSync(dataRoot, { recursive: true, encoding: "utf8" });
  const regular = names.filter((name) => statSync(join(dataRoot, name)).isFile());
  return Object.fromEntries(regular.map((name) => [name, readFileSync(join(dataRoot, name), "latin1")]));
}
const OLD = { [ZIP]: "old zip", [METADATA]: "old metadata" };
function installOld(): void {
  mkdirSync(join(dataRoot, "osv-npm/osv-scalibr/npm"), { recursive: true });
  for (const [name, content] of Object.entries(OLD)) writeFileSync(join(dataRoot, name), content);
}

test.each([
  ["classic", classicZip, "f755ccf0a16de13581dcfb336ba02cede892f059ace94e85692c2ea0595b2992", 172],
  ["ZIP64", zip64, "f58607bf37561824fcd5489923b73dbb54151d1137ebaa7aeceaad6bf8593696", 248],
  ["full ZIP64", fullZip64, "c2c4dd2f8418c4b32e61e295eabc376b5629b1b9aec73736339afb9f0458a265", 248],
])("installs a %s archive over the old one", async (_name, body, sha256, bytes) => {
  installOld();
  await fetchFrom(answer(body), bytes);
  const { [METADATA]: metadata = "", ...others } = files();
  expect(others).toEqual({ [ZIP]: body.toString("latin1") });
  expect(JSON.parse(metadata)).toEqual({ publishedAt: "2026-12-25T04:33:54.000Z", sha256, bytes });
});

test("asks for the file without an encoding", async () => {
  const requests = await withServer(answer(classicZip), async (port, seen) => {
    await fetchOsvDb({ url: `http://127.0.0.1:${port}/all.zip`, dataRoot, minBytes: 100 });
    return seen;
  });
  expect(requests).toHaveLength(1);
  expect(requests[0]?.toLowerCase()).toContain("\r\naccept-encoding: identity\r\n");
});

test("another user can read the files, whatever the umask", async () => {
  const before = process.umask(0o077);
  try {
    await fetchFrom(answer(classicZip));
  } finally {
    process.umask(before);
  }
  const mode = (path: string) => (statSync(join(dataRoot, path)).mode & 0o777).toString(8);
  expect(["osv-npm", "osv-npm/osv-scalibr", "osv-npm/osv-scalibr/npm"].map(mode)).toEqual(["755", "755", "755"]);
  expect([ZIP, METADATA].map(mode)).toEqual(["644", "644"]);
});

test("two downloads at once do not disturb each other", async () => {
  await Promise.all([fetchFrom(answer(classicZip)), fetchFrom(answer(classicZip))]);
  expect(Object.keys(files()).sort()).toEqual([METADATA, ZIP]);
  expect(files()[ZIP]).toBe(classicZip.toString("latin1"));
});

const NOT_A_ZIP = "not a complete zip";
test.each<[string, Answer, string]>([
  ["a body that ends early", { ...answer(zip64), body: zip64.subarray(0, 120) }, "closed unexpectedly"],
  ["no Content-Length", answer(zip64, { "Content-Length": undefined }), "not complete"],
  ["another MD5", answer(zip64, { "x-goog-hash": `md5=${md5(BODY)}` }), "MD5 checksum does not match"],
  ["no x-goog-hash", answer(zip64, { "x-goog-hash": undefined }), "no MD5"],
  ["x-goog-hash without MD5", answer(zip64, { "x-goog-hash": "crc32c=AAAAAA==" }), "no MD5"],
  ["status 404", answer(zip64, {}, "404 Not Found"), "answered 404"],
  ["status 206", answer(zip64, {}, "206 Partial Content"), "answered 206"],
  ["no Last-Modified", answer(zip64, { "Last-Modified": undefined }), "Last-Modified"],
  ["a Last-Modified that is no date", answer(zip64, { "Last-Modified": "yesterday" }), "Last-Modified"],
  ["a date without a time zone", answer(zip64, { "Last-Modified": "2026-12-25 04:33:54" }), "Last-Modified"],
  ["an empty body", answer(Buffer.alloc(0)), "too small"],
  ["a web page", answer(Buffer.from("<html>".repeat(30))), NOT_A_ZIP],
  ["fewer bytes than the end of a zip", answer(Buffer.alloc(97)), NOT_A_ZIP],
  ["bytes after the end", answer(Buffer.concat([classicZip, Buffer.alloc(1)])), NOT_A_ZIP],
  ["a classic directory in the wrong place", answer(damage(classicZip, -6, "65")), NOT_A_ZIP],
  ["classic entry counts that differ", answer(damage(classicZip, -12, "03")), NOT_A_ZIP],
  ["a classic zip of several disks", answer(damage(classicZip, -18, "01")), NOT_A_ZIP],
  ["no classic end", answer(damage(classicZip, -22, "00")), NOT_A_ZIP],
  ["a comment that is not there", answer(damage(classicZip, -2, "01")), NOT_A_ZIP],
  ["ZIP64 numbers without a locator", answer(damage(zip64, -42, "00000000")), NOT_A_ZIP],
  ["a ZIP64 locator that points elsewhere", answer(damage(zip64, -34, "97")), NOT_A_ZIP],
  ["no ZIP64 record", answer(damage(zip64, -98, "00")), NOT_A_ZIP],
  ["a ZIP64 record of another size", answer(damage(zip64, -94, "2d")), NOT_A_ZIP],
  ["ZIP64 entry counts that differ", answer(damage(zip64, -74, "71")), NOT_A_ZIP],
  ["a ZIP64 directory in the wrong place", answer(damage(fullZip64, -50, "65")), NOT_A_ZIP],
  ["an entry count that contradicts the ZIP64 record", answer(damage(zip64, -14, "02000200")), NOT_A_ZIP],
  ["a size that contradicts the ZIP64 record", answer(damage(zip64, -10, "33")), NOT_A_ZIP],
  ["an offset that contradicts the ZIP64 record", answer(damage(zip64, -6, "65")), NOT_A_ZIP],
])("keeps the old database after %s", async (_name, reply, message) => {
  installOld();
  await expect(fetchFrom(reply)).rejects.toThrow(message);
  expect(files()).toEqual(OLD);
});

test("keeps the old database when the file is valid but too small", async () => {
  installOld();
  await expect(fetchFrom(answer(zip64), 249)).rejects.toThrow("248 bytes, which is too small");
  expect(files()).toEqual(OLD);
});

async function runScript(env: Record<string, string | undefined>) {
  const { NO_PROXY: _upper, no_proxy: _lower, https_proxy: _proxy, ...inherited } = process.env;
  const child = Bun.spawn([process.execPath, "--config=/dev/null", "--no-env-file", script], {
    env: { ...inherited, ...env },
    cwd: temp,
    stderr: "pipe",
  });
  const [exitCode, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  return { exitCode, stderr };
}

// The proxy hangs up on every connection. What it was asked for proves that the script did not go around it.
test("the script exits with an error when the download fails, and keeps the old database", async () => {
  installOld();
  await withServer(undefined, async (port, requests) => {
    const proxy = { HTTPS_PROXY: `http://127.0.0.1:${port}` };
    const { exitCode, stderr } = await runScript({ ...proxy, YANT_DATA_DIR: dataRoot });
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests)
      expect(request).toStartWith("CONNECT osv-vulnerabilities.storage.googleapis.com:443 ");
    expect(exitCode, stderr).toBe(1);
    expect(stderr).toStartWith("fetch-osv-db: ");
  });
  expect(files()).toEqual(OLD);
});

// A signal skips "finally", so only a real process shows what an interrupted download leaves behind.
test.each(["SIGINT", "SIGTERM", "SIGHUP"] as const)("removes the partial file after %s", async (signal) => {
  installOld();
  const half = { ...answer(zip64), body: zip64.subarray(0, 120) };
  const server = createServer((socket) => {
    socket.on("error", () => {});
    // The connection stays open, so the download is still running when the signal arrives.
    socket.once("data", () => {
      const headers = Object.entries(half.headers).map(([name, value]) => `${name}: ${value}\r\n`);
      socket.write(`HTTP/1.1 ${half.status}\r\n${headers.join("")}\r\n`);
      socket.write(half.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const options = { url: `http://127.0.0.1:${port}/all.zip`, dataRoot, minBytes: 1 };
  const code = `import { fetchOsvDb } from ${JSON.stringify(script)}; await fetchOsvDb(${JSON.stringify(options)});`;
  const child = Bun.spawn([process.execPath, "--config=/dev/null", "--no-env-file", "-e", code], {
    cwd: temp,
    stderr: "ignore",
  });
  try {
    while (child.exitCode === null && !Object.keys(files()).some((name) => name.includes(".download-")))
      await Bun.sleep(10);
    child.kill(signal);
    await child.exited;
  } finally {
    child.kill("SIGKILL");
    server.close();
  }
  expect(files()).toEqual(OLD);
});

test.each([
  ["missing", undefined],
  ["empty", ""],
])("the script uses the home folder when YANT_DATA_DIR is %s", async (_name, value) => {
  const env = { HOME: dataRoot, HTTPS_PROXY: "http://127.0.0.1:1", YANT_DATA_DIR: value };
  expect((await runScript(env)).exitCode).toBe(1);
  expect(readdirSync(join(dataRoot, ".yant/data"))).toEqual(["osv-npm"]);
});

test("the script refuses a relative data folder", async () => {
  const { exitCode, stderr } = await runScript({ YANT_DATA_DIR: "data", HTTPS_PROXY: "http://127.0.0.1:1" });
  expect(exitCode).toBe(1);
  expect(stderr).toBe("fetch-osv-db: YANT_DATA_DIR must be an absolute path\n");
  expect(readdirSync(temp)).not.toContain("data");
});
