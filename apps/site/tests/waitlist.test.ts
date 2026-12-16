import { describe, expect, test } from "bun:test";
import { handleWaitlistRequest, type WaitlistDb, type WaitlistStatement } from "../src/lib/waitlist/handler";

class FakeDb implements WaitlistDb {
  wishlist: { email: string; source: string | null; created_at: string }[] = [];
  limits = new Map<string, { count: number; window_start: number }>();
  fail = false;

  prepare(sql: string): WaitlistStatement {
    const db = this;
    const stmt: WaitlistStatement & { args: unknown[] } = {
      args: [],
      bind(...values: unknown[]) {
        this.args = values;
        return this;
      },
      async first<T>() {
        if (db.fail) throw new Error("boom");
        if (sql.startsWith("SELECT count, window_start FROM waitlist_rate_limits")) {
          const row = db.limits.get(String(this.args[0]));
          return (row ? { ...row } : null) as T | null;
        }
        throw new Error(`unexpected first: ${sql}`);
      },
      async run() {
        if (db.fail) throw new Error("boom");
        if (sql.includes("INSERT INTO waitlist_rate_limits")) {
          const [key, insertStart, cutoff, , resetTo] = this.args as [string, number, number, number, number];
          const existing = db.limits.get(key);
          if (!existing || existing.window_start <= cutoff) {
            db.limits.set(key, { count: 1, window_start: existing ? resetTo : insertStart });
          } else {
            db.limits.set(key, { count: existing.count + 1, window_start: existing.window_start });
          }
          return { success: true };
        }
        if (sql.startsWith("INSERT INTO wishlist")) {
          const [email, source, createdAt] = this.args as [string, string | null, string];
          const existing = db.wishlist.find((r) => r.email === email);
          if (existing) {
            if (source !== null) existing.source = source;
          } else {
            db.wishlist.push({ email, source, created_at: createdAt });
          }
          return { success: true };
        }
        throw new Error(`unexpected run: ${sql}`);
      },
    };
    return stmt;
  }
}

function req(body: unknown, opts: { ip?: string; contentType?: string; method?: string; raw?: string } = {}) {
  const headers = new Headers();
  headers.set("content-type", opts.contentType ?? "application/json");
  if (opts.ip) headers.set("cf-connecting-ip", opts.ip);
  return new Request("http://127.0.0.1:4321/api/waitlist", {
    method: opts.method ?? "POST",
    headers,
    body: opts.raw ?? JSON.stringify(body),
  });
}

async function readJson(res: Response) {
  return (await res.json()) as { ok: boolean; code?: string };
}

