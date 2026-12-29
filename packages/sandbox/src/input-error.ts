import { type AuditFailureCode, type AuditFailureV1, auditFailureV1Schema, SCHEMA_VERSION } from "@yant/contracts";
import { ENGINE_VERSION } from "@yant/core";
import { describeSize, type IntakeLimits } from "./limits.ts";

/** The caller's input cannot be scanned. The message is safe to show. */
export class InputError extends Error {
  override name = "InputError";
}

export interface ExceededLimit {
  /** The segment limit is the longest file name a disk can hold, so no host can set it. */
  name: keyof IntakeLimits | "maxSegmentBytes";
  max: number;
}

type LimitCode =
  | "zip_too_large"
  | "zip_path_too_long"
  | "zip_too_many_entries"
  | "input_too_many_files"
  | "input_too_large"
  | "input_timeout";

/** The input was read and rejected. A host gets the code. No text here comes from the input, not even a file name. */
export class RejectedInputError extends InputError {
  override name = "RejectedInputError";
  readonly code: AuditFailureCode;
  readonly messageTh: string;
  readonly limit: ExceededLimit | undefined;

  constructor(
    ...[code, limit]: [code: LimitCode, limit: ExceededLimit] | [code: Exclude<AuditFailureCode, LimitCode>]
  ) {
    const [en, th] = MESSAGES[code];
    const [maxEn, maxTh] = limit === undefined ? ["", ""] : describeLimit(limit);
    super(en.replace("<max>", maxEn));
    this.code = code;
    this.messageTh = th.replace("<max>", maxTh);
    this.limit = limit;
  }
}

/** What a host gets instead of a result. */
export function buildAuditFailure({ code, message, messageTh, limit }: RejectedInputError, jobId: string) {
  return auditFailureV1Schema.parse({
    schemaVersion: SCHEMA_VERSION,
    kind: "audit-failure",
    jobId,
    engineVersion: ENGINE_VERSION,
    code,
    message,
    messageTh,
    ...(limit === undefined ? {} : { limit }),
    failedAt: new Date().toISOString(),
  } satisfies AuditFailureV1);
}

type Texts = readonly [en: string, th: string];

const MESSAGES: Record<AuditFailureCode, Texts> = {
  input_not_zip: ["The file is not a zip file.", "ไฟล์นี้ไม่ใช่ไฟล์ zip"],
  zip_empty: ["The zip file is empty.", "ไฟล์ zip ว่างเปล่า"],
  zip_too_large: ["The zip file is larger than <max>.", "ไฟล์ zip ใหญ่เกิน <max>"],
  zip_truncated: [
    "The zip file is incomplete, maybe because the upload stopped early. Upload it again.",
    "ไฟล์ zip ไม่สมบูรณ์ อาจอัปโหลดไม่ครบ กรุณาอัปโหลดใหม่",
  ],
  zip_corrupt: [
    "The zip file is damaged and cannot be read. Create a new one.",
    "ไฟล์ zip เสียหาย เปิดอ่านไม่ได้ กรุณาสร้างไฟล์ใหม่",
  ],
  zip_encrypted: [
    "The zip file has a password. Create a new one without a password.",
    "ไฟล์ zip มีรหัสผ่าน กรุณาสร้างไฟล์ใหม่โดยไม่ใส่รหัสผ่าน",
  ],
  zip_unsupported_method: [
    "The zip file uses a compression method that is not supported. Create a normal zip file.",
    "ไฟล์ zip ใช้วิธีบีบอัดที่ไม่รองรับ กรุณาสร้างเป็น zip แบบปกติ",
  ],
  zip_unsafe_path: [
    "The zip file has an unsafe file or folder name, so it was not scanned.",
    "ไฟล์ zip มีชื่อไฟล์หรือโฟลเดอร์ที่ไม่ปลอดภัย จึงไม่ตรวจไฟล์นี้",
  ],
  zip_path_too_long: [
    "The zip file has a name that is too long or folders that are nested too deep (limit: <max>).",
    "ไฟล์ zip มีชื่อหรือโฟลเดอร์ซ้อนกันยาวเกินกำหนด (<max>)",
  ],
  zip_too_many_entries: ["The zip file has more than <max> entries.", "ไฟล์ zip มีรายการเกิน <max> รายการ"],
  zip_inconsistent: [
    "The zip file contradicts itself, so it was not scanned. Create a new one.",
    "ข้อมูลภายในไฟล์ zip ขัดแย้งกันเอง จึงไม่ตรวจไฟล์นี้ กรุณาสร้างไฟล์ใหม่",
  ],
  zip_duplicate_name: [
    "The zip file has more than one file with the same name. Create a new one.",
    "ไฟล์ zip มีไฟล์ชื่อซ้ำกัน กรุณาสร้างไฟล์ใหม่",
  ],
  zip_case_collision: [
    "The zip file has names that differ only in upper and lower case, and this machine cannot keep them apart.",
    "ไฟล์ zip มีชื่อที่ต่างกันแค่ตัวพิมพ์เล็กใหญ่ ซึ่งเครื่องนี้เก็บแยกกันไม่ได้",
  ],
  input_too_many_files: ["The project has more than <max> files.", "โปรเจกต์มีไฟล์เกิน <max> ไฟล์"],
  input_too_large: ["The project is larger than <max>.", "โปรเจกต์มีขนาดรวมเกิน <max>"],
  input_no_files: ["There are no files to scan.", "ไม่พบไฟล์ที่ตรวจได้"],
  input_timeout: ["The files could not be unpacked within <max>.", "แตกไฟล์ไม่เสร็จภายใน <max>"],
};

function describeLimit({ name, max }: ExceededLimit): Texts {
  switch (name) {
    case "maxEntries":
    case "maxFiles":
      return [`${max}`, `${max}`];
    case "maxPathBytes":
    case "maxSegmentBytes":
      return [`${max} bytes`, `${max} ไบต์`];
    case "maxPathDepth":
      return [`${max} levels`, `${max} ระดับ`];
    case "maxExtractSeconds":
      return [`${max} seconds`, `${max} วินาที`];
    default: {
      const size = describeSize(max);
      return [size, size.replace("bytes", "ไบต์")];
    }
  }
}
