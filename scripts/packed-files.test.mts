import { describe, expect, test } from "bun:test";
import { expectedFiles, fileListProblems, forbiddenText, usePublishedNames } from "./packed-files.mts";

test("emitted code imports the packages by their published names", () => {
  const code = 'import { a } from "@yant/contracts";\nexport type B = import("@yant/contracts").B;\n';
  expect(usePublishedNames(code)).toBe(
    'import { a } from "@theerakarnm/yant-contracts";\nexport type B = import("@theerakarnm/yant-contracts").B;\n',
  );
});

test("a name that is not published stays, so that the check for leftovers finds it", () => {
  const code = 'import { a } from "@yant/core";\nimport { b } from "@yant/contracts/waitlist";\n';
  expect(usePublishedNames(code)).toBe(code);
});

describe("text that may not be in a package", () => {
  test.each([
    ["a workspace name", "index.js", 'from "@yant/core"', 'index.js contains "@yant/"'],
    ["a workspace range", "package.json", '"workspace:*"', 'package.json contains "workspace:"'],
    ["a fixture", "README.md", "see fixtures/leaky", 'README.md contains "fixtures"'],
    ["a test", "index.d.ts", "// see a.test.ts", 'index.d.ts contains ".test."'],
    ["a test in a file name", "a.test.js", "", 'a.test.js contains ".test."'],
  ])("finds %s", (_name, file, text, problem) => {
    expect(forbiddenText(new Map([[file, text]]))).toEqual([problem]);
  });

  test("a clean file has no problem", () => {
    expect(forbiddenText(new Map([["index.js", 'import "@theerakarnm/yant-contracts";']]))).toEqual([]);
  });
});

describe("the file list of a tarball", () => {
  const expected = expectedFiles(["index.ts", "index.test.ts", "waitlist.ts"], ["a.v1.json"]);

  test("comes from the sources, without tests and without the contract of the site", () => {
    expect(expected).toEqual(["LICENSE", "README.md", "index.d.ts", "index.js", "package.json", "schemas/a.v1.json"]);
  });

  test("the exact list has no problem, in any order", () => {
    expect(fileListProblems([...expected].reverse(), expected)).toEqual([]);
  });

  test.each(["notes.txt", "waitlist.js", "index.js.map", "schemas/b.v1.json", "samples/a.json"])(
    "an extra file is a problem: %s",
    (extra) => {
      expect(fileListProblems([...expected, extra], expected)).toEqual([`${extra} is not allowed`]);
    },
  );

  test("a missing file is a problem", () => {
    expect(
      fileListProblems(
        expected.filter((name) => name !== "LICENSE"),
        expected,
      ),
    ).toEqual(["LICENSE is missing"]);
  });

  test("a file that is packed twice is a problem", () => {
    expect(fileListProblems([...expected, "index.js"], expected)).toEqual(["index.js is packed twice"]);
  });
});
