import type { RuleMeta } from "@yant/core";

type Text = Pick<RuleMeta, "titleTh" | "impactTh">;

// Rule ids from the default config of the pinned gitleaks version. Private keys and cloud provider keys.
const CRITICAL_RULES = new Set([
  "age-secret-key",
  "alibaba-access-key-id",
  "alibaba-secret-key",
  "aws-access-token",
  "aws-amazon-bedrock-api-key-long-lived",
  "aws-amazon-bedrock-api-key-short-lived",
  "azure-ad-client-secret",
  "cloudflare-api-key",
  "cloudflare-global-api-key",
  "cloudflare-origin-ca-key",
  "digitalocean-access-token",
  "digitalocean-pat",
  "digitalocean-refresh-token",
  "flyio-access-token",
  "heroku-api-key",
  "heroku-api-key-v2",
  "openshift-user-token",
  "pkcs12-file",
  "private-key",
  "scalingo-api-token",
  "yandex-access-token",
  "yandex-api-key",
  "yandex-aws-access-token",
]);

// Rules that match a format but cannot tell a public key from a secret one. Firebase web keys and Supabase anon keys
// are public by design, while a Supabase service_role key matches the same "jwt" rule and opens the whole database.
const UNCERTAIN_RULES = new Set(["gcp-api-key", "generic-api-key", "jwt", "jwt-base64"]);

const FALLBACK: Text = {
  titleTh: "พบรหัสลับฝังอยู่ในโค้ด",
  impactTh: "ใครที่เห็นโค้ดนี้อาจนำรหัสไปใช้แทนคุณได้ ควรยกเลิกรหัสเดิม ออกรหัสใหม่ และย้ายไปเก็บนอกโค้ด",
};
const JWT_TEXT: Text = {
  titleTh: "พบโทเคนยืนยันตัวตน (JWT) ในโค้ด",
  impactTh:
    "ถ้าเป็นคีย์ anon ของ Supabase เปิดเผยได้เมื่อเปิด Row Level Security แล้ว แต่ถ้าเป็นคีย์ service_role ผู้อื่นจะอ่านและแก้ข้อมูลได้ทั้งหมด ต้องเปลี่ยนคีย์ทันที",
};

export const TEXTS: Record<string, Text> = {
  "aws-access-token": {
    titleTh: "พบคีย์ AWS ในโค้ด",
    impactTh: "ผู้อื่นอาจใช้คีย์นี้เข้าถึงข้อมูลหรือเปิดเครื่องบน AWS โดยคุณเป็นผู้จ่ายเงิน ควรยกเลิกคีย์ทันที",
  },
  "gcp-api-key": {
    titleTh: "พบ Google API key ในโค้ด",
    impactTh:
      "ถ้าเป็นคีย์ Firebase สำหรับหน้าเว็บ เปิดเผยได้เมื่อจำกัดสิทธิ์ไว้แล้ว แต่ถ้าเป็นคีย์ของบริการอื่น ผู้อื่นอาจใช้จนเกิดค่าใช้จ่าย ควรจำกัดสิทธิ์หรือเปลี่ยนคีย์",
  },
  "generic-api-key": {
    titleTh: "พบข้อความที่น่าจะเป็นรหัสลับในโค้ด",
    impactTh: "ถ้าเป็นรหัสที่ใช้งานจริง ผู้อื่นอาจเข้าถึงบริการของคุณได้ ควรตรวจสอบและย้ายไปเก็บนอกโค้ด",
  },
  "github-pat": {
    titleTh: "พบโทเคน GitHub ในโค้ด",
    impactTh: "ผู้อื่นอาจอ่านหรือแก้ไขโค้ดใน GitHub ของคุณได้ ควรยกเลิกโทเคนทันที",
  },
  jwt: JWT_TEXT,
  "jwt-base64": JWT_TEXT,
  "private-key": {
    titleTh: "พบกุญแจส่วนตัว (private key) ในโค้ด",
    impactTh: "ผู้อื่นอาจปลอมเป็นระบบของคุณหรือเข้าเซิร์ฟเวอร์ได้ ควรเปลี่ยนกุญแจทันที",
  },
  "stripe-access-token": {
    titleTh: "พบคีย์ Stripe ในโค้ด",
    impactTh: "ผู้อื่นอาจดูข้อมูลลูกค้า คืนเงิน หรือสร้างรายการชำระเงินแทนคุณได้ ควรยกเลิกคีย์ทันที",
  },
};

export function describeRule(ruleId: string): RuleMeta {
  const text = TEXTS[ruleId] ?? FALLBACK;
  return {
    category: "security",
    severity: CRITICAL_RULES.has(ruleId) ? "critical" : "high",
    confidence: UNCERTAIN_RULES.has(ruleId) ? "medium" : "high",
    cwe: "CWE-798",
    ...text,
    // The texts are fixed per rule and hold nothing from the scanned code, so they are generic already.
    genericTitleTh: text.titleTh,
    genericImpactTh: text.impactTh,
  };
}
