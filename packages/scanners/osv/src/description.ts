import type { RuleMeta } from "@yant/core";
import { z } from "zod";
import { packageNameSchema, packageVersionSchema } from "./report.ts";

/**
 * What a SARIF result carries to `describe`. Core shows the text and package of the most serious result of a package
 * only, so everything except `severity` and `confidence` is the same on all of them.
 */
const propertiesSchema = z.object({
  severity: z.enum(["critical", "high", "medium", "low", "info"]),
  confidence: z.enum(["high", "medium"]),
  isMalware: z.boolean(),
  advisoryCount: z.int().min(1),
  package: z.object({
    ecosystem: z.literal("npm"),
    name: packageNameSchema,
    version: packageVersionSchema,
    fixedVersion: packageVersionSchema.optional(),
    cves: z.array(z.string()),
    developmentOnly: z.boolean(),
  }),
});
export type ResultProperties = z.infer<typeof propertiesSchema>;

export function describePackage(properties: Record<string, unknown>): RuleMeta {
  const { severity, confidence, package: found, ...facts } = propertiesSchema.parse(properties);
  const problem = facts.isMalware ? "ถูกระบุว่าเป็นมัลแวร์" : `มีช่องโหว่ที่รู้จัก ${facts.advisoryCount} รายการ`;
  const use = found.developmentOnly ? " (ใช้เฉพาะตอนพัฒนา)" : "";
  return {
    category: "security",
    severity,
    confidence,
    titleTh: `แพ็กเกจ ${found.name}@${found.version} ${problem}${use}`,
    impactTh: facts.isMalware
      ? "แพ็กเกจนี้อาจรันโค้ดอันตรายตอนติดตั้งหรือใช้งาน ควรถอนออกทันที"
      : `ผู้โจมตีอาจใช้ช่องโหว่ที่เปิดเผยแล้วในแพ็กเกจนี้โจมตีระบบได้ ${describeFix(found.fixedVersion)}`,
    package: found,
  };
}

const describeFix = (fixedVersion: string | undefined) =>
  fixedVersion === undefined ? "ยังไม่มีเวอร์ชันที่แก้ครบทุกรายการ" : `ควรอัปเกรดเป็น ${fixedVersion} ขึ้นไป`;
