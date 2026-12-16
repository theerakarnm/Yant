import { describe, expect, test } from "bun:test";
import { type DropState, formatSize, initialDropState, transition, validateFile } from "../src/lib/upload/machine";

const MB = 1048576;
const zip = (over: Partial<{ name: string; type: string; size: number }> = {}) => ({
  name: "app.zip",
  type: "application/zip",
  size: 2048,
  ...over,
});
const choose = (file: ReturnType<typeof zip>, maxBytes = 50 * MB) =>
  transition(initialDropState, { type: "choose", file, maxBytes });

describe("upload client validation", () => {
  const cases: [string, ReturnType<typeof zip>, number, string][] = [
    ["valid zip", zip(), 50 * MB, "ok"],
    ["valid with empty MIME (Windows)", zip({ type: "" }), 50 * MB, "ok"],
    ["valid x-zip-compressed", zip({ type: "application/x-zip-compressed" }), 50 * MB, "ok"],
    ["uppercase extension", zip({ name: "APP.ZIP" }), 50 * MB, "ok"],
    ["wrong extension", zip({ name: "app.rar", type: "application/x-rar" }), 50 * MB, "wrong-type"],
    ["wrong MIME", zip({ type: "text/plain" }), 50 * MB, "wrong-type"],
    ["empty file", zip({ size: 0 }), 50 * MB, "empty"],
    ["at limit", zip({ size: 50 * MB }), 50 * MB, "ok"],
    ["over limit", zip({ size: 50 * MB + 1 }), 50 * MB, "too-large"],
  ];
  for (const [name, file, max, expected] of cases) {
    test(name, () => {
      const result = validateFile(file, max);
      expect(result.ok ? "ok" : result.code).toBe(expected);
    });
  }
});

describe("size format", () => {
  test("matches the reference formatter", () => {
    expect(formatSize(512)).toBe("1 KB");
    expect(formatSize(2048)).toBe("2 KB");
    expect(formatSize(1048576)).toBe("1.0 MB");
    expect(formatSize(5 * 1048576 + 100000)).toBe("5.1 MB");
  });
});

describe("dropzone state machine", () => {
  test("choose valid file -> selected, invalid -> error", () => {
    expect(choose(zip()).status).toBe("selected");
    const bad = choose(zip({ name: "photo.png", type: "image/png" }));
    expect(bad.status).toBe("error");
    expect(bad.error).toBe("wrong-type");
  });

  test("cta with no file does nothing", () => {
    expect(transition(initialDropState, { type: "cta" })).toEqual(initialDropState);
  });

  test("cta with selected file -> uploading; double press ignored; progress -> done", () => {
    const s1 = choose(zip());
    const s2 = transition(s1, { type: "cta" });
    expect(s2.status).toBe("uploading");
    const double = transition(s2, { type: "cta" });
    expect(double).toEqual(s2);
    const s3 = transition(s2, { type: "progress", pct: 250 });
    expect(s3.progress).toBe(100);
    const s4 = transition(s3, { type: "done" });
    expect(s4.status).toBe("success");
    expect(s4.progress).toBe(100);
  });

  test("same file re-selected stays selected at progress 0", () => {
    const s: DropState = choose(zip());
    const again = transition(s, { type: "choose", file: zip(), maxBytes: 50 * MB });
    expect(again.status).toBe("selected");
    expect(again.progress).toBe(0);
  });

  test("upload failure -> reserved error state", () => {
    let s = transition(choose(zip()), { type: "cta" });
    s = transition(s, { type: "fail", code: "network" });
    expect(s.status).toBe("error");
    expect(s.error).toBe("network");
  });

  test("choosing another file while uploading is ignored", () => {
    const up = transition(choose(zip()), { type: "cta" });
    expect(transition(up, { type: "choose", file: zip({ name: "other.zip" }), maxBytes: 50 * MB })).toEqual(up);
  });

  test("reset -> empty", () => {
    expect(transition(choose(zip()), { type: "reset" })).toEqual(initialDropState);
  });
});
