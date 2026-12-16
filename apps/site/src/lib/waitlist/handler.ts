import {
  type WaitlistErrorCode,
  waitlistEmailSchema,
  waitlistRequestSchema,
  waitlistSourceSchema,
} from "@yant/contracts/waitlist";

export interface WaitlistStatement {
  bind(...values: unknown[]): WaitlistStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ success: boolean }>;
}

export interface WaitlistDb {
  prepare(query: string): WaitlistStatement;
}

export interface WaitlistEnv {
  WAITLIST_DB?: WaitlistDb;
}

const MAX_BODY_BYTES = 4096;
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;

function json(status: number, body: object): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function error(status: number, code: WaitlistErrorCode): Response {
  return json(status, { ok: false, code });
}

async function hashIp(ip: string): Promise<string> {
  const data = new TextEncoder().encode(`waitlist:${ip}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function rateLimit(db: WaitlistDb, ipHash: string, now: number): Promise<boolean> {
  const windowStart = now - RATE_LIMIT_WINDOW_MS;
  const row = await db
    .prepare("SELECT count, window_start FROM waitlist_rate_limits WHERE key = ?")
    .bind(ipHash)
    .first<{ count: number; window_start: number }>();
  if (row && row.window_start > windowStart && row.count >= RATE_LIMIT_MAX) return false;
  await db
    .prepare(
      `INSERT INTO waitlist_rate_limits (key, count, window_start) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN waitlist_rate_limits.window_start <= ? THEN 1 ELSE waitlist_rate_limits.count + 1 END,
         window_start = CASE WHEN waitlist_rate_limits.window_start <= ? THEN ? ELSE waitlist_rate_limits.window_start END`,
    )
    .bind(ipHash, now, windowStart, windowStart, now)
    .run();
  return true;
}

export async function handleWaitlistRequest(request: Request, env: WaitlistEnv, now = Date.now()): Promise<Response> {
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, code: "METHOD_NOT_ALLOWED" }), {
      status: 405,
      headers: { "content-type": "application/json; charset=utf-8", allow: "POST", "cache-control": "no-store" },
    });
  }
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return error(415, "INVALID_REQUEST");
  }
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return error(413, "INVALID_REQUEST");
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) return error(413, "INVALID_REQUEST");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return error(400, "INVALID_REQUEST");
  }
  const raw = waitlistRequestSchema.safeParse(parsed);
  if (!raw.success) return error(400, "INVALID_REQUEST");

  // Honeypot: bots get a success-shaped response and nothing is stored.
  if (raw.data.website?.trim()) return json(200, { ok: true });

  const emailResult = waitlistEmailSchema.safeParse(raw.data.email);
  if (!emailResult.success) return error(400, "INVALID_EMAIL");
  const sourceResult = waitlistSourceSchema.safeParse(raw.data.source ?? "");
  if (!sourceResult.success) return error(400, "INVALID_SOURCE");

  const db = env.WAITLIST_DB;
  if (!db) return error(500, "SERVER_ERROR");

  try {
    const ip = request.headers.get("cf-connecting-ip") ?? "local";
    const ipHash = await hashIp(ip);
    if (!(await rateLimit(db, ipHash, now))) return error(429, "RATE_LIMITED");
    await db
      .prepare(
        `INSERT INTO wishlist (email, source, created_at) VALUES (?, ?, ?)
         ON CONFLICT(email) DO UPDATE SET source = COALESCE(excluded.source, wishlist.source)`,
      )
      .bind(emailResult.data, sourceResult.data, new Date(now).toISOString())
      .run();
    return json(200, { ok: true });
  } catch {
    return error(500, "SERVER_ERROR");
  }
}
