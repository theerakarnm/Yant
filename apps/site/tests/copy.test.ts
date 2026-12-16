import { describe, expect, test } from "bun:test";
import { allCopyStrings, COPY_ALLOWLIST, copy, copyStrings, NEW_COPY_KEYS } from "../src/content/copy";
import { seoStrings } from "../src/content/seo";
import { ensureBuilt, readBuiltIndex, readRef } from "./helpers";
import { extract, withoutAllowlist } from "./html";

const ref = extract(readRef());

describe("copy parity with the design reference", () => {
  test("direction 1: every copy string exists in the reference", () => {
    const refSet = new Set([...ref.texts, ...ref.alts, ...ref.hrefs]);
    for (const { key, value } of copyStrings(copy)) {
      if (NEW_COPY_KEYS.has(key)) continue;
      expect(refSet.has(value), `${key}: ${JSON.stringify(value)} not found in reference`).toBe(true);
    }
  });

  test("direction 3: reference inventory equals the copy inventory", () => {
    const refSet = withoutAllowlist([...ref.texts, ...ref.alts, ...ref.hrefs], COPY_ALLOWLIST);
    const copySet = new Set(
      copyStrings(copy)
        .filter((s) => !NEW_COPY_KEYS.has(s.key))
        .map((s) => s.value),
    );
    const missingInCopy = [...refSet].filter((s) => !copySet.has(s));
    const notInReference = [...copySet].filter((s) => !refSet.has(s));
    expect(missingInCopy).toEqual([]);
    expect(notInReference).toEqual([]);
  });

  test("direction 2: built page text and alts come only from copy.ts or seo.ts", async () => {
    await ensureBuilt();
    const built = extract(readBuiltIndex());
    const allowed = new Set([...allCopyStrings, ...seoStrings]);
    const builtValues = withoutAllowlist([...built.texts, ...built.alts], COPY_ALLOWLIST);
    const outOfCopy = [...builtValues].filter((s) => !allowed.has(s));
    expect(outOfCopy).toEqual([]);
  });

  test("no placeholder was silently removed", () => {
    expect(copy.act3.stat4.value).toBe("[63%]");
    expect(copy.act3.stat4.caption).toBe("[ของผู้ใช้ Vibe Coding ไม่ใช่นักพัฒนา จึงมองไม่เห็นภัยเงียบเหล่านี้]");
    expect(copy.shared.sourceLine).toContain("[SOURCE FOR 63%]");
    expect(copy.footer.contact.href).toBe("mailto:[YOUR-EMAIL]");
  });
});
