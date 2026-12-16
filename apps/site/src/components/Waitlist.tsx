import type { WaitlistErrorCode } from "@yant/contracts/waitlist";
import { useState } from "preact/hooks";
import type { copy } from "../content/copy";

type WaitlistCopy = (typeof copy)["act6"]["waitlist"];

function messageFor(w: WaitlistCopy, code: WaitlistErrorCode | "network"): string {
  if (code === "INVALID_EMAIL") return w.invalidEmail;
  if (code === "RATE_LIMITED") return w.rateLimited;
  return w.error;
}

export default function Waitlist({ waitlist: w }: { waitlist: WaitlistCopy }) {
  const [email, setEmail] = useState("");
  const [source, setSource] = useState("");
  const [website, setWebsite] = useState("");
  const [status, setStatus] = useState<"idle" | "submitting" | "success" | "error">("idle");
  const [message, setMessage] = useState("");

  const trimmed = email.trim();
  const emailLooksValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);

  const onSubmit = async (e: Event) => {
    e.preventDefault();
    if (status === "submitting") return;
    setStatus("submitting");
    setMessage("");
    try {
      const res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: trimmed, source, website }),
        cache: "no-store",
      });
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      const parsed =
        body && typeof body === "object" && "ok" in body ? (body as { ok?: unknown; code?: unknown }) : null;
      if (res.ok && parsed?.ok === true) {
        setStatus("success");
        setMessage(w.success);
        return;
      }
      const code =
        parsed?.ok === false && typeof parsed.code === "string"
          ? (parsed.code as WaitlistErrorCode)
          : res.status === 429
            ? "RATE_LIMITED"
            : "SERVER_ERROR";
      setStatus("error");
      setMessage(messageFor(w, code));
    } catch {
      setStatus("error");
      setMessage(messageFor(w, "network"));
    }
  };

  if (status === "success") {
    return (
      <div class="a6-wait" id="yWait" data-state="success">
        <p class="a6-wait-success" role="status">
          {message}
        </p>
      </div>
    );
  }

  return (
    <div class="a6-wait y-spring y-rise" id="yWait" data-state={status}>
      <form class="a6-form" method="post" action="/api/waitlist" onSubmit={onSubmit}>
        <div class="a6-field">
          <label class="a6-label" for="yWlEmail">
            {w.emailLabel}
          </label>
          <input
            id="yWlEmail"
            class="a6-input"
            name="email"
            type="email"
            inputMode="email"
            autocomplete="email"
            required
            maxLength={254}
            placeholder={w.emailPlaceholder}
            value={email}
            onInput={(e) => setEmail((e.currentTarget as HTMLInputElement).value)}
            aria-describedby={status === "error" ? "yWlStatus" : undefined}
          />
        </div>
        {emailLooksValid && (
          <div class="a6-field" id="yWlSourceField">
            <label class="a6-label" for="yWlSource">
              {w.sourceLabel}
            </label>
            <input
              id="yWlSource"
              class="a6-input"
              name="source"
              type="text"
              autocomplete="off"
              maxLength={200}
              placeholder={w.sourcePlaceholder}
              value={source}
              onInput={(e) => setSource((e.currentTarget as HTMLInputElement).value)}
            />
          </div>
        )}
        <input
          class="y-sr"
          name="website"
          type="text"
          tabIndex={-1}
          autocomplete="off"
          aria-hidden="true"
          value={website}
          onInput={(e) => setWebsite((e.currentTarget as HTMLInputElement).value)}
        />
        <div class="a6-cta-wrap">
          <span class="y-glow-r" aria-hidden="true" />
          <button
            class="y-cta a6-submit"
            type="submit"
            disabled={status === "submitting"}
            aria-disabled={status === "submitting"}
          >
            {status === "submitting" ? w.submitting : w.submit}
          </button>
        </div>
        {status === "error" && message && (
          <p class="a6-form-error" id="yWlStatus" role="alert">
            {message}
          </p>
        )}
      </form>
    </div>
  );
}
