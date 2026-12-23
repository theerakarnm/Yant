// Every page string, copied verbatim from yant-landing/index.html (see docs/specs/site-spec.md Appendix A).
// Do not retype from memory: tests/copy.test.ts compares these values with the reference.
// Keys whose value is null are OPEN (section 17) and block release.

export const copy = {
  meta: {
    title: "YANT Project - สแกนความปลอดภัยแอปที่สร้างด้วย AI",
  },
  shared: {
    sourceLine:
      "ที่มา: Escape.tech, The State of Security of Vibe Coded Apps · 5,600 แอป, 2,000+ ช่องโหว่, 400+ secret, 175 ข้อมูลส่วนบุคคลรั่วไหล",
  },
  header: {
    logoAlt: "YANT Project",
    logoHref: "#top",
    cta: "สแกนฟรี",
    ctaHref: "#act6",
  },
  act1: {
    // Word groups: spaces separate groups, never inside a group. Word index = data-i 0..7.
    h1: [["สร้าง", "ระบบ", "ด้วย"], ["AI"], ["เสร็จ", "ใน"], ["3"], ["วัน..."]],
    subLead: "...กดติดทุกปุ่ม ",
    subAlert: "แต่พร้อมให้แฮกเกอร์เจาะตั้งแต่วันแรก",
    pos: {
      title: "POS · Counter 1",
      badge: "Ready to Launch",
      items: [
        { name: "ลาเต้เย็น", price: "65.00" },
        { name: "ครัวซองต์เนยสด", price: "55.00" },
        { name: "เค้กมัทฉะ", price: "89.00" },
      ],
      totalLabel: "รวม",
      total: "฿209.00",
      buttons: ["ชำระเงิน", "พิมพ์ใบเสร็จ", "คืนเงิน", "ปิดกะ"],
    },
    // X-ray lines. dot = blinking red dot, danger = red comment, indent = continuation line.
    xray: {
      title: "// x-ray: pos/checkout.ts",
      left: [
        { text: 'const KEY = "sk_live_…"', dot: true },
        { text: "items.map(render)" },
        { text: "db.from('customers')", dot: true },
        { text: ".select('*')", indent: true },
        { text: "// RLS: disabled", danger: true },
      ],
      right: [
        { text: "<Button onPay />" },
        { text: "POST /api/refund", dot: true },
        { text: "// no auth check", danger: true },
        { text: "<Button onClose />" },
      ],
    },
    stock: {
      title: "คลังสินค้า",
      badge: "Ready to Launch",
      rows: [
        { name: "เมล็ดกาแฟ 1 kg", qty: "24" },
        { name: "นมสด 2 L", qty: "18" },
      ],
      buttons: ["เพิ่มสินค้า", "Export"],
    },
  },
  act2: {
    back: "กดแล้วใช้งานได้ ≠ ปลอดภัย",
    kicker: "ACT 02",
    title: "ระเบิดเวลาหลังบ้าน",
    code1: {
      file: "src/lib/supabase.ts",
      lines: [
        { n: 1, text: "import { createClient } from '@supabase/supabase-js'" },
        { n: 2, text: "export const supabase = createClient(" },
        { n: 3, text: "  'https://pos-shop.supabase.co'," },
        { n: 4, text: "  'eyJhbGciOi...service_role'", danger: true },
        { n: 5, text: ")" },
      ],
    },
    code2: {
      file: "app/api/orders/route.ts",
      lines: [
        { n: 1, text: "export async function GET(req) {" },
        { n: 2, text: "  // TODO: check login later", dim: true },
        { n: 3, text: "  return Response.json(await db.order.findMany())", danger: true },
        { n: 4, text: "}" },
      ],
    },
    cards: [
      { num: "01", text: "ข้อมูลลูกค้าหลุดยกตาราง เพราะปิด Row Level Security" },
      { num: "02", text: "เว็บค้างทันทีที่ลูกค้าเข้าพร้อมกัน เพราะ N+1 Query" },
      { num: "03", text: "API Key ฝังอยู่ในโค้ดฝั่งหน้าเว็บ ใครเปิดดูก็เห็น" },
    ],
  },
  act3: {
    kicker: "ACT 03",
    title: "ตัวเลขจริง",
    stat1: {
      sr: "5,600",
      caption: "แอปที่สร้างด้วย Vibe Coding ถูกนำมาสแกนตรวจความปลอดภัย",
    },
    stat2: { value: "2,000+", caption: "ช่องโหว่ความปลอดภัยระดับร้ายแรงที่ตรวจพบ" },
    stat3: { value: "400+", caption: "Secret และ API Key ที่หลุดสู่สาธารณะ" },
    stat4: { value: "175", caption: "จุดที่ข้อมูลส่วนบุคคล (PII) รั่วไหล รวมถึงข้อมูลการแพทย์และการเงิน" },
    odometer: {
      strip: "01234567890123456789",
      comma: ",",
      digits: [15, 16, 10, 10],
    },
  },
  act4: {
    kicker: "ACT 04",
    title: "ตรวจโค้ด 2 ขั้น ในระบบปิดที่ไม่มีอะไรหลุดออก",
    sandboxLabel: "Isolated Sandbox - ตัดเน็ตขาออก 100%",
    zip: ".zip",
    cp1: { kicker: "CHECKPOINT 1", title: "Deterministic Tools", chips: ["gitleaks", "Semgrep", "Trivy"] },
    cp2: {
      kicker: "CHECKPOINT 2",
      title: "AI Deep Analysis",
      chip: "Yant Inspector",
      desc: "วิเคราะห์บริบทธุรกิจ และคัดผลมั่วออก",
    },
    pdf: "PDF",
    deleteLine: "ลบโค้ดลูกค้าทิ้งทันทีหลังจบงาน",
  },
  act5: {
    kicker: "ACT 05",
    title: "ผลตรวจภาษาคน ไม่ใช่ภาษาต่างดาว",
    legend: ["38/100", "65/100", "94/100"],
    sampleChip: "ตัวอย่างรายงาน",
    exec: "EXECUTIVE SUMMARY",
    reportTitle: "สรุปผลตรวจ ระบบ POS ร้านตัวอย่าง",
    logoAlt: "YANT",
    gauge: ["38/100", "65/100", "94/100"],
    scoreLabel: "คะแนนความปลอดภัย",
    risksTitle: "3 ความเสี่ยงที่ต้องแก้ก่อน",
    risks: [
      { level: "สูงมาก", text: "ใครก็ดึงรายชื่อและเบอร์โทรลูกค้าออกไปได้ทั้งตาราง" },
      { level: "สูงมาก", text: "กุญแจระบบหลังบ้านเปิดให้ทุกคนเห็นในหน้าเว็บ" },
      { level: "สูง", text: "หน้าขายค้างเมื่อลูกค้าเข้าพร้อมกันช่วงโปรโมชัน" },
    ],
    next: { label: "ขั้นต่อไป: ", text: "ปิด 3 จุดนี้ก่อนเปิดรับลูกค้าจริง" },
    caption: "มีทีม Software Engineer คนไทยพร้อมเข้าไปแก้ให้จนจบ ไม่ใช่แค่ส่งรายการปัญหามาให้ปวดหัว",
  },
  act6: {
    kicker: "ACT 06",
    title: "เช็กฟรีใน 1 วัน",
    cta: "สแกนโค้ดฟรีตอนนี้ (รับ Simple Report ใน 24 ชม.)",
    // DRAFT: waitlist copy for the smoke-test mode (site-spec.md section 7, Q45).
    waitlist: {
      emailLabel: "อีเมล",
      emailPlaceholder: "you@example.com",
      sourceLabel: "รู้จักเราจากไหน",
      sourcePlaceholder: "เช่น Google, Facebook, เพื่อนแนะนำ",
      submit: "ลงชื่อรอใช้งาน",
      submitting: "กำลังบันทึก...",
      success: "บันทึกอีเมลแล้ว เราจะแจ้งให้ทราบเมื่อเปิดให้ใช้งาน",
      error: "ส่งข้อมูลไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
      invalidEmail: "กรุณากรอกอีเมลให้ถูกต้อง",
      rateLimited: "ลองใหม่อีกครั้งในอีกสักครู่",
    },
    badges: ["สแกนรอบแรกฟรี", "รองรับมาตรฐาน PDPA", "ลบโค้ดทิ้งทันที"],
  },
  footer: {
    logoAlt: "YANT Project - Audit & Hardening",
    navLabel: "ลิงก์ท้ายหน้า",
    contact: { label: "ติดต่อเรา", href: "mailto:contact@theerakarnm.dev" },
    legal: {
      terms: { label: "ข้อกำหนดการใช้งาน", href: "/terms" },
      privacy: { label: "นโยบายความเป็นส่วนตัว", href: "/privacy" },
    },
  },
  notFound: {
    title: "ไม่พบหน้าที่คุณต้องการ",
  },
};