describe("waitlist handler", () => {
  test("stores a normalized email and trimmed source", async () => {
    const db = new FakeDb();
    const res = await handleWaitlistRequest(
      req({ email: "  Foo@Example.COM ", source: "  เพื่อนแนะนำ  " }, { ip: "1.1.1.1" }),
      { WAITLIST_DB: db },
      1_000_000,
    );
    expect(res.status).toBe(200);
    expect(await readJson(res)).toEqual({ ok: true });
    expect(db.wishlist).toEqual([
      { email: "foo@example.com", source: "เพื่อนแนะนำ", created_at: new Date(1_000_000).toISOString() },
    ]);
  });

  test("source is optional and stored as null when empty", async () => {
    const db = new FakeDb();
    const res = await handleWaitlistRequest(req({ email: "a@b.co", source: "   " }), { WAITLIST_DB: db });
    expect(res.status).toBe(200);
    expect(db.wishlist[0].source).toBeNull();
  });

  test("duplicate email is an idempotent success and updates source when provided", async () => {
    const db = new FakeDb();
    await handleWaitlistRequest(req({ email: "a@b.co", source: "Google" }, { ip: "1" }), { WAITLIST_DB: db });
    const again = await handleWaitlistRequest(req({ email: "A@B.CO", source: "TikTok" }, { ip: "2" }), {
      WAITLIST_DB: db,
    });
    expect(again.status).toBe(200);
    expect(db.wishlist).toHaveLength(1);
    expect(db.wishlist[0].source).toBe("TikTok");
    await handleWaitlistRequest(req({ email: "a@b.co" }, { ip: "3" }), { WAITLIST_DB: db });
    expect(db.wishlist[0].source).toBe("TikTok");
  });

  test("validation: invalid email, overlong source, bad JSON, bad content type, oversize body", async () => {
    const db = new FakeDb();
    let res = await handleWaitlistRequest(req({ email: "not-an-email" }), { WAITLIST_DB: db });
    expect(res.status).toBe(400);
    expect((await readJson(res)).code).toBe("INVALID_EMAIL");

    res = await handleWaitlistRequest(req({ email: "a@b.co", source: "x".repeat(201) }), { WAITLIST_DB: db });
    expect(res.status).toBe(400);
    expect((await readJson(res)).code).toBe("INVALID_SOURCE");

    res = await handleWaitlistRequest(req({}, { raw: "{" }), { WAITLIST_DB: db });
    expect(res.status).toBe(400);
    expect((await readJson(res)).code).toBe("INVALID_REQUEST");

    res = await handleWaitlistRequest(req({ email: "a@b.co" }, { contentType: "text/plain" }), { WAITLIST_DB: db });
    expect(res.status).toBe(415);

    res = await handleWaitlistRequest(req({ email: "a@b.co", source: "x".repeat(5000) }), { WAITLIST_DB: db });
    expect(res.status).toBe(413);

    res = await handleWaitlistRequest(req({ email: "a@b.co" }, { method: "GET", raw: undefined }), { WAITLIST_DB: db });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
    expect(db.wishlist).toHaveLength(0);
  });

  test("honeypot returns success but stores nothing and does not consume rate limit", async () => {
    const db = new FakeDb();
    const res = await handleWaitlistRequest(
      req({ email: "bot@example.com", website: "http://spam.example" }, { ip: "9.9.9.9" }),
      { WAITLIST_DB: db },
    );
    expect(res.status).toBe(200);
    expect(await readJson(res)).toEqual({ ok: true });
    expect(db.wishlist).toHaveLength(0);
    expect(db.limits.size).toBe(0);
  });

  test("missing database or D1 failure returns a generic SERVER_ERROR", async () => {
    let res = await handleWaitlistRequest(req({ email: "a@b.co" }), {});
    expect(res.status).toBe(500);
    expect((await readJson(res)).code).toBe("SERVER_ERROR");
    const db = new FakeDb();
    db.fail = true;
    res = await handleWaitlistRequest(req({ email: "secret@example.com" }), { WAITLIST_DB: db });
    expect(res.status).toBe(500);
    expect(JSON.stringify(await readJson(res))).not.toContain("secret@example.com");
  });

  test("rate limit: 10 per 10 minutes per IP, resets after the window, separate per IP", async () => {
    const db = new FakeDb();
    const now = 2_000_000_000;
    for (let i = 0; i < 10; i++) {
      const res = await handleWaitlistRequest(
        req({ email: `u${i}@b.co` }, { ip: "5.5.5.5" }),
        { WAITLIST_DB: db },
        now,
      );
      expect(res.status).toBe(200);
    }
    const blocked = await handleWaitlistRequest(
      req({ email: "u11@b.co" }, { ip: "5.5.5.5" }),
      { WAITLIST_DB: db },
      now,
    );
    expect(blocked.status).toBe(429);
    expect((await readJson(blocked)).code).toBe("RATE_LIMITED");
    const otherIp = await handleWaitlistRequest(
      req({ email: "other@b.co" }, { ip: "6.6.6.6" }),
      { WAITLIST_DB: db },
      now,
    );
    expect(otherIp.status).toBe(200);
    const later = await handleWaitlistRequest(
      req({ email: "u12@b.co" }, { ip: "5.5.5.5" }),
      { WAITLIST_DB: db },
      now + 10 * 60 * 1000 + 1,
    );
    expect(later.status).toBe(200);
  });

  test("sets no-store and nosniff on responses", async () => {
    const db = new FakeDb();
    const res = await handleWaitlistRequest(req({ email: "a@b.co" }), { WAITLIST_DB: db });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-type")).toContain("application/json");
  });
});
