// Minimal HTML text/attribute extraction for the copy and CSP tests (no DOM dependency).

function decode(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&#x2F;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");
}

export interface Extracted {
  texts: string[];
  alts: string[];
  hrefs: string[];
}

export function extract(html: string): Extracted {
  const texts: string[] = [];
  const alts: string[] = [];
  const hrefs: string[] = [];
  const clean = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "");
  let last = 0;
  const tagRe = /<[^>]+>/g;
  let m: RegExpExecArray | null;
  const pushText = (raw: string) => {
    const text = decode(raw);
    if (text.trim() !== "") texts.push(text);
  };
  for (m = tagRe.exec(clean); m; m = tagRe.exec(clean)) {
    pushText(clean.slice(last, m.index));
    last = m.index + m[0].length;
    const open = m[0].match(/^<([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>$/);
    if (!open) continue;
    const attrs = open[2];
    const alt = attrs.match(/\balt="([^"]*)"/);
    if (alt) alts.push(decode(alt[1]));
    if (open[1].toLowerCase() === "a") {
      const href = attrs.match(/\bhref="([^"]*)"/);
      if (href) hrefs.push(decode(href[1]));
    }
  }
  pushText(clean.slice(last));
  return { texts, alts, hrefs };
}

export function withoutAllowlist(values: Iterable<string>, allow: RegExp[]): Set<string> {
  const out = new Set<string>();
  for (const v of values) if (!allow.some((re) => re.test(v))) out.add(v);
  return out;
}