export type Copy = typeof copy;

// Strings that are new in the build (not text nodes of the reference) and must be approved.
export const NEW_COPY_KEYS = new Set([
  "act6.waitlist.emailLabel",
  "act6.waitlist.emailPlaceholder",
  "act6.waitlist.sourceLabel",
  "act6.waitlist.sourcePlaceholder",
  "act6.waitlist.submit",
  "act6.waitlist.submitting",
  "act6.waitlist.success",
  "act6.waitlist.error",
  "act6.waitlist.invalidEmail",
  "act6.waitlist.rateLimited",
  "act3.stat4.value",
  "act3.stat4.caption",
  "shared.sourceLine",
  "footer.contact.href",
  "footer.navLabel",
  "footer.legal.terms.label",
  "footer.legal.terms.href",
  "footer.legal.privacy.label",
  "footer.legal.privacy.href",
  "notFound.title",
]);

export function copyStrings(obj: unknown, prefix = ""): { key: string; value: string }[] {
  if (typeof obj === "string") return [{ key: prefix, value: obj }];
  if (Array.isArray(obj)) return obj.flatMap((v, i) => copyStrings(v, prefix ? `${prefix}[${i}]` : String(i)));
  if (obj && typeof obj === "object") {
    return Object.entries(obj).flatMap(([k, v]) => copyStrings(v, prefix ? `${prefix}.${k}` : k));
  }
  return [];
}

export const allCopyStrings: string[] = [...new Set(copyStrings(copy).map((s) => s.value))];

// Strings the copy inventory test tolerates from the reference and the build:
// line numbers ("1  "), counters and odometer digits.
export const COPY_ALLOWLIST = [
  /^0$/,
  /^\d+\s+$/,
  // Reference dropzone strings removed by the two-mode revision (smoke waitlist, live app link).
  /^ลากไฟล์ \.zip มาวางที่นี่$/,
  /^หรือคลิกเพื่อเลือกไฟล์จากเครื่อง$/,
  /^ZIP$/,
  /^เลือกไฟล์แล้ว คลิกเพื่อเปลี่ยนไฟล์$/,
  /^กำลังอัปโหลด ?$/,
  /^%$/,
  // Reference placeholders replaced with final copy before launch.
  /^\[63%\]$/,
  /^\[ของผู้ใช้ Vibe Coding/,
  /\[SOURCE FOR 63%\]$/,
  /^mailto:\[YOUR-EMAIL\]$/,
];
