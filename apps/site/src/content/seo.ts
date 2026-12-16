// DRAFT: new SEO/AIEO text. Not page copy; founder approval is OPEN (Q20).

export const seo = {
  description: "YANT Project ตรวจโค้ด 2 ขั้น ในระบบปิดที่ไม่มีอะไรหลุดออก สแกนรอบแรกฟรี รับ Simple Report ใน 24 ชม. และลบโค้ดทิ้งทันที",
  ogImageAlt: "YANT Project - สแกนความปลอดภัยแอปที่สร้างด้วย AI",
  serviceName: "สแกนความปลอดภัยแอปที่สร้างด้วย AI",
  serviceDescription:
    "YANT Project ตรวจโค้ด 2 ขั้น ในระบบปิดที่ไม่มีอะไรหลุดออก สแกนรอบแรกฟรี รับ Simple Report ใน 24 ชม. และลบโค้ดทิ้งทันที",
  // llms.txt lines (DRAFT, section 9.3)
  llmsSummary:
    "DRAFT: YANT Project scans the code of apps built with AI coding tools for security problems and returns a plain-language report.",
  llmsSandbox: "Isolated sandbox:",
  llmsCheckpoint1: "Checkpoint 1:",
  llmsCheckpoint2: "Checkpoint 2:",
  llmsAfterJob: "After the job:",
  llmsReportHeading: "What the report looks like",
  llmsSampleNote: "the page shows a sample, not real results; sample numbers are illustrative.",
  llmsFreeHeading: "Cost",
  llmsPageHeading: "Page",
  llmsPageNote: "single-page overview",
  llmsFullLabel: "Full text",
  llmsFullNote: "all page copy in order",
} as const;

export const seoStrings: string[] = Object.values(seo);
