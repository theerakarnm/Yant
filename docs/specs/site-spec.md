# YANT Project landing page: implementation spec

| | |
| --- | --- |
| Status | Draft for founder and engineering review |
| Written | 2026-12-16 |
| Executor | A Claude Code session that builds `apps/site` step by step (section 16) |
| Design reference | `yant-landing/` (approved export, read only: `HANDOFF.md`, `index.html`, `tokens.json`, `assets/`, `screenshots/`, `source/`) |
| Rule files that also apply | `AGENTS.md` (hard rules 1-10, "Ask a human before you") and `README.md` |

Legend.
`OPEN:` means a fact, decision or asset is missing.
Do not guess it.
Build the placeholder path and keep going.
`DRAFT:` means proposed text that needs founder approval before launch.
Every `OPEN:` item is collected in section 17.

---

## 0. Decisions that differ from the brief, and facts checked on 2026-12-16

I built a throwaway probe project in `/tmp` (Astro + adapter + Preact island + CSP + fonts + sitemap, built with Bun) to check the claims below instead of trusting docs alone.
Probe results are marked "probe".

| # | Decision | Why |
| --- | --- | --- |
| D1 | Astro `7.5.2`, `@astrojs/cloudflare@14.4.x` (latest 14.x is `14.4.11`), `wrangler@4`. Not adapter `15.0.0`. | Adapter 15 (released 2026-12-11) removes Wrangler and needs the new `cf` CLI. The `cf` docs state "Bun is not supported" and that commands loading `cloudflare.config.ts` fail on Bun. The brief requires Bun and Wrangler. Adapter 14.4.11 has peers `astro ^7.4.0` and `wrangler ^4.125.0`. Revisit later (OPEN: Q27). |
| D2 | Node `>=22.23.4` must be installed even though Bun is the package manager and script runner. | Astro 7.5.2 package metadata says `engines.node >=22.23.4` (the Cloudflare framework guide still says 22.12.0; trust the package). `astro` and `wrangler` bins use a Node shebang, so `bun run` still executes them on Node. Probe: `bunx astro build` and `bunx wrangler deploy --dry-run` worked with Node 24.22.2. Local default Node here is 22.19.0, which is too old. Do not pass `bun --bun`: untested. |
| D3 | `output: 'static'`. The adapter is installed but the Worker has no `main` and no server routes in the base page. | Probe: all-prerendered build gives `dist/client` (assets) and an empty `dist/server`. Cloudflare docs say a fully pre-rendered site needs no adapter, so the adapter is kept for `astro dev`/`preview` on workerd and for the day a Worker route exists (upload option A, section 7). |
| D4 | Set `session: false` in `astro.config.ts`. | Probe: without it the adapter adds a `SESSION` KV binding to the generated Wrangler config, which would be provisioned on deploy for nothing. With `session: false` the binding disappears. |
| D5 | `compatibility_date` is pinned to `2026-12-01`, not "today". | Probe: `2026-12-16` made `astro build` fail ("newest date supported by this server binary is 2026-12-15"). Rule: use a date at or before the newest date the locked `workerd` supports. |
| D6 | The mode class (`cine` / `lite`) goes on `<html>`, set by an inline script in `<head>`. The reference sets it on `#yRoot` at the end of `<body>`. | The reference applies the class after first paint, so the hero height (`.cine .y-hero`) and pins change after the page was shown. That is a layout shift. A head script runs before first paint. Selectors stay `.cine .y-x`, so every CSS rule from `index.html` ports unchanged. `#yRoot` stays as the typography wrapper (`.y`). |
| D7 | No inline `style=""` attributes. The reference has 268. They become scoped classes. Per-index values (`--i`, `--d`, `--x`, `--y`) become `data-*` attributes with attribute selectors. | A strict CSP needs `style-src` without `'unsafe-inline'`. CSSOM writes from JS (`el.style.transform = ...`) are allowed and stay. |
| D8 | Styling: Astro scoped `<style>` per component plus two global files (`tokens.css`, `base.css`). `scopedStyleStrategy: 'where'`. `build.inlineStylesheets: 'never'`. | See section 4.3. |
| D9 | CSP is emitted by Astro `security.csp` as a `<meta>` (hashes for Astro's own scripts and styles), plus `_headers` for what a meta cannot carry (`frame-ancestors`). | Probe: Astro hashed the island runtime and the font `<style>` blocks automatically. Docs and GitHub issue #18915: `is:inline` script bodies are NOT hashed automatically. The mode script is `is:inline`, so its hash is added by hand in config (section 13.4). |
| D10 | The island framework is Preact (`@astrojs/preact@6.1.7`). | The brief asks for an island. Probe: renderer + preact + hooks + signals chunks are about 10.8 KB gzip in total, plus the inline island runtime (about 4 KB raw, inline, hashed). That is the smallest first-party option with JSX and a clean state machine. A vanilla `<script>` would be about 2 KB but is not an island and has no typed props. |
| D11 | Fonts via Astro Fonts API with the Fontsource provider (npm-pinned), not Google Fonts at runtime. | Probe: build downloads and self-hosts files under `/_astro/fonts/`. Thai subset files are about 12 KB each, Latin about 18-22 KB. Output includes metric-adjusted fallbacks (`size-adjust`, `ascent-override`) which lowers CLS. `tokens.json` field `font.googleFontsCss` is dropped on purpose. |

### 0.1 Where `HANDOFF.md` and `index.html` disagree (`index.html` wins)

| Topic | HANDOFF.md | index.html (use this) |
| --- | --- | --- |
| Hero height | `100vh + 520px` | `calc(min(100vh,920px) + 520px)`; sticky child `top:64px`, height `calc(min(100vh,920px) - 64px)` |
| Act 4 chips | pop 30-46% | `.y-chip` 30-38, `.y-c2` 33-41, `.y-c3` 36-44, `.y-c4` 60-68 |
| Act 4 delete line | not listed | `.y-delm` contain 84-94%, from opacity .35 |
| Act 2 layers | "3 parallax layers" | back: `yBack`; code layer: `yZoom` (entry 0 to cover 45) on the wrapper plus `yMid` (cover 0-100, translateY 80px to -80px); cards: `yFront` (cover 0-100, translateY 200px to -200px) plus `yJmp` (entry 0-80) |
| Mode class host | `#yRoot` | `<html>` in production (D6) |
| `.still` class | not mentioned | `.still .y-glow-r, .still .y-blink {animation:none}` exists but no script sets `still`. Carry over unchanged, harmless. |

`yant-landing/CLAUDE_CODE_PROMPT.md` is stale: it asks for Next.js 15 and a root `SPEC.md`.
Ignore it.
This document replaces it.

---

## 1. Goal, scope, out of scope

**Goal.**
Ship the approved 6-act scroll film as a production page for Thai SME owners and non-developer founders.
One conversion: in smoke mode join the waitlist by email; in live mode open the scan app in a new tab.
The page must be fully readable with no motion, no JS and on phones, and must be findable and quotable by search engines and AI answer engines.

**In scope.**
- One route `/` in Thai (`<html lang="th">`) with header, Acts 1-6, footer.
- 404 page, `robots.txt`, `sitemap`, `llms.txt`, icons, share image, JSON-LD.
- Two-mode Act 6: waitlist email form on D1 (smoke) or external app CTA (live).
- Cloudflare Workers deployment with static assets, an on-demand waitlist API and D1 bindings (staging and production).
- Tests: unit, Playwright visual and behaviour, structured data, Lighthouse.

**Out of scope.**
- Pricing, testimonials, FAQ, blog sections (brief forbids them).
  So there is no `FAQPage` markup and no `Review`/`Offer` markup.
- English version of the page.
- The scan app, upload endpoint, queue, sandbox and report builder (other apps).
- Marketing email delivery, verification and unsubscribe flow.
- Analytics, cookie banner, privacy policy page (OPEN: Q23, Q24).
- Login or accounts.
- Any change to Thai copy, colours, layout, motion ranges.

**Boundaries from `AGENTS.md`.**
- `apps/site` imports no `packages/db`, `packages/queue`, `packages/sandbox`, reads no job or source-code data and holds no secrets (rule 9).
- Exception recorded in rule 9: the site Worker may own the waitlist D1 binding and store waitlist email/source submissions.
- Any call to the API goes through a contract in `packages/contracts` (rule 9).
- Marketing claims must match what Basic and Full do (rule 9).
  Several claims do not yet (section 17, Q8-Q13).
- No real secrets in code or fixtures (rule 8).
  The mockup strings `sk_live_…` and `eyJhbGciOi...service_role` are truncated fakes from the reference.
  If gitleaks flags them, allowlist those two files by path, do not change the strings.

---

## 2. Project and folder layout

The repo currently has only `README.md`, `AGENTS.md`, `CLAUDE.md`, `LICENSE`.
`README.md` places the site at `apps/site`, runnable with `bun --filter site dev`.
Root workspace files do not exist yet.
OPEN: Q31 (step 1 adds the minimum root `package.json` with `workspaces` only if another session has not).

```
apps/site/
  package.json                # name "site"; scripts in 13.2
  astro.config.ts             # adapter, integrations, fonts, csp, site, session:false
  wrangler.jsonc              # name, compatibility_date, assets, WAITLIST_DB D1 bindings, env.staging
  migrations/0001_wishlist.sql
  tsconfig.json               # extends astro/tsconfigs/strict; jsx: react-jsx, jsxImportSource: preact
  playwright.config.ts        # testMatch '**/*.pw.ts' (so `bun test` never picks them up)
  .node-version               # 24 (or any >=22.23.4)
  public/
    _headers                  # security + cache headers (13.3). Adapter prepends its /_astro/* rule (probe).
    favicon.ico               # 16/32/48, from mark (section 11)
    apple-touch-icon.png      # 180x180
    icon-192.png  icon-512.png  icon-maskable-512.png
    site.webmanifest
    brand/yant-mark.png       # stable URL for JSON-LD logo (not hashed)
    og/yant-share-1200x630.png    # OPEN: asset does not exist yet (8.4)
  src/
    assets/logos/             # PNGs used through astro:assets
      yant-logotype.png  yant-lockup-white.png
    content/
      copy.ts                 # ALL page copy, exact strings from index.html (section 12, Appendix A)
      seo.ts                  # DRAFT SEO/AIEO text: description, og alt, service name, llms facts (new text only)
    layouts/
      BaseLayout.astro        # <html lang="th">, head, Font, mode script, #yRoot wrapper, slots
    pages/
      index.astro             # composes sections (prerender = true)
      404.astro               # prerender = true
      api/waitlist.ts         # on-demand POST /api/waitlist (prerender = false)
      robots.txt.ts           # static endpoint (prerender = true), policy by DEPLOY_ENV (section 9.4)
      llms.txt.ts             # static endpoint (prerender = true), built from copy.ts + seo.ts
      llms-full.txt.ts        # static endpoint (prerender = true)
    components/
      Header.astro
      Act1Hero.astro
      Act2Timebomb.astro
      Act3Numbers.astro
      Act4Sandbox.astro
      Act5Report.astro
      Act6Scan.astro
      Waitlist.tsx            # Act 6 waitlist island (Preact, smoke mode)
      Footer.astro
      SeoHead.astro  JsonLd.astro  Logo.astro  Ck.astro  Odometer.astro  Gauge.astro
    scripts/
      mode-switch.js          # source of the inline head script (imported ?raw)
    lib/
      waitlist/handler.ts     # waitlist request validation, D1 writes, rate limit
      site-mode.ts            # smoke/live mode and PUBLIC_APP_URL validation
      robots.ts  llms.ts  jsonld.ts  # pure builders
    styles/
      tokens.json             # byte-identical copy of yant-landing/tokens.json (test enforces)
      tokens.extra.json       # the 42 non-token hex literals used by index.html (4.2)
      tokens.css              # generated from the two json files
      base.css                # reset-lite, .y wrapper, .y-wrap, .y-sec, .y-sr, focus ring, [hidden], .ck, rise/blink
  scripts/
    gen-tokens.ts             # tokens*.json -> tokens.css
    release-check.ts          # placeholder/null-copy/site-mode/secret gate (16, step 26)
    lighthouse.ts             # Lighthouse budget baseline
  tests/                      # bun test, no network, no browser
    copy.test.ts  tokens.test.ts  jsonld.test.ts  csp.test.ts  headers.test.ts  robots.test.ts  llms.test.ts
  e2e/                        # Playwright, `*.pw.ts`
    baseline/                 # reference-vs-build helpers, film-frames.json (step 23)
```

Notes.
- The design export stays at `yant-landing/` (read only).
  OPEN: Q32 (16 MB of screenshots: keep in repo or move).
- `.astro` files are not fully covered by Biome yet.
  OPEN: verify Biome's `.astro` support in step 1.
  Template type safety comes from `astro check` (`@astrojs/check@0.9.12`), wired to the root `typecheck`.
- `deps:check`: `apps/site` may import only `packages/contracts` (for the waitlist contract).
  Add no exceptions.
- `packages/contracts/src/waitlist.ts` holds the zod waitlist request/response contract.

---

## 3. Component breakdown

16 components: 8 section components, 1 island, 7 shared.
Props are typed slices of `copy.ts` (so tests can render a section with fixture copy).
"Static" means rendered at build time, zero client JS.

### 3.1 Section components

| Component | Renders | Props | Kind | Owns CSS | Owns animations (keyframes) |
| --- | --- | --- | --- | --- | --- |
| `Header` | Sticky 64px bar: logotype link `#top`, pill link `สแกนฟรี` to `#act6` | `copy.header` | static | header, pill, blur background | none |
| `Act1Hero` (`#top`, the only `<h1>`) | H1 split in word spans, sub-line, POS mockup (X-ray layer + laser), stock mockup | `copy.act1` | static | `.y-hero`, `.y-hero-st`, `.y-hero-grid`, `.y-w`, `.y-subA`, `.y-xm`, `.y-xi`, `.y-lw`, `.y-stock`, `.y-pos*`, `.y-blink` use | `yJump`, `yFade`, `yXm`, `yXi`, `yXl` |
| `Act2Timebomb` (`#act2`) | Back text, kicker, H2, two code blocks, three alert cards | `copy.act2` | static | `.y-back`, `.y-zoom`, `.y-mid`, `.y-front`, `.y-jump`, `.y-a2-grid`, code block, alert card | `yBack`, `yZoom`, `yMid`, `yFront`, `yJmp` |
| `Act3Numbers` (`#act3`) | Kicker, H2, four stat panels, source line | `copy.act3` + `copy.shared.sourceLine` | static | `.y-pin3`, `.y-st`, `.y-vp`, `.y-a3-track`, `.y-a3-p`, `.y-num`, `.y-odo*`, ring | `yTrack`, `yOdo`, `ySlam`, `yPopN`, `yRing` |
| `Act4Sandbox` (`#act4`) | Pattern, kicker, H2, sandbox frame, beam track, zip, two checkpoints, PDF, delete line | `copy.act4` | static | `.y-pin4`, `.y-pipe`, `.y-steps`, `.y-frame`, `.y-track`, `.y-fill`, `.y-beamw`, `.y-chip*`, `.y-g1/.y-g2`, `.y-pt`, `.y-pdfm`, `.y-delm` | `yDrop`, `yBeam`, `yFill`, `yChip`, `yOn`, `yPdf`, `yGone`, `yFrame`, `yPt`, `yDel` |
| `Act5Report` (`#act5`) | Kicker, H2, score legend, tilting sample report card with gauge, caption | `copy.act5` | static | `.y-pin5`, `.y-a5-grid`, `.y-tilt`, `.y-rep`, `.y-needle`, gauge arcs | `yTilt`, `yGR`, `yGA`, `yGG`, `yNd`, `yCap` |
| `Act6Scan` (`#act6`) | Pattern, kicker, H2, `<Waitlist client:visible>` (smoke) or CTA anchor (live), three trust badges | `copy.act6`, `resolveSiteMode` | static shell, island child | `.y-spring`, `.y-badge`, `.y-b2`, `.y-b3`, `.a6-wait`, `.a6-cta-wrap`; island styles via `:global()` (4.3) | `ySpring`, `yRise` (badges) |
| `Footer` | White lockup, `ติดต่อเรา` mailto, source line | `copy.footer` + `copy.shared.sourceLine` | static | footer | none |

### 3.2 Island

| Component | Hydration | Props (JSON-serializable) | Behaviour |
| --- | --- | --- | --- |
| `Waitlist.tsx` | `client:visible={{rootMargin:'200px'}}`. `client:visible` is the lightest directive that works: the island sits far below the fold, and `client:idle`/`client:load` would spend bandwidth on first load for nothing. The 200px margin starts hydration before the user reaches it. The header link `#act6` scrolls into view and triggers it. | none (reads `copy.act6.waitlist`) | Email form, progressive source field, honeypot, submit to `POST /api/waitlist`, success/error states. Section 7.2. |

SSR output must equal the first client render (idle form), so hydration causes no shift.

### 3.3 Shared components

| Component | Purpose | Props |
| --- | --- | --- |
| `BaseLayout` | `<html lang="th" class="">`, `<meta charset>`, viewport, `<Font>` x2 with preload, `SeoHead`, `JsonLd`, inline mode script, `<div class="y" id="yRoot">`, `<main id="main">` slot | `{ title, description, canonicalPath }` |
| `SeoHead` | Title, description, canonical, robots meta, OG, Twitter, icons, manifest | `{ title, description, url, image, imageAlt }` |
| `JsonLd` | One `<script type="application/ld+json">` with an `@graph` (8.6) | `{ graph }` |
| `Logo` | Wraps `astro:assets` `<Image>` for the 3 logo uses | `{ variant: 'logotype' \| 'lockupWhite', height, alt, priority? }` |
| `Ck` | The green check dot (`.ck`) | `{ size?: 14 \| 16 \| 22 \| 28 }` (class `ck--14` etc, no inline style) |
| `Odometer` | 4 digit wheels plus the `y-sr` copy `5,600` | `{ digits: [15,16,10,10], srText }` (the `--d` values) |
| `Gauge` | Report semicircle with three arcs, needle, hub | none (values 38, 65, 94 are fixed sample data, from `copy.act5`) |

---

## 4. Design tokens

### 4.1 Mapping rule

`styles/tokens.json` is a byte-identical copy of `yant-landing/tokens.json`.
`scripts/gen-tokens.ts` writes `tokens.css` as `:root{...}`.
Naming: top-level group + path in kebab-case.

| tokens.json | CSS custom property |
| --- | --- |
| `color.navy` `#0B1B3A` | `--color-navy` |
| `color.alertRedOnLight` | `--color-alert-red-on-light` |
| `color.onNavyMuted` | `--color-on-navy-muted` |
| `font.sans` | `--font-sans: var(--astro-font-sans)` (Astro Fonts variable, with metric fallbacks). Note: Astro's own variable name is set in config (`--astro-font-sans`, `--astro-font-mono`) so it does not collide. |
| `font.mono` | `--font-mono: var(--astro-font-mono)` |
| `font.googleFontsCss` | dropped (D11) |
| `type.h1.size/sizePhone/weight/lineHeight` | `--type-h1-size`, `--type-h1-size-phone`, `--type-h1-weight`, `--type-h1-line-height` (same for `subLine`, `actTitle`, `actKicker`, `stat`, `body`) |
| `radius.pill/card/cardLarge/sandbox/input` | `--radius-pill`, `--radius-card`, `--radius-card-large`, `--radius-sandbox`, `--radius-input` |
| `layout.contentMax/sidePadding/sidePaddingPhone/sectionPadding/sectionPaddingPhone/headerHeight` | `--layout-content-max` etc |
| `layout.phoneBreakpoint` `760px` | CSS custom properties do not work inside `@media`. Write the literal `760px` in media queries. `tests/tokens.test.ts` asserts every `760` in `src/**` and in `mode-switch.js` equals this token. |
| `motion.easeOut` | `--ease-out` |
| `motion.wordStagger`, `wordDuration` | `--word-stagger` (90ms), `--word-duration` (0.8s) |
| `motion.xrayScrollRange` | not a var. Keep the literal `30px 560px` in the keyframe rule (CSS cannot split a var into a range pair). Test asserts the literal. |
| `motion.pinHeights.act3/act4/act5/heroExtra` | `--pin-a3` 3600px, `--pin-a4` 3200px, `--pin-a5` 2800px, `--hero-extra` 520px |
| `motion.glowLoop` | `--glow-loop` (`3.6s linear infinite`) |

Unused token: `color.linkBlue` (`#1D5FD1`) is emitted but the page does not use it.

### 4.2 Literals that are not in `tokens.json`

`index.html` uses 42 more hex colours (for example `#FF7A7E`, `#8FB6FF`, `#B42328`, `#94600A`, `#2F5BC4`, `#0D0F13`, `#E6F6EE`) and 27 distinct `rgba(...)` values.
Rule: the 42 hex values go into `tokens.extra.json` as `--x-<hex>` custom properties (for example `--x-ff7a7e`).
Hex values never appear raw in component CSS.
`rgba()` values are compositing details owned by one component each.
They stay inline in that component's CSS.
`tests/tokens.test.ts` extracts every `#RRGGBB` from `yant-landing/index.html`, and asserts each is present in `tokens.json` or `tokens.extra.json`, and that no raw hex exists under `src/` outside `tokens.css`.
Colour arc to keep: Act 1 bright, Acts 2-3 tense (red on graphite), Acts 4-6 resolve to navy and white.

### 4.3 Styling approach: scoped Astro styles

| Option | Verdict |
| --- | --- |
| **Scoped Astro `<style>` per component + global tokens/base (chosen)** | Keeps the reference class names (`.y-w`, `.y-pin3`) so every rule diffs 1:1 against `index.html`. Co-locates each act with its keyframes. Zero runtime. External stylesheet (with `inlineStylesheets:'never'`) works with `style-src 'self'`. |
| Tailwind | About 35 keyframes, 11 `view-timeline` ranges and 268 one-off inline values would become arbitrary-value noise. Adds a build dependency and a second source of truth for tokens. |
| CSS Modules | Hashed class names break `.cine .y-x` mode selectors and the 1:1 diff. |

Rules for the port.
- `scopedStyleStrategy: 'where'`.
  Scoped rules add zero specificity, so `.cine .y-w` keeps the reference specificity (0,2,0).
- Mode selectors need `:global()`: write `:global(.cine) .y-w {...}` (the class is on `<html>`, outside the component).
- Astro scoping rewrites selectors only.
  Keyframe names stay global, so keep the reference names (all start with `y`).
  Step 3 done-check greps the built CSS for all 35 names.
- Child components and the Preact island do not receive parent scoped styles.
  Style them from the parent with `.act6 :global(.y-drop) {...}`.
- Declare animated elements inside the element that owns the named `view-timeline`.
  A named timeline is visible to descendants only.
  `--a3` on `.y-pin3`, `--a4` on `.y-pin4`, `--a5` on `.y-pin5`.
- Do not wrap any sticky element in an ancestor with `overflow:hidden|auto|scroll`.
  The reference uses `overflow-x: clip` on `.y` and `overflow: clip` on Act 4.
  Keep `clip`. (`.y-st` itself keeps `overflow:hidden`, that is allowed on the sticky element.)
- The reference overrides inline styles with `!important` (for example `.cine .y-a3{padding:0!important}`, `.y-h1{font-size:40px!important}`).
  After inline styles become classes, write base rules first and mode/media rules after them in the same file, and drop an `!important` only when a test shows the cascade still matches.
  Never change a value.
- Biome does not format `<style>` in `.astro`.
  Keep selectors and property order from the reference to keep reviews small.

---

## 5. Motion implementation

### 5.1 Mode switch (the one inline script)

Source: `src/scripts/mode-switch.js`, injected with `<script is:inline set:html={modeSwitchSrc}>` as the first script in `<head>`.
Logic is copied from the reference, with two changes: target `document.documentElement`, and use `matchMedia` change events instead of `resize`.

| Class on `<html>` | When | Runs |
| --- | --- | --- |
| `cine` | `CSS.supports('animation-timeline: view()')` and not `prefers-reduced-motion: reduce` and viewport width > 760px | Full film: pinned Acts 3-5, parallax, all scenes |
| `lite` | same support, no reduced motion, width <= 760px | Phone: word jump-up, X-ray, Act 2 back text, `.y-rise` fade-up |
| none | reduced motion, or no scroll-timeline support, or JS off | Static base layout (complete and readable) |

```js
// semantics to keep (reference)
var sup = !!(window.CSS && CSS.supports && CSS.supports('animation-timeline: view()'));
if (!sup || mq.matches) return '';
return window.innerWidth > 760 ? 'cine' : 'lite';
```

Rules.
- The script must be synchronous and in `<head>`, before the first stylesheet paint, under 700 bytes, no imports.
- It re-evaluates on `(prefers-reduced-motion: reduce)` change and on `(max-width: 760px)` change.
- `<noscript>` needs nothing: no class means static.
- Its sha256 goes into `security.csp.scriptDirective.hashes`, computed in `astro.config.ts` from the same file (13.4).
  `tests/csp.test.ts` fails if they drift.
- Browser support, per HANDOFF section 8: Chrome and Edge 115+ and recent Safari get motion, others get static.
  A JS scroll-progress fallback is not built (OPEN: Q26, only if analytics show need).

### 5.2 Scenes (values copied from `index.html`; do not re-tune)

Shared timing for scroll animations: `linear both`.
Progress words: `entry`, `cover`, `contain` are CSS view-timeline ranges.
`--a3`, `--a4`, `--a5` are the named pin timelines.

**Time driven (cine and lite).**

| Scene | Selector | Rule |
| --- | --- | --- |
| H1 words | `.y-w` (8 spans, `--i` 0-7) | `yJump .8s cubic-bezier(.16,1,.3,1) both`, `animation-delay: calc(var(--i) * 90ms + 120ms)`. `from{opacity:0; transform:translateY(.55em)}` |
| Sub-line | `.y-subA` | `yFade .9s 1s both`. `from{opacity:0; transform:translateY(10px)}` |

**Act 1 (scroll root).**

| Scene | Selector | Timeline and range | Effect |
| --- | --- | --- | --- |
| X-ray mask | `.y-xm` | `scroll(root)`, `30px 560px` (lite: `10px 420px`) | `yXm`: `translateY(-100%)` to `0` |
| X-ray inner | `.y-xi` | same range | `yXi`: `translateY(100%)` to `0` (counter-translate) |
| Laser line | `.y-lw` | `scroll(root)`, `30px 580px` (lite: `10px 420px`) | `yXl`: 0% `translateY(-100%)` opacity 1, 94% opacity 1, 100% `translateY(0)` opacity 0 |
| Hero pin | `.y-hero` / `.y-hero-st` (cine only) | CSS sticky | hero `height: calc(min(100vh,920px) + 520px)`, `padding:0`; child `position:sticky; top:64px; height: calc(min(100vh,920px) - 64px); display:flex; align-items:center`. Pinned for scrollY 0 to 584px (520 + 64), so the wipe (ends 560 and 580) finishes while pinned. |

Base (static) values: `.y-xm{transform:translateY(-45%)}`, `.y-xi{transform:translateY(45%)}`, `.y-lw{transform:translateY(-45%)}`.
The static hero therefore shows the wipe frozen at 55%.

**Act 2 (view timelines).**

| Scene | Selector | Range | Effect |
| --- | --- | --- | --- |
| Back text | `.y-back` (cine and lite) | `view()` `cover 0%` to `cover 100%` | `yBack`: `translateX(6%)` to `translateX(-40%)` |
| Code layer zoom | `.y-zoom` (cine) | `entry 0%` to `cover 45%` | `yZoom`: `scale(1.25)` opacity .3 to none, opacity 1 |
| Code layer drift | `.y-mid` (cine) | `cover 0%` to `cover 100%` | `yMid`: `translateY(80px)` to `translateY(-80px)` |
| Cards drift | `.y-front` (cine) | `cover 0%` to `cover 100%` | `yFront`: `translateY(200px)` to `translateY(-200px)` |
| Cards jump | `.y-jump` (cine, 3 cards) | `entry 0%` to `entry 80%` | `yJmp`: 0% opacity 0, `translateY(90px) scale(.94)`; 70% opacity 1, `translateY(-8px) scale(1.01)`; 100% none |

**Act 3 (pin `--a3`, 3600px).**

| Scene | Selector | Range | Effect |
| --- | --- | --- | --- |
| Pin | `.y-pin3` | `view-timeline-name: --a3`, height 3600px | `.y-st` sticky (see "Pin frame" below) |
| Track | `.y-a3-track` | `--a3` `contain 0%` to `contain 100%` | `yTrack`: 0%,14% `translateX(0)`; 30%,44% `-25%`; 60%,74% `-50%`; 90%,100% `-75%`. Track is `display:flex; width:400%`, panels `width:25%` |
| `5,600` odometer | `.y-odo` | `--a3` `contain 0%` to `contain 12%` | `yOdo`: `translateY(0)` to `translateY(calc(var(--d) * -1em))`. `--d` per wheel: 15, 16, 10, 10 |
| `2,000+` slam | `.y-slam` | `--a3` `contain 18%` to `contain 30%` | `ySlam`: 0% `scale(1.9)` opacity .15; 80% `scale(.97)` opacity 1; 100% none |
| `400+` pop | `.y-popn` | `--a3` `contain 48%` to `contain 60%` | `yPopN`: 0% `scale(.4)` opacity .15; 70% `scale(1.08)` opacity 1; 100% none |
| `[63%]` ring | `.y-ringc` | `--a3` `contain 78%` to `contain 94%` | `yRing`: `stroke-dashoffset` 63 to 0 (the only non-transform/opacity animation) |

**Act 4 (pin `--a4`, 3200px).**

| Scene | Selector | Range (`--a4`) | Effect |
| --- | --- | --- | --- |
| Zip drop | `.y-zipm` | contain 0-12% | `yDrop`: 0% `translateY(-200px) rotate(-10deg)` opacity 0; 70% `translateY(10px) rotate(2deg)` opacity 1; 100% none |
| Beam | `.y-beamw` | contain 0-100% | `yBeam`: 0%,12% `translateX(16.6%)`; 40% `50%`; 64% `83.3%`; 80%,100% `100%`. Base (all modes): `translateX(100%)` |
| Progress fill | `.y-fill` | contain 0-100% | `yFill`: 0%,12% `scaleX(.166)`; 40% `.5`; 64% `.833`; 80%,100% `1` |
| Checkpoint 1 chips | `.y-chip` / `.y-c2` / `.y-c3` | contain 30-38 / 33-41 / 36-44 | `yChip`: 0% `scale(.3)` opacity 0; 70% `scale(1.1)` opacity 1; 100% none |
| Checkpoint 2 chip | `.y-c4` | contain 60-68 | `yChip` |
| Checkpoint glows | `.y-g1` / `.y-g2` | contain 34-40 / 58-64 | `yOn`: opacity 0 to 1 |
| PDF | `.y-pdfm` | contain 70-82 | `yPdf`: 0% `translateX(-280px) scale(.5)` opacity 0; 70% `translateX(8px) scale(1.03)` opacity 1; 100% none |
| Zip dissolve | `.y-gone` | contain 84-96 | `yGone`: to opacity 0, `scale(.7)` |
| Sandbox frame dissolve | `.y-frame` | contain 84-96 | `yFrame`: to opacity 0, `scale(1.04)` |
| Particles (6) | `.y-pt` | contain 84-100 | `yPt`: 0% opacity 0; 20% opacity 1; 100% opacity 0, `translate(var(--x),var(--y)) scale(.3)`. `--x/--y` per particle via `data-p` attribute selectors (D7). Base opacity 0. |
| Delete line | `.y-delm` | contain 84-94 | `yDel`: from opacity .35 `translateY(16px) scale(.97)` to opacity 1, none |

**Act 5 (pin `--a5`, 2800px).**

| Scene | Selector | Range | Effect |
| --- | --- | --- | --- |
| Report tilt | `.y-tilt` (`transform-origin: 50% 100%`) | `--a5` `entry 30%` to `contain 28%` | `yTilt`: `perspective(1600px) rotateX(58deg) scale(.74) translateY(60px)` to none |
| Red arc and `38/100` | `.y-gr` | `--a5` contain 32-84 | `yGR`: 0%-25% opacity 1; 35%-100% opacity 0 |
| Amber arc and `65/100` | `.y-ga` | contain 32-84 | `yGA`: 0%-25% 0; 35%-62% 1; 72%-100% 0. Base opacity 0 |
| Green arc and `94/100` | `.y-gg` | contain 32-84 | `yGG`: 0%-62% 0; 72%-100% 1. Base opacity 0 |
| Needle | `.y-needle` | contain 32-84 | `yNd`: 0%-20% `rotate(-21.6deg)`; 35%-58% `rotate(27deg)`; 75%-100% `rotate(79.2deg)` |
| Caption | `.y-capm` | `--a5` contain 80-92 | `yCap`: opacity 0 `translateY(24px)` to none |

**Act 6 and shared.**

| Scene | Selector | Timeline and range | Effect |
| --- | --- | --- | --- |
| Waitlist card and CTA wrapper | `.y-spring` (cine) | `view()` `entry 0%` to `entry 100%` | `ySpring`: 0% `translateY(90px) scale(.94)` opacity .2; 62% `translateY(-12px) scale(1.015)` opacity 1; 80% `translateY(4px)`; 100% none opacity 1 |
| Trust badges | `.y-badge` / `.y-b2` / `.y-b3` (cine) | `view()` `cover 0-18%` / `cover 6-24%` / `cover 12-30%` | `yRise` |
| CTA glow | `.y-glow-r` | time: `ySpin 3.6s linear infinite` | rotates the conic gradient `1turn`. Off under reduced motion. |
| Blinking red dots | `.y-blink` | time: `yBlink 1.1s steps(2,start) infinite` | `to{opacity:.15}`. Off under reduced motion. |
| Phone fade-up | `.y-rise` (lite only) | `view()` `entry 0%` to `entry 70%` | `yRise`: opacity 0 `translateY(32px)` to none |

Only `transform` and `opacity` animate, plus `stroke-dashoffset` for the Act 3 ring.

**Pin frame (Acts 3, 4, 5, cine).**
`.y-st{position:sticky; top:64px; height:calc(min(100vh,920px) - 64px); display:flex; flex-direction:column; justify-content:center; padding:36px 0 28px; overflow:hidden}`.
`.y-vp{flex:1; min-height:0; overflow:hidden; margin:12px 0}`.
`.y-a3,.y-a4,.y-a5{padding:0}` in cine.
Pin heights are fixed lengths from tokens, so layout height is known before any JS or animation runs (CLS section 8.8).

### 5.3 How the static base stays readable

- Base CSS (no mode class) is a complete layout.
  Motion rules exist only under `.cine` / `.lite`.
- No element is hidden by base CSS except decoration: `.y-ga,.y-gg{opacity:0}`, `.y-pt{opacity:0}`, and the conditionally hidden source field before an email is entered.
- Static values to preserve: gauge shows the red `38/100` state with the needle at `-21.6deg`; stats show final numbers (odometer wheels already translated by `--d`); ring is drawn at 63%; zip, both checkpoints with chips, PDF and delete line are visible; beam at `translateX(100%)`; X-ray frozen at 55%.
- Brief rule: key copy is never hidden behind an unfinished animation.
  Known exceptions in the approved design, kept as is (OPEN: Q29): tool chips (Act 4) at 0 until progress 30%, Act 5 caption at 0 until 80%, Act 3 stat panels offscreen on the horizontal track.
- Text stays in the DOM in every state (opacity 0 text is still indexable and in the accessibility tree).
  The odometer keeps its `y-sr` copy `5,600`; the wheels are `aria-hidden`.
- The Act 2 faint back text (`rgba(255,255,255,.09)`) is decorative contrast.
  OPEN: Q22 (expose to screen readers or not).
  Default until answered: real text in the DOM, `aria-hidden="true"`.

---

## 6. Responsive rules and reduced motion

Breakpoint: `@media (max-width:760px)`.
Reference phone is 390px wide.
Content max 1200px, side padding 40px (20px on phone), section padding 140px (88px on phone), header 64px.
The block below is copied from the reference.
It applies in every mode (static, lite, cine).

| Selector | Phone declaration |
| --- | --- |
| `.y-wrap` | `padding:0 20px` |
| `.y-sec` | `padding:88px 0` |
| `.y-hero-grid, .y-a2-grid, .y-a3-track, .y-steps, .y-pipe, .y-a5-grid` | `grid-template-columns:minmax(0,1fr)` |
| `.y-h1` | `font-size:40px` |
| `.y-subl` | `font-size:20px` |
| `.y-h2` | `font-size:30px` |
| `.y-num` | `font-size:76px` |
| `.y-back` | `font-size:88px` |
| `.y-stock` | `position:relative; left:auto; bottom:auto; margin:20px 0 0 auto; width:86%` |
| `.y-posw` | `margin-left:0` |
| `.y-pos` | `height:360px` |
| `.y-track` | `display:none` (the Act 4 beam track is hidden on phone) |
| `.y-a3-p` | `min-height:0; padding:32px 24px` |
| `.y-cardt` | `font-size:19px` |
| `.y-cta` | `font-size:17px; padding:16px 22px` |
| `.y-hdr-word` | `font-size:16px` (the class is on the logo link, which holds only an image; keep the rule, it is harmless) |
| `.y-rep` | `padding:24px` |

Base sizes (from tokens and reference): H1 62px, sub-line 26px, act title 44px (Act 5 title 38px, Act 6 title 52px), stat 120px static and `clamp(88px,12vw,180px)` in cine, CTA 20px.

Phone behaviour (lite): same story order, pins become normal stacked scrolling, parallax limited to the Act 2 back text, X-ray plays over 10-420px, `.y-rise` fade-up on cards, grids one column.
Between 761px and about 1100px, grids are the desktop ones.
Do not add breakpoints (not in the design).
QA note: the reference has no tablet breakpoint and two fixed columns (Act 5 grid 540px, Act 4 pipe 190px).
Check 761-1100px by eye in step 18 and report overflow instead of fixing it silently.

Reduced motion (`prefers-reduced-motion: reduce`):
- No mode class, so no word jump, wipe, pin, counters, particles, parallax.
- `@media (prefers-reduced-motion: reduce){.y-glow-r,.y-blink{animation:none}}` (from the reference).
- Layout is the static base layout at every width.
  OPEN: Q30 (confirm; trivial to remove).

---

## 7. CTA modes, waitlist and D1

Revision 2 (2026-12-16).
This section replaces the dropzone and upload-API draft.
Act 6 has exactly two build-time modes, selected by `PUBLIC_SITE_MODE`.

| Mode | Value | Act 6 renders | Required env |
| --- | --- | --- | --- |
| `smoke` (default) | unset or `smoke` | Waitlist email form (Preact island) | none at build; `WAITLIST_DB` D1 binding at runtime |
| `live` | `live` | One CTA anchor to the app | `PUBLIC_APP_URL` |

Decisions taken with the owner.
- Q14 and Q40 are closed: the landing page does not receive `.zip` files.
  There is no dropzone, no upload progress and no source-code API on this site.
- Q15 is closed by the waitlist copy in 7.2.
- Q16 stays open: the waitlist form needs JS to submit (see 7.5).
- Q17 stays open for the app: the landing page no longer collects a report delivery address.
- Q24 stays open: there is no consent checkbox or privacy link yet.

### 7.1 Live mode

- `PUBLIC_SITE_MODE=live` renders a single CTA anchor in Act 6 instead of the dropzone.
  The anchor is `<a class="y-cta" href={appUrl} target="_blank" rel="noopener noreferrer">`.
  The label is `copy.act6.cta`.
- No file picker and no upload.
  The user opens the app in a new tab and selects the `.zip` there.
- Build validation (`src/lib/site-mode.ts`): the build fails if `PUBLIC_APP_URL` is missing, invalid or not `https`.
  `http://localhost` and `http://127.0.0.1` are allowed for local development.
- The CTA keeps the rotating glow ring (`.y-glow-r`) and the `ySpring` entrance.
- OPEN: Q44 (the production app URL, supplied as `PUBLIC_APP_URL`).

### 7.2 Smoke mode (waitlist)

- Smoke is the default until launch.
  Act 6 renders `<Waitlist client:visible={{ rootMargin: "200px" }} />` instead of the dropzone card.
  The three trust badges stay.
- Fields:
  - `email`: required, `type="email"`, `autocomplete="email"`, max 254 characters.
    The server trims and lower-cases it.
  - `รู้จักเราจากไหน` (`source`): optional text input, max 200 characters.
    It is revealed after the email field looks valid.
    Stored as `null` when empty.
  - `website` honeypot: visually hidden (`.y-sr`), `tabIndex=-1`, `aria-hidden="true"`, `autocomplete="off"`.
- Submit posts JSON to same-origin `POST /api/waitlist`:
  `{ "email": string, "source"?: string, "website"?: string }`.
- States:
  - `idle`: form visible. Source field hidden until the email looks valid.
  - `submitting`: button disabled, label `act6.waitlist.submitting`.
  - `success`: the card is replaced by `role="status"` with `act6.waitlist.success`.
  - `error`: `role="alert"` with one of `act6.waitlist.invalidEmail`, `rateLimited` or `error`.
- Copy keys are DRAFT: `act6.waitlist.*` (emailLabel, emailPlaceholder, sourceLabel, sourcePlaceholder, submit, submitting, success, error, invalidEmail, rateLimited).
  OPEN: Q45 (owner approves or replaces the Thai waitlist copy).
- No-JS: the SSR form is present but a native submit posts `application/x-www-form-urlencoded`, which the API rejects with 415.
  OPEN: Q16.
- Accessibility: visible labels, focus ring on inputs via `.y input:focus-visible`, `aria-describedby` on the email input for errors, status and alert live regions.
- Do not log email or source values anywhere.

### 7.3 Waitlist API and contract

- Contract: `packages/contracts/src/waitlist.ts` (zod schemas, request normalization, response union, error codes).
  `apps/site` imports it via the allowed `packages/contracts` seam (AGENTS.md rule 9).
- Route: `src/pages/api/waitlist.ts`, `export const prerender = false`.
  It passes the Cloudflare binding from `cloudflare:workers` to the handler.
- Handler: `src/lib/waitlist/handler.ts`, `handleWaitlistRequest(request, env, now?)`.
  - Non-POST: 405 `METHOD_NOT_ALLOWED` with `Allow: POST`.
  - Content-Type must be `application/json`: 415 `INVALID_REQUEST`.
  - Body over 4096 bytes: 413 `INVALID_REQUEST` (checked from `Content-Length` and actual bytes).
  - Malformed JSON or schema failure: 400 `INVALID_REQUEST`.
  - Honeypot `website` non-empty: 200 `{ ok: true }`, nothing stored, no rate-limit hit.
  - Email fails zod email validation: 400 `INVALID_EMAIL`.
  - Source over 200 characters: 400 `INVALID_SOURCE`.
  - Missing D1 binding: 500 `SERVER_ERROR`.
  - Rate limit: 10 attempts per 10 minutes per hashed IP (`cf-connecting-ip`, SHA-256 with a fixed prefix).
    Over limit: 429 `RATE_LIMITED`.
  - Insert/upsert `wishlist`: new email inserts; duplicate returns 200 and updates `source` only when a non-empty source is supplied.
  - Unexpected DB errors: 500 `SERVER_ERROR`, no detail and no email in the response.
  - All responses set `content-type: application/json; charset=utf-8`, `cache-control: no-store`, `x-content-type-options: nosniff`.
- Client keeps its own response shape check and does not import zod, so the island bundle stays small and CSP `script-src` needs no `eval` (zod v4 uses runtime code generation).

### 7.4 D1 database and migration

- New dedicated D1 databases were created for this site:
  - production `yant-wishlist` (binding `WAITLIST_DB`),
  - staging `yant-wishlist-staging` (binding `WAITLIST_DB` under `env.staging`).
  The existing `ynw-marketing` wishlist table was inspected and not reused: it belongs to another brand and has its own consent and confirmation flow.
- Migration `apps/site/migrations/0001_wishlist.sql`:

| Table | Columns |
| --- | --- |
| `wishlist` | `id INTEGER PRIMARY KEY AUTOINCREMENT`, `email TEXT NOT NULL UNIQUE`, `source TEXT`, `created_at TEXT NOT NULL` (ISO 8601) |
| `waitlist_rate_limits` | `key TEXT PRIMARY KEY` (hashed IP), `count INTEGER NOT NULL`, `window_start INTEGER NOT NULL` (epoch ms) |

- Index: `idx_wishlist_created_at` on `wishlist(created_at)`.
- Migration commands: `bun run db:migrate:local`, `db:migrate:remote` (production), `db:migrate:staging`.
- Local `astro dev` uses local D1 state under `.wrangler/state`; run `bun run db:migrate:local` once before the first dev session.
  With `--host 127.0.0.1`, `astro dev` serves the API route on workerd.
- Production Worker config is the generated `dist/server/wrangler.json`; deploy with `-c dist/server/wrangler.json`.
  Staging is built with `CLOUDFLARE_ENV=staging` so the generated config uses the staging database.

### 7.5 Boundaries and remaining risks

- `apps/site` now handles waitlist email/source data in D1.
  This is an explicit, limited exception to AGENTS.md rule 9 recorded there; source code and job data still never touch the site Worker.
- Abuse protection is a honeypot, strict JSON validation, size limit and D1 rate limit.
  Turnstile was not added (no keys; would widen CSP).
- No email verification or unsubscribe flow yet.
  If the list is used for marketing, add consent, privacy link and unsubscribe before sending (Q24).
- The smoke form does not work without JS (Q16).

## 8. SEO

### 8.1 Document and head

| Item | Spec |
| --- | --- |
| Language | `<html lang="th">` (set in `BaseLayout`, not by script) |
| Title | `copy.meta.title` = `YANT Project - สแกนความปลอดภัยแอปที่สร้างด้วย AI` (exact string from `index.html`). DRAFT: founder to approve (Q20). |
| Meta description | DRAFT: `YANT Project ตรวจโค้ด 2 ขั้น ในระบบปิดที่ไม่มีอะไรหลุดออก สแกนรอบแรกฟรี รับ Simple Report ใน 24 ชม. และลบโค้ดทิ้งทันที`. Built only from phrases that exist on the page (Act 4 title, badge, CTA). Lives in `seo.ts`. Founder to approve (Q20). Claims inside it follow Q8, Q12. |
| Canonical | `<link rel="canonical" href="{SITE_URL}/">`. `SITE_URL` is a build variable, no default for production. OPEN: Q19 (domain). |
| Robots meta | `index,follow,max-image-preview:large` on production. `noindex,nofollow` when `DEPLOY_ENV` is not `production`. No `nosnippet`/`max-snippet` (they would also remove the page from AI Overviews inputs, see 9.4). |
| Viewport | `width=device-width, initial-scale=1` |
| Theme colour | `#0B1B3A` in the manifest only (`--color-navy`) |
| Alternate languages | none (single language) |

### 8.2 Open Graph and Twitter

| Tag | Value |
| --- | --- |
| `og:type` | `website` |
| `og:site_name` | `YANT Project` |
| `og:locale` | `th_TH` |
| `og:title` | same as `<title>` |
| `og:description` | same as meta description |
| `og:url` | canonical |
| `og:image` | `{SITE_URL}/og/yant-share-1200x630.png`, plus `og:image:width` 1200, `og:image:height` 630, `og:image:type` `image/png` |
| `og:image:alt` | DRAFT: `YANT Project - สแกนความปลอดภัยแอปที่สร้างด้วย AI` |
| `twitter:card` | `summary_large_image` |
| `twitter:title`, `twitter:description`, `twitter:image`, `twitter:image:alt` | same values |

### 8.3 Share image spec (asset does not exist yet, OPEN: Q21)

| Item | Spec |
| --- | --- |
| File | `public/og/yant-share-1200x630.png`, 1200 x 630, sRGB PNG, under 1 MB |
| Safe area | Keep text and logo 60px inside every edge (platforms crop differently) |
| Ground | `--color-navy` `#0B1B3A` with the faint yant pattern used in Act 4 at 6% white |
| Logo | Reversed lockup (`assets/yant-lockup-white.png`), left or top. Replace with the vector master when it exists (Q6). |
| Text | Use only existing strings. DRAFT: line 1 `สแกนความปลอดภัยแอปที่สร้างด้วย AI` (from the title), line 2 `สแกนรอบแรกฟรี` (from the badge). IBM Plex Sans Thai 700, at least 56px for line 1. |
| Rule | The same facts are real text on the page. The image is decoration for previews. |
| Check | Preview in Facebook Sharing Debugger, X card validator and LINE (Thai audience) on staging before launch. |

### 8.4 Structure and real text

- One `<h1>` (Act 1).
  It contains the full sentence in the DOM as consecutive spans: `สร้างระบบด้วย AI เสร็จใน 3 วัน...`.
- One `<h2>` per act: Act 2 `ระเบิดเวลาหลังบ้าน`, Act 3 `ตัวเลขจริง`, Act 4 `ตรวจโค้ด 2 ขั้น ในระบบปิดที่ไม่มีอะไรหลุดออก`, Act 5 `ผลตรวจภาษาคน ไม่ใช่ภาษาต่างดาว`, Act 6 `เช็กฟรีใน 1 วัน`.
  The act kickers (`ACT 02` ...) are `<p>`.
- Landmarks: `<header>`, `<main id="main">` containing the six sections, `<footer>`.
  Each `<section>` has `aria-labelledby` pointing to its heading.
- All key copy is real DOM text.
  Nothing is key copy only in an image, canvas or JS.
Check: `curl` the built HTML and grep every Appendix A string (test in 15.2).
- Lists: Act 2 cards are an `<ol>` (items numbered 01-03), Act 4 steps are an `<ol>`, badges a `<ul>`, stats are `<figure>` blocks.
  Use `list-style:none` and add `role="list"` (Safari drops list semantics otherwise).
- Mockups in Act 1 and the code listings keep `aria-hidden="true"` as in the reference (decorative illustrations).
- Images and alt text:

| Image | Where | `alt` |
| --- | --- | --- |
| `yant-logotype` | Header link (`#top`) | `YANT Project` |
| `yant-logotype` | Act 5 sample report card | `YANT` |
| `yant-lockup-white` | Footer | `YANT Project - Audit & Hardening` |
| Share image | `og:image` | `og:image:alt` (8.2) |

All other graphics are inline SVG or CSS and are `aria-hidden`.
No `<img alt="">` is needed except by exception.

### 8.5 Files

| File | Source | Notes |
| --- | --- | --- |
| `sitemap-index.xml` and `sitemap-0.xml` | `@astrojs/sitemap@3.7.8`, needs `site` | Probe: lists `/` only, excludes `404`. `robots.txt` points to `{SITE_URL}/sitemap-index.xml`. |
| `robots.txt` | `src/pages/robots.txt.ts` | Policy in 9.4. Staging: `Disallow: /`. |
| Favicon and app icons | from the mark, section 11 | `<link rel="icon" href="/favicon.ico" sizes="48x48">`, `<link rel="icon" type="image/png" sizes="192x192" ...>`, `<link rel="apple-touch-icon" ...>`, `<link rel="manifest" ...>` |
| `404.html` | `src/pages/404.astro` | Served by Workers with `assets.not_found_handling: "404-page"` (13.1). Same header, footer and tokens, `noindex`, one `<h1>`. Copy for the 404 is OPEN: Q41 (not in design; see 12). |
| `llms.txt`, `llms-full.txt` | section 9 | |

### 8.6 JSON-LD

One `<script type="application/ld+json">` with an `@graph`.
Rules: describe only what is visible on the page (Google structured data guidelines: do not mark up content not visible to readers).
Every string value comes from `copy.ts` or `seo.ts` (test checks).
No `FAQPage`, no `Offer`, no `AggregateRating`, no statistics.

```json
{
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "Organization", "@id": "{SITE_URL}/#org", "name": "YANT Project",
      "url": "{SITE_URL}/",
      "logo": { "@type": "ImageObject", "url": "{SITE_URL}/brand/yant-mark.png", "width": 496, "height": 512 } },
    { "@type": "WebSite", "@id": "{SITE_URL}/#website", "url": "{SITE_URL}/",
      "name": "YANT Project", "inLanguage": "th", "publisher": { "@id": "{SITE_URL}/#org" } },
    { "@type": "Service", "@id": "{SITE_URL}/#service", "url": "{SITE_URL}/",
      "name": "<seo.serviceName>", "description": "<seo.serviceDescription>",
      "provider": { "@id": "{SITE_URL}/#org" } }
  ]
}
```

- `seo.serviceName` DRAFT: `สแกนความปลอดภัยแอปที่สร้างด้วย AI` (substring of the title).
- `seo.serviceDescription` DRAFT: same as the meta description.
- Left out on purpose until facts exist: `email`/`contactPoint` (Q4), `sameAs` (no profiles in the export), `offers`/`price` (currency and paid terms unknown, Q35), `areaServed`, `audience`, `address`, any Act 3 number.
  OPEN: Q34.
- Validation: unit test parses the built HTML, checks required fields and that every string is in `copy.ts`/`seo.ts`; manual check with Google Rich Results Test and validator.schema.org on staging (they cannot reach a local build).

### 8.7 Core Web Vitals targets

Targets use the web.dev thresholds at the 75th percentile (LCP at most 2.5 s, INP at most 200 ms, CLS at most 0.1).
Lab targets are tighter to leave headroom.
All numbers marked "target" are starting points to confirm against the first staging measurement.

| Metric | Field threshold | Lab target (Lighthouse mobile, simulated) |
| --- | --- | --- |
| LCP | <= 2.5 s | <= 2.0 s |
| CLS | <= 0.1 | 0 |
| INP | <= 200 ms | TBT <= 150 ms |
| Page weight (first view, gzip) | n/a | HTML <= 40 KB, CSS <= 25 KB, JS total (inline + files) <= 20 KB, fonts <= 110 KB |

### 8.8 How the hero, fonts and pins meet them

| Risk | Control |
| --- | --- |
| LCP element is text (H1 or the POS mockup text). No hero image. | Static HTML, no JS needed to paint. Preload only: Plex Sans Thai 700 (thai), Plex Sans Thai 700 (latin, for `AI` and `3`), Plex Sans Thai 400 (thai, sub-line): `<Font cssVariable="--astro-font-sans" preload={[{subset:'thai',weight:'700'},{subset:'latin',weight:'700'},{subset:'thai',weight:'400'}]} />`. No mono preload. Verify the 3-file choice against a waterfall. |
| Word animation starts at opacity 0 (last word is fully visible about 1.55 s after load: `7*90ms + 120ms + 800ms`). Chrome ignores opacity-0 content for LCP until it paints. | Do not re-tune the animation. Measure LCP in step 25. If lab LCP exceeds 2.0 s because of it, raise it as a design question (Q42), do not change timing silently. |
| Font swap shifts text | Astro Fonts emits metric-adjusted fallbacks (`size-adjust`, `ascent-override`) for each family. Probe: generated for Arial and Courier New. Thai glyphs come from a separate unicode-range file, so only Thai text uses it. |
| Mode class changes hero height and pins after paint | Head script sets the class before first paint (D6). The heights are fixed lengths (`min(100vh,920px)` and px), not measured by JS. |
| Pinned sections cause shifts | Pins are `position:sticky` inside a fixed-height wrapper (3600, 3200, 2800 px). Sticky does not change document height. Animations touch only `transform`, `opacity`, `stroke-dashoffset`. |
| Island hydration shifts layout | SSR markup equals first client render. Label `min-height:240px`. CTA button has fixed padding. Images have intrinsic `width`/`height` from `astro:assets`. |
| INP | No JS on the main thread except island hydration (about 11 KB gzip, after `client:visible`) and a mode script of under 700 bytes. Scroll animations run on the compositor (except the Act 3 ring). Watch `backdrop-filter` on the sticky header (paint cost). Do not add `will-change`. |
| Render blocking | One external CSS file (`inlineStylesheets:'never'`, about 25 KB target). Font `<style>` blocks are inline (Astro, hashed). No third-party origin. |

---

## 9. AIEO (visibility in AI answer engines)

### 9.1 Entity naming

- The entity is `YANT Project` everywhere: `<title>`, `og:site_name`, JSON-LD `name`, header logo alt, `llms.txt`.
- Never `Yant`, `YANT` alone or `Yant Inspector` as the company name.
  `Yant Inspector` is the name of the AI step chip in Act 4 only.
- The wordmark is an image.
  The text `YANT Project` is therefore in alt text, title, JSON-LD and `llms.txt`.
  Whether to add one visible sentence naming the entity is OPEN: Q36.

### 9.2 Quotable statements already on the page (must stay real text, in DOM order)

| Question an engine may answer | Exact string (key) | Where |
| --- | --- | --- |
| What does it do? | `สแกนความปลอดภัยแอปที่สร้างด้วย AI` (`meta.title`) | title only. No visible sentence. See Q36. |
| What problems does it find? | `ข้อมูลลูกค้าหลุดยกตาราง เพราะปิด Row Level Security`, `เว็บค้างทันทีที่ลูกค้าเข้าพร้อมกัน เพราะ N+1 Query`, `API Key ฝังอยู่ในโค้ดฝั่งหน้าเว็บ ใครเปิดดูก็เห็น` (`act2.cards`) | Act 2 |
| How does it work? | `ตรวจโค้ด 2 ขั้น ในระบบปิดที่ไม่มีอะไรหลุดออก`, `Isolated Sandbox - ตัดเน็ตขาออก 100%`, `Deterministic Tools` (gitleaks, Semgrep, Trivy), `AI Deep Analysis` / `Yant Inspector`, `วิเคราะห์บริบทธุรกิจ และคัดผลมั่วออก` | Act 4 |
| What do I get? | `ผลตรวจภาษาคน ไม่ใช่ภาษาต่างดาว`, `ตัวอย่างรายงาน`, the sample summary, `มีทีม Software Engineer คนไทยพร้อมเข้าไปแก้ให้จนจบ ไม่ใช่แค่ส่งรายการปัญหามาให้ปวดหัว` | Act 5 |
| Is my code safe? | `ลบโค้ดลูกค้าทิ้งทันทีหลังจบงาน`, badge `ลบโค้ดทิ้งทันที`, badge `รองรับมาตรฐาน PDPA` | Act 4, Act 6 |
| What does it cost? | `เช็กฟรีใน 1 วัน`, `สแกนรอบแรกฟรี`, CTA `สแกนโค้ดฟรีตอนนี้ (รับ Simple Report ใน 24 ชม.)` | Act 6 |
| Who is it for? | Not stated on the page (HANDOFF names Thai SME owners). OPEN: Q36 | n/a |

Requirements.
- Render each as a normal text node in a semantic element, not inside `display:none`, `<canvas>` or only in `aria-hidden` mockups.
- The statement must be complete without the animation: no part of it may exist only as a CSS pseudo-element.
- Do not add new sentences to the page to improve AI answers without founder approval.
  If approved, mark each as `DRAFT:` and put it in `copy.ts` with a `source: 'new'` flag so the copy test skips the "exists in index.html" check for it only.

### 9.3 `llms.txt` and `llms-full.txt`

Format follows llmstxt.org v2.1: an H1 (required), a blockquote summary, optional paragraphs, H2 sections with `- [name](url): notes` lists.
Both files are generated from `copy.ts` and `seo.ts` by static endpoints, served as `text/plain; charset=utf-8` (set in `_headers`), so they cannot drift from the page.
Facts allowed in them (everything else is `OPEN:`):

| Id | Fact | Source |
| --- | --- | --- |
| F1 | Name `YANT Project`, tagline `Audit & Hardening` | footer logo alt |
| F2 | Scans the security of apps built with AI | `meta.title` |
| F3 | Example problems found (3 listed in Act 2) | `act2.cards` |
| F4 | Flow: upload a `.zip` > isolated sandbox > Checkpoint 1 Deterministic Tools (gitleaks, Semgrep, Trivy) > Checkpoint 2 AI Deep Analysis (`Yant Inspector`: analyses business context and filters out false results) > PDF report | Act 4 |
| F5 | Sandbox claim `ตัดเน็ตขาออก 100%` | Act 4. Blocked by Q8 until reconciled. |
| F6 | Customer code is deleted immediately after the job | Act 4, badge |
| F7 | First scan is free. Simple Report in 24 hours. | Act 6 |
| F8 | PDPA badge | Act 6. Blocked by Q11. |
| F9 | Report shape: score out of 100, 3 risks to fix first, next step. The page shows a sample, labelled `ตัวอย่างรายงาน`. Sample numbers 38, 65, 94 are illustrative and must not be quoted as results. | Act 5 |
| F10 | Thai software engineers can fix issues through to completion | Act 5. Terms and price OPEN: Q13, Q35. |

Not in the export, so `OPEN:` and absent from the files until answered: paid tiers and prices (the page only says the first scan is free), what the Thai-engineer fix costs, supported stacks, maximum upload size, contact email and company details, how the report is delivered, retention of reports, data location, any mention of Basic/Full tiers (they exist in `README.md` but not on the page), Escape.tech statistics (Q3).

DRAFT skeleton (English lines are new text and need approval; Thai lines are existing strings by key):

```
# YANT Project
> DRAFT: YANT Project scans the code of apps built with AI coding tools for security problems and returns a plain-language report.
> {meta.title}
DRAFT: Upload a .zip. The first scan is free and the Simple Report arrives within 24 hours. {act6.badges.free} {act6.badges.delete}
## How the scan works
- Isolated sandbox: {act4.sandboxLabel}
- Checkpoint 1: {act4.cp1.title} ({act4.cp1.chips})
- Checkpoint 2: {act4.cp2.title} ({act4.cp2.chip}): {act4.cp2.desc}
- After the job: {act4.deleteLine}
## What the report looks like
- {act5.title}; sample, not real results.
## Page
- [YANT Project]({SITE_URL}/): single-page overview
## Optional
- [Full text]({SITE_URL}/llms-full.txt): all page copy in order
```

`llms-full.txt`: every Appendix A string of Acts 2-6 in reading order, with the mockup, code and sample-report numbers flagged `(illustrative)`.
Placeholders in brackets are excluded until sourced.
Plain-language check: no jargon beyond the tool names on the page.

### 9.4 Crawler policy (OPEN: Q25)

Business decision.
Options:

| Option | `robots.txt` | Effect |
| --- | --- | --- |
| 1. Open to all (no AI rules) | `User-agent: *` / `Allow: /` plus `Sitemap:` | Maximum answer-engine visibility. Content may also be used to train models. |
| 2. Search and user-initiated yes, training no (common middle) | Allow `OAI-SearchBot`, `ChatGPT-User`, `Claude-SearchBot`, `Claude-User`, `PerplexityBot`, `Perplexity-User`. Disallow `GPTBot`, `ClaudeBot`, `Google-Extended`. | Appears in ChatGPT search, Claude and Perplexity answers, opts out of training for those vendors. |
| 3. Block AI crawlers | Disallow the same tokens as option 2 plus the search tokens | Not visible in AI answers. Contradicts the AIEO goal. |

Facts that shape the choice (sources in Appendix B).
- OpenAI: `OAI-SearchBot` surfaces sites in ChatGPT search, `GPTBot` is for training, `ChatGPT-User` is user-initiated and "robots.txt rules may not apply". Settings are independent.
- Anthropic: `ClaudeBot` training, `Claude-User` user-requested fetches, `Claude-SearchBot` search quality.
  Blocking the last two may reduce visibility in answers.
- Perplexity: `PerplexityBot` for search results, `Perplexity-User` for user requests.
- Google: `Google-Extended` limits training and grounding for Gemini apps and certain products and does not affect Search inclusion.
  AI Overviews and AI Mode are controlled by the Search generative AI control in Search Console, and by `nosnippet`/`max-snippet`, not by `Google-Extended`.
- RFC 9309: a crawler that finds a group naming it ignores the `*` group.
  If shared rules are added later, repeat them in each named group.
- `robots.txt` is advisory.
  Cloudflare can also block or rewrite for AI crawlers on the zone: AI Crawl Control creates a WAF rule, and Bot Preference Sync can prepend managed `Disallow` blocks to `robots.txt` (its example list includes `ClaudeBot`, `GPTBot`, `Google-Extended`, `CCBot`, `Bytespider`, `Applebot-Extended`, `Amazonbot`, `meta-externalagent`).
  So the chosen policy must also be checked in the Cloudflare dashboard.
  OPEN: Q33 (who owns the zone settings).
- Default until decided: option 1 on production, `Disallow: /` on staging.

### 9.5 Consistency and sourcing rules

- JSON-LD, meta description, `llms.txt` and the page use the same strings from one source (`copy.ts`, `seo.ts`).
- Act 3: the source line `ที่มา: Escape.tech, The State of Security of Vibe Coded Apps · [SOURCE FOR 63%]` stays visible next to the numbers (in cine it sits in the same pinned frame, always visible).
  Each stat `<figure>` gets `aria-describedby` pointing at the source line.
  Option for static and phone, where the line is far below the first stat: repeat the same string under each panel in those modes only.
  OPEN: Q28 (design call; default is no repeat).
- Link the source: wrap `Escape.tech, The State of Security of Vibe Coded Apps` in a link only when the report URL is supplied.
  OPEN: Q39 (no URL in the export).
- Stats `5,600`, `2,000+`, `400+` stay attributed to Escape.tech and are not repeated in JSON-LD, meta tags or `llms.txt` until verified (Q3).
- `[63%]`, its caption and `[SOURCE FOR 63%]` stay as placeholders and never ship (release gate, step 26).
  OPEN: Q1, Q2.

---

## 10. Accessibility requirements

| Area | Requirement |
| --- | --- |
| Focus | `a:focus-visible, button:focus-visible, input:focus-visible { outline: 2px solid var(--color-laser-blue); outline-offset: 3px }`. `#3B82F6` contrast is 3.7 on white, 4.6 on navy, 4.9 on graphite, so it passes the 3:1 non-text minimum on every ground. Never `outline:none` without a replacement. |
| Labels | Header link: image alt `YANT Project`. Pill link text `สแกนฟรี`. Waitlist email and source inputs have visible `<label for>`. Submit is a real `<button type="submit">`. Live CTA is an `<a>`. |
| Decoration | All SVG icons, patterns, mockups, particles, glow, gauge are `aria-hidden="true"`. The gauge numbers `38/100`, `65/100`, `94/100` are real text (legend), the arcs are decoration. |
| Odometer | `<span class="y-sr">5,600</span>` plus `aria-hidden` wheels (reference). Keep. |
| Contrast | All text pairs in the reference meet 4.5:1 on their static ground (computed on 2026-12-16 for 37 pairs; the lowest are `#E5484D` stat text on `#111318` at 4.75 and `#94600A` on `#EEF2F8` at 4.75). Decorative text (`rgba(255,255,255,.09)` Act 2 back text, code line numbers, POS mono grey `#6B7689`) is exempt and `aria-hidden`. Playwright axe test enforces it. |
| Motion | Reduced motion gives the static layout. No flashing: the blink dots are 1.1s steps and are disabled under reduced motion. Nothing flashes more than 3 times per second. |
| Keyboard | Tab order: logo link, pill link, then (hydrated) email input, revealed source input, submit, `ติดต่อเรา`. Space/Enter on submit sends the form. |
| Live regions | Dropzone state text in `role="status"`. Progress bar `role="progressbar"`. |
| Language | `lang="th"` on `<html>`. English tool names inside Thai text need no extra `lang` (Latin script). |
| Zoom and reflow | No `maximum-scale`. At 200% zoom and 320px width nothing is clipped (the pinned stages are off below 760px). |
| Names | `<section aria-labelledby>`; headings in order H1, H2. Skip link not needed (2 links before main, landmarks present). |
| Target size | Pill link 44px high, CTA over 56px, as in the reference. |

---

## 11. Asset handling

| Asset | Source file | Used for | Handling |
| --- | --- | --- | --- |
| Logotype (navy) | `assets/yant-logotype.png` 900x567 | Header (height 50px, display width about 79px), Act 5 report card (height 30px) | `Logo` component via `astro:assets`, `densities={[1,2]}`, `format="webp"`, header image `priority` (eager, high fetch priority) |
| Lockup white | `assets/yant-lockup-white.png` 1200x872 | Footer (height 112px, width about 154px) | same, lazy |
| Logotype white | `assets/yant-logotype-white.png` | not used on the page | do not import |
| Lockup navy | `assets/yant-lockup.png` | not used on the page | do not import |
| Mark navy | `assets/yant-mark.png` 496x512 | JSON-LD logo only | copy to `public/brand/yant-mark.png` (stable URL) |
| Mark white | `assets/yant-mark-white.png` | app icon on navy tile | icon generation only |
| Verified badge | `assets/yant-badge.png` | web app only | not used |
| Originals | `assets/source-logos/*-original.png` (2048 px) | master for icon exports | build icons from `mark-original.png` (square) |

Favicon and icon set (DRAFT: variant to confirm, Q21).
`source/Logo.dc.html` shows two app-icon treatments: white mark on a navy tile, and navy mark on white.

| File | Size | Content |
| --- | --- | --- |
| `favicon.ico` | 16, 32, 48 | white mark on navy tile (legible on dark and light browser chrome) |
| `icon-192.png`, `icon-512.png` | 192, 512 | same, no baked rounded corners |
| `icon-maskable-512.png` | 512 | same, mark inside the central 80% safe zone |
| `apple-touch-icon.png` | 180 | same, opaque background (iOS rounds it) |
| `site.webmanifest` | n/a | `name: "YANT Project"`, `short_name: "YANT"`, `theme_color: "#0B1B3A"`, `background_color: "#FFFFFF"`, `lang: "th"`, `icons` as above |

Vector masters are still missing (Q6).
Everything above is raster and should be regenerated from SVG when delivered.
Keep generation in one script (`scripts/gen-icons.ts` using `sharp`, already a transitive dependency of Astro's image service) so a swap is a one-line change.
No `favicon.svg` until a vector exists.

---

## 12. Copy rule

- Every Thai string on the page is used exactly as in `index.html`.
  No translation, shortening or rewording, including `...`, `·`, `≠`, `…` and trailing spaces.
- All page copy lives in `src/content/copy.ts`, keyed by section.
  Components import it (or receive a slice).
  No Thai or English page string is typed in a `.astro` or `.tsx` file.
- Appendix A lists every string with its key.
  Nothing is to be retyped from memory: copy from `index.html`.
- Bracketed placeholders stay: `[63%]`, `[ของผู้ใช้ Vibe Coding ไม่ใช่นักพัฒนา จึงมองไม่เห็นภัยเงียบเหล่านี้]`, `[SOURCE FOR 63%]`, `mailto:[YOUR-EMAIL]`.
- New text (SEO description, `og:image:alt`, `llms.txt` English, service name) lives in `seo.ts`, marked `DRAFT:`.
  It is not page copy, so the "exists in index.html" test does not apply to it.
- Strings that exist in the code but not in the reference: waitlist form labels, submit, success and error messages are DRAFT in `copy.ts` (Q45).
  `notFound.title` is still `null` and blocks release (Q41).
  The release gate fails on `null`.
- The H1 is stored as groups of words (spaces between groups, none inside): `[["สร้าง","ระบบ","ด้วย"],["AI"],["เสร็จ","ใน"],["3"],["วัน..."]]`.
  Each word gets `--i` 0 to 7 in order (`data-i`).
- Code listings are stored as `{ n, text }`.
  The renderer prints `n` followed by two spaces.
  Leading spaces in `text` are kept (the listing uses `white-space:pre`).
- Enforcement: `tests/copy.test.ts` (15.2).

---

## 13. Cloudflare deployment

Docs relied on: Astro Cloudflare adapter and deploy guides, Cloudflare Workers Astro framework guide, Workers static assets headers, Workers limits (Appendix B).

### 13.1 `wrangler.jsonc`

```jsonc
{
  "name": "yant-site",
  "compatibility_date": "2026-12-01",   // <= newest date the locked workerd supports (D5)
  "assets": { "not_found_handling": "404-page" },
  // no "main": base page has no Worker code (D3)
  "env": { "staging": { "name": "yant-site-staging" } }
  // production only, when the domain exists (Q19):
  // "routes": [{ "pattern": "<DOMAIN>", "custom_domain": true }], "workers_dev": false
}
```

- Probe: with this file present, the adapter writes the effective config to `dist/client/wrangler.json` (`assets.directory` is `.`, relative to `dist/client`) and a `.wrangler/deploy/config.json` redirect.
  `wrangler deploy` (no flags) then uses `dist/client`.
  Do not write `assets.directory` yourself.
- Probe: `dist/client/.assetsignore` is generated (`wrangler.json`, `.dev.vars`).
- Environments (Astro 6+ rule, from the adapter docs): the environment is chosen at build time.
  Build once per environment: `CLOUDFLARE_ENV=staging astro build && wrangler deploy`.
  The probe did not test `env.staging`.
  Step 21 verifies it.
- `output: 'server'` with `prerender = true` on pages and static endpoints; `src/pages/api/waitlist.ts` is the only on-demand route (`prerender = false`).
  The adapter generates `dist/server/wrangler.json` with `main: "entry.mjs"`, `assets.directory: "../client"` and the D1 binding.
  Deploy with `wrangler deploy -c dist/server/wrangler.json`; build staging with `CLOUDFLARE_ENV=staging` so the generated config has the staging name and database.
  `_headers` still covers static assets; the API handler sets its own headers.

### 13.2 Commands (Bun)

```jsonc
// apps/site/package.json "scripts"
"dev": "astro dev",
"build": "astro build",
"preview": "astro preview",
"typecheck": "astro check",
"test": "bun test",
"test:e2e": "playwright test",
"release:check": "bun scripts/release-check.ts",
"deploy:staging": "CLOUDFLARE_ENV=staging DEPLOY_ENV=staging SITE_URL=$STAGING_URL PUBLIC_SITE_MODE=${PUBLIC_SITE_MODE:-smoke} astro build && wrangler deploy -c dist/server/wrangler.json",
"deploy:prod": "DEPLOY_ENV=production SITE_URL=$PROD_URL PUBLIC_SITE_MODE=${PUBLIC_SITE_MODE:-smoke} astro build && DEPLOY_ENV=production SITE_URL=$PROD_URL PUBLIC_SITE_MODE=${PUBLIC_SITE_MODE:-smoke} bun run release:check && wrangler deploy -c dist/server/wrangler.json",
"db:migrate:local": "wrangler d1 migrations apply WAITLIST_DB --local",
"db:migrate:remote": "wrangler d1 migrations apply WAITLIST_DB --remote",
"db:migrate:staging": "wrangler d1 migrations apply WAITLIST_DB --env staging --remote"
```

From the repo root: `bun install`, `bun --filter site dev`, `bun --filter site build`, `bun --filter site test`.
CI needs Node `>=22.23.4` on PATH (D2), `bunx playwright install --with-deps chromium`, and two secrets in the CI secret store only: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`.
Pin exact versions in the lockfile.
Verified on 2026-12-16: `astro 7.5.2`, `@astrojs/cloudflare 14.4.11`, `wrangler 4.174.0`, `@astrojs/preact 6.1.7`, `preact 11.3.0`, `@astrojs/sitemap 3.7.8`, `@astrojs/check 0.9.12`, `@fontsource/ibm-plex-sans-thai 5.3.1`, `@fontsource/jetbrains-mono 5.3.1`, `@playwright/test 1.66.0`, `lighthouse 13.8.0`.

### 13.3 Environments

| | Preview (staging) | Production |
| --- | --- | --- |
| Worker name | `yant-site-staging` | `yant-site` |
| URL | `*.workers.dev` (OPEN: Q38, account subdomain) | custom domain (OPEN: Q19) |
| `DEPLOY_ENV` | `staging` | `production` |
| Indexing | `robots.txt` `Disallow: /`, `<meta name="robots" content="noindex,nofollow">`, no `llms.txt` content | per section 8 and 9 |
| Site mode | `smoke` default (or `live` with `PUBLIC_APP_URL`) | `smoke` or `live` explicitly |
| D1 | `yant-wishlist-staging` | `yant-wishlist` |
| Deploy trigger | every merge to the main branch (and manual) | manual promote after the acceptance checklist (section 14) |
| After the domain is live | n/a | set `workers_dev:false` so the site has one URL (avoids duplicate content) |

### 13.4 Headers

`public/_headers` (Workers static assets).
The adapter prepends `/_astro/*  Cache-Control: public, max-age=31536000, immutable` (probe), which also covers `/_astro/fonts/*`.
Limits: 100 rules, 2000 characters per line.
`_headers` does not apply to Worker-generated responses.

```
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: DENY
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
  Cross-Origin-Opener-Policy: same-origin
  Content-Security-Policy: frame-ancestors 'none'

/robots.txt
  Content-Type: text/plain; charset=utf-8
/llms.txt
  Content-Type: text/plain; charset=utf-8
/llms-full.txt
  Content-Type: text/plain; charset=utf-8
/favicon.ico
  Cache-Control: public, max-age=86400
/og/*
  Cache-Control: public, max-age=86400
/brand/*
  Cache-Control: public, max-age=86400
```

- HSTS: `Strict-Transport-Security: max-age=31536000` on the custom domain only.
  `includeSubDomains` and `preload` would affect other subdomains (for example the API origin).
  OPEN: Q37.
- HTML stays on the default `public, max-age=0, must-revalidate` with ETag.
- Two `Content-Security-Policy` headers are fine: the header (frame-ancestors) and the Astro meta are enforced together.

CSP (Astro `security.csp`, emitted as `<meta http-equiv="content-security-policy">` in every page head).
In `astro.config.ts`:

```ts
security: { csp: {
  directives: [
    "default-src 'self'", "img-src 'self'", "font-src 'self'", "connect-src 'self'",
    "base-uri 'self'", "form-action 'self'", "object-src 'none'", "frame-src 'none'",
    "manifest-src 'self'"
  ],
  scriptDirective: { hashes: [modeSwitchHash] }   // sha256 of src/scripts/mode-switch.js, computed in config
} }
```

- Astro adds `script-src 'self' <hashes>` and `style-src 'self' <hashes>` for its bundled scripts, the island runtime and the font `<style>` blocks (probe output confirmed).
  Fonts are served from `'self'`, so `font-src 'self'` is all the fonts need.
- `connect-src` stays `'self'`; the waitlist posts to the same origin.
  If Turnstile is adopted: add `script-src https://challenges.cloudflare.com` and `frame-src https://challenges.cloudflare.com`.
  Each widening needs a one-line justification in the PR.
- The waitlist island must not import zod (zod v4 uses runtime code generation / `eval`, which `script-src 'self'` blocks).
`AGENTS.md` asks a human before widening network policy.
- `img-src 'self'` has no `data:`.
  Set `vite.build.assetsInlineLimit: 0` so no asset is inlined as a data URI.
Add `data:` only if a test proves it is needed.
- The CSP meta is not applied in `astro dev`.
  Test with `build` plus `preview`.
- `<script is:inline>` bodies are not hashed by Astro (GitHub issue 18915, closed as by design).
  The head script runs before the meta is parsed so it is not blocked, but we add its hash anyway so the policy stays correct if CSP later moves to a header.
  `tests/csp.test.ts` hashes the inline script in `dist/client/index.html` and asserts it is in `script-src`.
- No inline `style=""` (D7), no inline event handlers, no `eval`.

### 13.5 Environment variables

| Name | Where | Secret? | Purpose |
| --- | --- | --- | --- |
| `SITE_URL` | build | no | `site` in config, canonical, sitemap, JSON-LD. No default in production. |
| `DEPLOY_ENV` | build | no | `staging` or `production` (robots, noindex) |
| `CLOUDFLARE_ENV` | build | no | selects the Wrangler environment (13.1) |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | CI only | yes (token) | `wrangler deploy` |
| `PUBLIC_SITE_MODE` | build | no | `smoke` (default) or `live` |
| `PUBLIC_APP_URL` | build | no (public URL) | required when `PUBLIC_SITE_MODE=live`; must be `https` (localhost allowed for dev) |

No secret may reach client code.
`release-check.ts` greps `dist/` for the token names and for `.env` style values.

### 13.6 Custom domain

When the domain exists (Q19): add `routes` with `custom_domain: true` to the production block of `wrangler.jsonc`, set `SITE_URL`, deploy, then check canonical, sitemap, `robots.txt`, `llms.txt`, JSON-LD URLs all show the new host, then turn off `workers.dev`.
Cloudflare-side checks for AI crawlers: 9.4, Q33.

---

## 14. Acceptance criteria

Viewports: desktop 1440x900 (cine), phone 390x844 (lite), reduced motion at both (static).
Notation: `P(name, p)` means "scroll until the CSS animation called `name` on that element reports progress `p`" (read `el.getAnimations().find(a => a.animationName === name).effect.getComputedTiming().progress`, found by bisection on `scrollY`).
This keeps checks independent of layout numbers.
For `--a3`, `--a4`, `--a5` ranges, progress equals the position inside `contain 0-100%`.
"At rest" means the static base layout (no mode class).
Tolerance for numeric checks: 2px or 0.02 progress unless stated.

### 14.1 Global

| ID | Check |
| --- | --- |
| G1 | `<html lang="th">`. One `<h1>`. Five `<h2>` (Acts 2-6) in order. |
| G2 | Reduced motion at 1440 and 390: `<html>` has no `cine`/`lite` class, no element has a running scroll-timeline animation (`document.getAnimations()` has no entry with a `ScrollTimeline` or `ViewTimeline`), page is complete and readable. Same with JS disabled. |
| G3 | Zero horizontal scroll at 390 and 1440 (`scrollWidth <= clientWidth`) in every mode. |
| G4 | All Appendix A strings (except UI-state strings) appear in the built HTML text. No Thai or English string appears that is not in `copy.ts` or `seo.ts`. |
| G5 | No request to any other origin. No console errors. Zero `securitypolicyviolation` events, including after the waitlist island hydrates and submits. |
| G6 | Acts 1-5 height and pixels match the reference screenshots; Act 6 intentionally differs in smoke mode (waitlist card replaces the dropzone card). |
| G7 | The mode class is on `<html>` before first paint (check with a `MutationObserver` registered via `addInitScript`: no later class change, and CLS = 0 in a trace). |

### 14.2 Per act

**Header**
| ID | Mode | Expect |
| --- | --- | --- |
| H1 | all | Sticky, 64px, white 88% with blur. Logo links to `#top`. `สแกนฟรี` pill (44px high) links to `#act6`; after activating it, `#act6` top is at least 64px from the viewport top. |

**Act 1**
| ID | Mode | Expect |
| --- | --- | --- |
| A1-1 | static | H1 text equals `สร้างระบบด้วย AI เสร็จใน 3 วัน...`. Sub-line shows `...กดติดทุกปุ่ม ` plus red `แต่พร้อมให้แฮกเกอร์เจาะตั้งแต่วันแรก`. POS and stock mockups visible with `Ready to Launch` badges and green checks. `.y-hero-st` is not sticky. `.y-xm` transform is `translateY(-45%)` of its height. |
| A1-2 | cine, load + 100ms | All 8 `.y-w` have opacity below 1 (running). At load + 2.5s all are opacity 1 and the sub-line is opacity 1. Word i starts at `120 + 90*i` ms. |
| A1-3 | cine, scrollY 0 | Card is polished (no wireframe visible). Laser line at the top edge. Matches `desktop-film-frame-00.png`. |
| A1-4 | cine, scrollY 30 / 295 / 560 | Wipe progress 0 / about 0.5 / 1. At 560 the whole card is the wireframe (`.y-xm` transform identity). Laser opacity is 1 until 94% of its range and 0 at 580. |
| A1-5 | cine, scrollY 0-584 | `.y-hero-st` top stays 64px (pinned). At scrollY 700 it has scrolled away. |
| A1-6 | phone lite | H1 40px, sub-line 20px, one column, stock mockup under the POS card (`position:relative`, width 86%, right aligned). Wipe runs over scrollY 10-420, no pin. |

**Act 2**
| ID | Mode | Expect |
| --- | --- | --- |
| A2-1 | static | Graphite ground. Faint back text `กดแล้วใช้งานได้ ≠ ปลอดภัย` visible. Kicker `ACT 02`, H2 `ระเบิดเวลาหลังบ้าน`. Two code blocks with a red highlighted line each (blinking dots stop under reduced motion). Three alert cards `01`-`03`, all opacity 1. |
| A2-2 | cine | `P(yBack, 0)` back text translateX 6%; `P(yBack, 1)` translateX -40%. |
| A2-3 | cine | `P(yZoom, 0)` code layer scale 1.25 and opacity .3; `P(yZoom, 1)` scale 1 and opacity 1. |
| A2-4 | cine | `P(yJmp, 1)` for each of the 3 cards: opacity 1, transform none (cards are never left faded). `P(yJmp, 0.7)` opacity 1 with the small overshoot (translateY about -8px, scale 1.01). |
| A2-5 | cine | `P(yFront, 0)` translateY 200px, `P(yFront, 1)` translateY -200px; `P(yMid, 0)` 80px, `P(yMid, 1)` -80px. |
| A2-6 | phone lite | Back text 88px, drifting (`yBack`). Code blocks and cards fade up with `yRise` (`P(yRise, 1)` opacity 1). One column. Code blocks scroll horizontally inside their box, the page does not. |

**Act 3**
| ID | Mode | Expect |
| --- | --- | --- |
| A3-1 | static | 2x2 grid of panels (1 column on phone): `5,600`, `2,000+` red, `400+` amber, ring at 63% with `[63%]`. Source line below the grid. Odometer shows `5,600` (screen reader text `5,600`). |
| A3-2 | cine | `.y-pin3` is 3600px tall. The sticky frame stays pinned from `P(yTrack,0)` to `P(yTrack,1)`. Source line `ที่มา: Escape.tech, ... · [SOURCE FOR 63%]` is visible at every progress. |
| A3-3 | cine | `P(yOdo,0)` wheels read `0,000`; `P(yOdo,1)` reads `5,600` (wheel offsets 15, 16, 10, 10 em). |
| A3-4 | cine | `P(yTrack, 0.14)` panel 1 centered (translateX 0). `P(yTrack, 0.30)` panel 2 centered (-25%). `P(yTrack, 0.60)` panel 3 (-50%). `P(yTrack, 0.90)` panel 4 (-75%). Holds at 0.30-0.44, 0.60-0.74, 0.90-1. |
| A3-5 | cine | `P(ySlam, 0)` `2,000+` scale 1.9 opacity .15. `P(ySlam, 1)` scale 1 opacity 1 (this is at track progress 0.30). |
| A3-6 | cine | `P(yPopN, 0)` `400+` scale .4. `P(yPopN, 0.7)` scale about 1.08. `P(yPopN, 1)` scale 1 (track progress 0.60). |
| A3-7 | cine | `P(yRing, 0)` ring dashoffset 63 (empty). `P(yRing, 1)` dashoffset 0 (63% drawn). Track is on panel 4 by progress 0.90. |
| A3-8 | phone lite | Panels stack, `.y-num` 76px, each panel fades up (`yRise`). Ring and odometer are final (not animated). |

**Act 4**
| ID | Mode | Expect |
| --- | --- | --- |
| A4-1 | static | Navy ground with yant pattern. H2 `ตรวจโค้ด 2 ขั้น ในระบบปิดที่ไม่มีอะไรหลุดออก`. Sandbox frame with lock icon and `Isolated Sandbox - ตัดเน็ตขาออก 100%`. Beam track with dot at the right end. Zip card, Checkpoint 1 (3 chips) and Checkpoint 2 (`Yant Inspector` chip and description) with blue glow borders, PDF card, delete line `ลบโค้ดลูกค้าทิ้งทันทีหลังจบงาน`. No particles. |
| A4-2 | cine | `.y-pin4` is 3200px tall, content pinned over the whole progress range. |
| A4-3 | cine | `--a4` 0%: zip at `translateY(-200px)` opacity 0; beam at 16.6% of the track; chips opacity 0; PDF opacity 0; delete line opacity .35. At 12%: zip placed (opacity 1, transform none). |
| A4-4 | cine | Beam x: 12% -> 16.6%, 40% -> 50%, 64% -> 83.3%, 80% -> 100% (hold to 100%). Fill scaleX equals the same sequence (.166, .5, .833, 1). |
| A4-5 | cine | Chips: `gitleaks` complete at 38%, `Semgrep` at 41%, `Trivy` at 44% (each scale 1, opacity 1). Glow `.y-g1` opacity 1 at 40%. `Yant Inspector` complete at 68%. Glow `.y-g2` opacity 1 at 64%. |
| A4-6 | cine | PDF complete (opacity 1, transform none) at 82%. |
| A4-7 | cine | At 84-96% zip, frame fade to 0 (zip `scale(.7)`, frame `scale(1.04)`). Particles visible between 84 and 100% and opacity 0 again at 100%. Delete line opacity 1 at 94%. Matches `desktop-film-frame-06.png` region (zip, checkpoints, PDF, dim delete line). |
| A4-8 | phone | Single column. Beam track hidden (`display:none`). Steps fade up (`yRise`). PDF and delete line visible, no particles. |

**Act 5**
| ID | Mode | Expect |
| --- | --- | --- |
| A5-1 | static | Ground `#EEF2F8`. H2 `ผลตรวจภาษาคน ไม่ใช่ภาษาต่างดาว`. Legend `38/100` red, `65/100` amber, `94/100` green. Report card labelled `ตัวอย่างรายงาน` flat, gauge shows red `38/100` with the needle at -21.6deg. Three risks with `สูงมาก`/`สูง` chips. Next-step bar. Caption `มีทีม Software Engineer คนไทยพร้อมเข้าไปแก้ให้จนจบ ไม่ใช่แค่ส่งรายการปัญหามาให้ปวดหัว` visible. |
| A5-2 | cine | `.y-pin5` 2800px. `P(yTilt, 0)` card `rotateX(58deg) scale(.74) translateY(60px)`. `P(yTilt, 1)` flat (this is at `--a5` 28%). |
| A5-3 | cine | Gauge on `--a5` contain progress q (0-1) over the range 32-84%: red arc and `38/100` opaque for the first 25% of the gauge range, crossfade to amber by 35%, amber and `65/100` until 62%, crossfade to green at 72%, green and `94/100` to the end. Needle: -21.6deg to 20%, 27deg for 35-58%, 79.2deg from 75%. Arc, number and needle agree at every q. |
| A5-4 | cine | Caption opacity 0 until `--a5` 80%, 1 at 92% (`translateY(24px)` to none). It appears after the gauge is green. |
| A5-5 | phone lite | One column. Card padding 24px. Card and caption fade up. Gauge in its static state (38 red). |

**Act 6**
| ID | Mode | Expect |
| --- | --- | --- |
| A6-1 | static, smoke | White ground with pattern. H2 `เช็กฟรีใน 1 วัน`. Waitlist card (28px radius, 640px max width) with email label, input and submit button; no dropzone. Three badges `สแกนรอบแรกฟรี`, `รองรับมาตรฐาน PDPA`, `ลบโค้ดทิ้งทันที`. |
| A6-1L | static, live | No waitlist and no dropzone. Single CTA anchor with label `สแกนโค้ดฟรีตอนนี้ (รับ Simple Report ใน 24 ชม.)`, glow ring, `href` = `PUBLIC_APP_URL`, `target="_blank"`, `rel="noopener noreferrer"`. |
| A6-2 | cine | `P(ySpring, 0)` translateY 90px, scale .94, opacity .2; `P(ySpring, 1)` none, opacity 1. Badges: `P(yRise, 1)` opacity 1 at cover 18% / 24% / 30% in order. Glow rotates 360deg every 3.6s. |
| A6-3 | all, hydrated, smoke | Source field hidden initially. Enter a valid email: source field appears. Submit posts JSON `{ email, source, website }` to `/api/waitlist`. Success replaces the card with `role="status"` and `act6.waitlist.success`. |
| A6-4 | all, hydrated, smoke | 429 / `RATE_LIMITED` shows the rate-limit message in `role="alert"`; network or 500 shows the generic error message. Button is disabled while submitting. |
| A6-5 | all, smoke | Before hydration the SSR markup equals the hydrated idle form (no layout shift). Island JS loads only after the section is within 200px of the viewport (network log). |

**Footer**
| ID | Mode | Expect |
| --- | --- | --- |
| F1 | all | Navy ground. White lockup (height 112px). `ติดต่อเรา` link. Source line (13px mono). The mailto stays `mailto:[YOUR-EMAIL]` until Q4 (release gate blocks launch). |

### 14.3 SEO and AIEO

| ID | Check |
| --- | --- |
| S1 | Lighthouse (mobile) on staging: SEO 100, Accessibility at least 95, Best Practices at least 95, Performance at least 90 (target). |
| S2 | JSON-LD in the built HTML parses, contains exactly `Organization`, `WebSite`, `Service`, every string is in `copy.ts` or `seo.ts`, no `FAQPage`, no number from Act 3. Rich Results Test and validator.schema.org report no errors on staging. |
| S3 | `/llms.txt` returns 200 `text/plain; charset=utf-8`, starts with `# YANT Project`, every sentence maps to fact ids F1-F10, no `OPEN:` text remains in production. `/llms-full.txt` (if built) returns 200. |
| S4 | `/sitemap-index.xml` and `/sitemap-0.xml` return 200 with the production host only. `/robots.txt` returns 200, includes the `Sitemap:` line, matches the chosen option (Q25). Staging serves `Disallow: /` and `noindex`. |
| S5 | `<title>`, description, canonical, OG and Twitter tags present and equal across tags. OG image returns 200, 1200x630, under 1 MB. Favicon, `apple-touch-icon`, manifest icons return 200. |
| S6 | `/does-not-exist` returns 404 with the custom 404 page. |
| S7 | Act 3 source line is in the DOM next to the stats and each stat figure has `aria-describedby` to it. No bracket placeholder remains in production HTML. |
| S8 | Fetching `{SITE_URL}/` with `curl` and searching the text finds every quotable statement in 9.2 as plain text. |
| S9 | Core Web Vitals lab targets in 8.7 met on three Lighthouse runs (median). |

---

## 15. Test plan

### 15.1 Tools

| Tool | Use |
| --- | --- |
| `bun test` | Unit tests in `apps/site/tests/` (no browser, no network, no Docker; this satisfies `AGENTS.md`). |
| `@playwright/test` | E2E and visual in `apps/site/e2e/*.pw.ts`. `testMatch: '**/*.pw.ts'` so `bun test` never runs them. Chromium for motion. WebKit and Firefox for static-fallback smoke only (the mode class is chosen by feature detection, so do not branch on browser name). |
| `pixelmatch` + `pngjs` | Compare screenshots with the PNG files in `yant-landing/screenshots/`. |
| `@axe-core/playwright` | Accessibility scan. |
| `lighthouse` (CLI) | SEO, a11y, performance, best practices. |
| Biome, `astro check`, dependency-cruiser | Root `lint`, `typecheck`, `deps:check`. |

### 15.2 Unit tests (`bun test`)

| Test | Asserts |
| --- | --- |
| `copy.test.ts` direction 1 | Parse `yant-landing/index.html` (`HTMLRewriter` or `parse5`, body only, skip `<script>` and `<style>`), collect text nodes, `alt` values and `href`s. Every string in `copy.ts` (except keys flagged `source:'new'`) is found in that set, character for character. Placeholders `[63%]`, `[SOURCE FOR 63%]`, `mailto:[YOUR-EMAIL]` included. |
| `copy.test.ts` direction 2 | Every text node and alt in the built `dist/client/index.html` is in `copy.ts`, `seo.ts` or a small allowlist (odometer digit strips, line numbers). Nothing typed outside the copy file. |
| `copy.test.ts` inventory | The set of strings in the reference minus the allowlist equals the set of strings in `copy.ts`. Catches a string that was never moved. |
| `tokens.test.ts` | `styles/tokens.json` is byte-identical to the design file. Every token has a CSS var. Every hex in the reference is in `tokens*.json`. No raw hex under `src/` outside `tokens.css`. `760` literals agree. Phone-size and pin-height tokens equal their CSS use. |
| `keyframes.test.ts` | The built CSS contains all 35 keyframe names from the reference, and every `animation-range` and timeline literal from the table in 5.2 (string match against the extracted reference rules). |
| `jsonld.test.ts` | Section 8.6 rules (required types, string provenance, no forbidden types). |
| `csp.test.ts` | The inline mode script's sha256 is in the built CSP meta `script-src`. No `style=` attribute and no inline event handler in `dist/client/index.html`. CSP has `default-src`, no `unsafe-inline`, no `unsafe-eval`. |
| `headers.test.ts` | `_headers` parses, at most 100 rules, no line over 2000 characters, contains the headers in 13.4. |
| `robots.test.ts` | Per `DEPLOY_ENV` output (staging `Disallow: /`; production per Q25) and the `Sitemap:` line host equals `SITE_URL`. |
| `llms.test.ts` | Each line maps to a fact id; no string outside `copy.ts`/`seo.ts`. |
| `waitlist.test.ts` | Handler table: normalization, optional source, duplicate upsert, invalid email/source, malformed JSON, content type, size limit, method, honeypot, missing binding/DB error, 10 per 10 min per IP rate limit with window reset, response headers. Contract schema normalization. |
| `site-mode.test.ts` | Default smoke, live requires valid https `PUBLIC_APP_URL`, localhost allowed, unknown mode fails build, live build renders anchor. |
| `release-check.test.ts` | Gate fails (non-zero) on each of: bracket placeholder, `null` copy key, simulated marker, missing `SITE_URL`, secret-like token in `dist/`, invalid/missing site mode config. Passes on a clean fixture. |

### 15.3 Playwright projects

| Project | Config |
| --- | --- |
| `desktop-cine` | Chromium, 1440x900 |
| `phone-lite` | Chromium, 390x844 |
| `desktop-reduced`, `phone-reduced` | same viewports, `reducedMotion: 'reduce'` |
| `no-js` | 1440x900, `javaScriptEnabled: false` |
| `webkit-smoke`, `firefox-smoke` | 1440x900 and 390x844, static checks only |

Fixtures: serve `apps/site/dist/client` with `e2e/serve.ts` (Playwright webServer) for static/mocked UI tests; the Worker API is verified separately with `wrangler dev -c dist/server/wrangler.json --persist-to .wrangler/state` against local D1.
The reference is served from `yant-landing/` by a static server.
Block external hosts in both (`page.route`) so fonts and timing are deterministic: route the reference's Google Fonts requests to the same Fontsource files the build uses.

### 15.4 Visual checks against `screenshots/`

| Check | Method | Threshold (starting values, tune for tooling noise only, never to hide a design difference) |
| --- | --- | --- |
| Static 1440 Acts 1-5 vs `desktop-1440-static.png` | `desktop-reduced`, full-page screenshot cropped 16px above `#act6`, pixelmatch `threshold 0.1` | at most 0.5% of pixels differ |
| Static 390 Acts 1-5 vs `phone-390-static.png` | `phone-reduced` | same |
| Film frames vs `desktop-film-frame-00,01,02,04,05,06,07,09.png` | `desktop-cine`, 1440x900 viewport screenshot at the mapped scroll offset; frames whose viewport overlaps Act 6 are skipped (intentional change) | at most 1.5% differ (compositing at fractional progress) |
| Reference vs build at the same offsets (optional layer) | both pages, same `P(name,p)` positions | at most 1% differ |

The export does not say which scroll offset each film frame was taken at, and frames `03` and `08` are missing (OPEN: Q43).
Step 23 derives the mapping once: scan scrollY in the reference with a coarse-then-fine search for the offset with the lowest pixel diff per frame, store the result in `e2e/baseline/film-frames.json`, and review the pairs by eye.

### 15.5 Scroll-position and behaviour tests

- One spec per act implementing the rows of 14.2 with `P(name, p)`.
  Also assert computed `transform`/`opacity`, not only screenshots.
- Pin tests: `getBoundingClientRect().top` of each `.y-st` is constant at 64 across the pin, and each pin wrapper's height equals its token (3600, 3200, 2800).
- Mode tests: load with each viewport and reduced-motion setting, assert the `<html>` class; resize across 760px and assert the class flips without reload; toggle `emulateMedia({reducedMotion})` and assert the class clears.
- Waitlist tests (`desktop-cine` and `phone-lite`, API route mocked): source reveals after email; submit sends JSON; success replaces the card; 429 shows the rate-limit message; keyboard path reaches email, source and submit; no CSP violations. Island chunk requested only after scrolling near Act 6.
- Live mode verified by a separate build (or `site-mode` test) for anchor href, `target="_blank"` and absence of the waitlist.
- Network: only same-origin requests; island chunk requested only after scrolling near Act 6.
- Console: no errors or warnings.

### 15.6 Structured data validation

1. `bun test jsonld.test.ts` on the build (offline, authoritative gate).
2. Staging, manual: Google Rich Results Test and validator.schema.org on the public staging URL.
   Attach results to the PR.
3. `schema-dts` types compile the JSON-LD builder (catches typos in property names).

### 15.7 Lighthouse and vitals

- `lighthouse` against `astro preview` on mobile and desktop presets, 3 runs, median, in CI.
  Fails the job under the S1 thresholds.
- Collect LCP, CLS, TBT, transfer sizes and compare with 8.7 budgets.
  Record the LCP element.
  Step 25 stores the first baseline in `docs/specs/site-metrics.md` (new file, numbers only).

### 15.8 Manual checks (cannot be automated)

- Real iPhone Safari and Android Chrome pass at 390px: scroll feel, address-bar resize, file picker, dropzone.
- Social previews (Facebook debugger, X validator, LINE) on staging.
- Screen reader pass (VoiceOver Thai voice) over H1, Act 2 cards, Act 3 source, dropzone states.
- Cloudflare dashboard: AI crawler and Bot settings match Q25 and Q33.

---

## 16. Ordered build steps

Each step is one commit (Conventional Commits, scope `site`).
Order matters: copy and tokens first, static layout before motion, motion one act at a time, upload last.
`bun run lint`, `typecheck`, `test`, `deps:check` must pass at every step (`AGENTS.md`).
`test:golden` is not affected (the site does not touch scanners, core, rules or the sandbox image).

| # | Commit subject | Work | Done-check |
| --- | --- | --- | --- |
| 1 | `chore(site): scaffold astro workspace` | Add root workspace `package.json` only if missing (Q31). Create `apps/site` with D1-D5, D8, `.node-version`, scripts of 13.2, TS strict, `astro check`. Pin versions. Blank `index.astro`. | `bun install`; `bun --filter site build` succeeds; output has `dist/client/index.html`; `bun --filter site typecheck` passes; `deps:check` passes. |
| 2 | `feat(site): add design tokens and fonts` | `tokens.json` copy, `tokens.extra.json` (42 hexes), `gen-tokens.ts`, `tokens.css`, `base.css`. Astro Fonts config (2 families, weights 400/500/600/700 and 400/500/700, subsets `thai`,`latin`, Fontsource). | `tokens.test.ts` green. Built HTML has no request to `fonts.googleapis.com`. Font files under `/_astro/fonts/`. |
| 3 | `feat(site): add copy file and reference parity test` | Write `copy.ts` from Appendix A (copy from `index.html`, do not type), `seo.ts` stub. `copy.test.ts` directions 1 and 3. | `bun test copy.test.ts` green. A deliberately altered string fails it (check, then revert). |
| 4 | `feat(site): add base layout and mode switch` | `BaseLayout` (lang, head, Font preload, inline mode script with config hash, `#yRoot`, `<main>`), CSP config, `_headers`, wrangler config (13.1). | `csp.test.ts`, `headers.test.ts` green. Playwright: mode class correct for 4 viewport/motion combos and set before first paint (G7). |
| 5 | `feat(site): add shared pieces and logos` | `Ck`, `Logo`, `Odometer`, `Gauge` shells, `base.css` utilities (`.y-wrap`, `.y-sec`, `.y-sr`, focus ring, `[hidden]`, blink and rise keyframes), copy logo PNGs into `src/assets`. | Visual: component gallery page (dev only, not built) matches reference fragments. |
| 6 | `feat(site): add header and footer` | `Header`, `Footer` with static CSS. | H1 and F1 pass in static. Logo alt strings per 8.4. |
| 7 | `feat(site): add act 1 static layout` | `Act1Hero` markup and CSS, no motion. Inline styles become classes. | A1-1 passes. Crop of Act 1 diffs under 0.5% vs `desktop-1440-static.png` region. |
| 8 | `feat(site): add act 1 motion` | `yJump`, `yFade`, X-ray, hero pin (cine and lite). | A1-2 to A1-6 pass. `desktop-film-frame-00.png` match. |
| 9 | `feat(site): add act 2` | Markup, CSS, `yBack`, `yZoom`, `yMid`, `yFront`, `yJmp`, lite rise. | A2-1 to A2-6 pass. |
| 10 | `feat(site): add act 3 static layout` | Panels, grid, odometer markup, ring, source line, `aria-describedby`. | A3-1 and S7 pass (static, phone). |
| 11 | `feat(site): add act 3 motion` | Pin `--a3`, `yTrack`, `yOdo`, `ySlam`, `yPopN`, `yRing`. | A3-2 to A3-8 pass. |
| 12 | `feat(site): add act 4 static layout` | Pattern, frame, beam track, steps, chips, PDF, delete line, particles (hidden). | A4-1 passes. |
| 13 | `feat(site): add act 4 motion` | Pin `--a4` and all `--a4` scenes of 5.2. | A4-2 to A4-8 pass. `desktop-film-frame-06.png` match. |
| 14 | `feat(site): add act 5 static layout` | Legend, report card, gauge, caption. | A5-1 passes. |
| 15 | `feat(site): add act 5 motion` | Pin `--a5`, `yTilt`, gauge, needle, caption. | A5-2 to A5-5 pass. |
| 16 | `feat(site): add act 6 shell` | Heading, pattern, SSR Act 6 content, badges, `ySpring`, badge rise. | A6-1/A6-2/A6-7 pass with JS off. |
| 17 | `feat(site): add waitlist island` | Revision 2: `Waitlist.tsx`, D1 migration, contracts, API route, smoke/live modes. Replaces the dropped dropzone step. | A6-1, A6-3 to A6-6 pass. `waitlist.test.ts` and `site-mode.test.ts` green. No CSP violation. |
| 18 | `feat(site): finish phone and reduced-motion layout` | Merge the 760px block of section 6, verify cascade order, reduced-motion rules. | Phone acceptance rows of every act pass. G2, G3, G6 pass. Static full-page diffs under threshold. |
| 19 | `feat(site): add seo head and icons` | `SeoHead`, title/description/canonical/OG/Twitter, robots meta by env, icon set, manifest, `gen-icons.ts`, placeholder share image (flat navy, flagged DRAFT). | S5 passes (OG image may be the placeholder, flagged). |
| 20 | `feat(site): add structured data` | `jsonld.ts`, `JsonLd.astro`. | `jsonld.test.ts` green. |
| 21 | `feat(site): add robots, sitemap, llms and 404` | `robots.txt.ts`, sitemap integration, `llms.txt.ts` (+ full), `404.astro`. First staging deploy (13.1-13.3), verify `env.staging`. | S3, S4, S6 pass on staging. `deploy:staging` works. |
| 22 | `test(site): add playwright harness` | Config, projects, static servers, axe, CSP-violation listener, network guard. | `bun --filter site test:e2e` runs the global G rows green. |
| 23 | `test(site): add visual baselines` | Static full-page compare, film-frame mapping (`film-frames.json`), `P(name,p)` helper. | 15.4 checks green. Mapping reviewed by a human. |
| 24 | `test(site): add accessibility and keyboard checks` | axe on all modes, keyboard path, focus ring, reduced motion. | Zero axe violations. Section 10 rows verified. |
| 25 | `test(site): add lighthouse and metrics baseline` | Lighthouse CI job, budgets, `site-metrics.md`. | S1 and S9 pass or each miss has a written note. |
| 26 | `feat(site): add release gate` | `release-check.ts` and its test (15.2). Wire into `deploy:prod` and CI. | Gate fails on today's placeholders and passes on a fixture. |
| 27 | `feat(site): wire two-mode CTA and waitlist` | Revision 2, executed: smoke waitlist on D1 (`POST /api/waitlist`), live CTA link with `PUBLIC_APP_URL`, contract in `packages/contracts`, site-mode validation, D1 databases + migration. | Contract + handler tests pass. Live build fails without `PUBLIC_APP_URL`. Real local Worker endpoint returns 200 and writes D1. |
| 28 | `chore(site): production domain and launch` | BLOCKED until Q1-Q4, Q8-Q13, Q19, Q25, Q44, Q45 closed. Set `SITE_URL`, `PUBLIC_SITE_MODE` (smoke or live), `PUBLIC_APP_URL` for live, route, `workers_dev:false`, Cloudflare bot settings. | Section 14 checklist all green on production. Social previews and Rich Results checked. |

---

## 17. Open questions

Copied from HANDOFF section 7 (rows to Q1-Q7 and Q14, the design decision paragraph to Q18) and its section 6 note (Q22).
Everything else is added by this spec.
Owner column: F founder, D design, E engineering, L legal, O ops.

| # | Item | Needed by | Owner | Blocks |
| --- | --- | --- | --- | --- |
| OPEN: Q1 | `[63%]` and the caption `[ของผู้ใช้ Vibe Coding ไม่ใช่นักพัฒนา จึงมองไม่เห็นภัยเงียบเหล่านี้]` (Act 3, stat 4). Brackets mean unconfirmed. Needs a real figure and a real sentence. | launch | F | 28 |
| OPEN: Q2 | `[SOURCE FOR 63%]` (Act 3 source line and footer). Needs the citation. | launch | F | 28 |
| OPEN: Q3 | `5,600`, `2,000+`, `400+` are attributed to Escape.tech, "The State of Security of Vibe Coded Apps". Verify each number against the report. | launch | F | 28 |
| OPEN: Q4 | `mailto:[YOUR-EMAIL]` in the footer `ติดต่อเรา`. Real contact needed. Also decides JSON-LD `contactPoint` (Q34). | launch | F | 28 |
| OPEN: Q5 | Sample report content (Act 5) is illustrative and labelled `ตัวอย่างรายงาน`. Confirm it may ship as is, and that `llms.txt` may call it a sample. | launch | F | 28 |
| OPEN: Q6 | Vector (SVG) logo masters. Raster PNGs are used until then. | before launch | D | icons, OG |
| OPEN: Q7 | Act 4 Checkpoint 2 title is still `AI Deep Analysis` (only the chip became `Yant Inspector`). Does the title drop "AI" too? | before launch | F | 12 |
| OPEN: Q8 | Claim `Isolated Sandbox - ตัดเน็ตขาออก 100%` (cut outbound internet 100%) versus the architecture, where a stage may get an allowlisted network (`registry`, `osv`, `anthropic`; `README.md` lists OSV-Scanner and an LLM summary in Basic). `AGENTS.md` rule 9 says claims must match what the product does. | launch | F, E | 28 |
| OPEN: Q9 | Act 4 names gitleaks, Semgrep, Trivy. `README.md` lists gitleaks, OSV-Scanner, Semgrep and config checks for Basic and does not list Trivy. Which tools may the page name? | launch | E | 28 |
| OPEN: Q10 | Which product tier is the free scan (the `README.md` Basic output is "score, counts by category, top 3 issues", close to "Simple Report")? Does Basic include the "AI Deep Analysis" step shown in Act 4 (README: one LLM summary in Basic, five passes in Full)? | launch | F, E | 28 |
| OPEN: Q11 | Badge `รองรับมาตรฐาน PDPA` is a compliance claim with no basis in the repo. Needs legal sign-off. | launch | L | 28 |
| OPEN: Q12 | `รับ Simple Report ใน 24 ชม.` and `เช็กฟรีใน 1 วัน` are a service-level promise. Can ops meet it? | launch | O | 28 |
| OPEN: Q13 | Act 5 caption promises Thai Software Engineers who fix issues to completion. Is that a real, staffed, priced service? Terms are not on the page (no pricing section allowed). | launch | F | 28 |
| CLOSED: Q14 | Revised: the landing page accepts no uploads. Live mode links to the app; smoke mode is a waitlist on D1. | n/a | F, E | n/a |
| CLOSED: Q15 | Revised: DRAFT waitlist success/error copy is in `copy.ts` (`act6.waitlist.*`); approval tracked in Q45. | n/a | D, F | n/a |
| OPEN: Q16 | No-JS behaviour of the waitlist form. The SSR form is present but a native submit posts form-encoded data and gets 415. Decide if a plain-form fallback is wanted. | after launch | E | none |
| OPEN: Q17 | How does the user receive the report and how is the job tied to them in the app? The landing page no longer collects a delivery address. | in app | F, D | none |
| OPEN: Q18 | Design decision to confirm: the X-ray wipe shows the area the laser already passed as wireframe (card starts polished), opposite of the original brief wording. | before launch | F | none |
| OPEN: Q19 | Production domain and canonical host. | step 28 | F | 19, 28 |
| OPEN: Q20 | Approve `<title>` (exact reference string) and the DRAFT meta description in 8.1. | before launch | F | 19 |
| OPEN: Q21 | Create the 1200x630 share image (8.3); choose icon variant (navy tile or white tile). | before launch | D | 19 |
| OPEN: Q22 | HANDOFF section 6: should screen readers get the faint Act 2 sentence `กดแล้วใช้งานได้ ≠ ปลอดภัย`? It is not repeated elsewhere. Default: DOM text, `aria-hidden`. | step 9 | D | none |
| OPEN: Q23 | Analytics and error monitoring: none in the export. HANDOFF section 8 mentions analytics informing a JS fallback. If added, CSP and a consent notice change. | before launch | F | none |
| OPEN: Q24 | Privacy notice, terms and consent. The site now stores waitlist emails/source in D1; no consent checkbox or privacy link yet. Add before marketing email or launch. | launch | L, F | 28 |
| OPEN: Q25 | AI crawler policy (9.4 option 1, 2 or 3). | step 21 | F | 21, 28 |
| OPEN: Q26 | Optional JS fallback for browsers without scroll-driven animations (HANDOFF section 8). Not built. | after launch data | E | none |
| OPEN: Q27 | Move to `@astrojs/cloudflare` 15 and the `cf` CLI later. `cf` does not support Bun today. Re-check when it does. | later | E | none |
| OPEN: Q28 | Act 3 source line "near the number" on static and phone (repeat the string under each panel in those modes, or keep one line). Design call. | step 10 | D | none |
| OPEN: Q29 | Approved design hides some copy until its animation reaches it (tool chips until Act 4 progress 30%, Act 5 caption until 80%). The brief says key copy is never hidden by an unfinished animation. Confirm the exceptions. | before launch | D | none |
| OPEN: Q30 | Obsolete after revision 2 (no dropzone progress bar). | n/a | D | none |
| OPEN: Q31 | Repo has no root workspace yet (`package.json`, Biome config, root scripts, dependency-cruiser config). Who creates them? | step 1 | E | 1 |
| OPEN: Q32 | `yant-landing/` is 16 MB. Keep in the repo, in Git LFS, or move to `docs/design/`? Paths in tests change if moved. | step 3 | E | none |
| OPEN: Q33 | Who owns Cloudflare zone settings for AI crawlers (AI Crawl Control, Bot Preference Sync, WAF rules), which can override `robots.txt`? | step 28 | O | 28 |
| OPEN: Q34 | JSON-LD extras not in the export: `contactPoint`/`email`, `sameAs`, `areaServed`, `offers`. All omitted until facts exist. | before launch | F | none |
| OPEN: Q35 | What is free versus paid? The page only says the first scan is free. Prices, paid tiers and the engineer-fix terms are absent. Needed for `llms.txt` and any `Offer`. | before launch | F | none |
| OPEN: Q36 | The page never states in one sentence who YANT Project is for or what it is (title only). Add a visible sentence? If yes it is `DRAFT:` copy. | before launch | F | none |
| OPEN: Q37 | HSTS scope: `includeSubDomains` and `preload` affect other subdomains (API). | step 21 | E | none |
| OPEN: Q38 | Cloudflare account and `workers.dev` subdomain for staging. | step 21 | E | 21 |
| OPEN: Q39 | URL of the Escape.tech report, to link the source text. | before launch | F | none |
| CLOSED: Q40 | Revised: honeypot + strict JSON validation + 4096-byte body cap + 10 per 10 min per hashed IP via D1. Turnstile deferred. | n/a | E | n/a |
| OPEN: Q41 | Copy for the 404 page (not in the design). | step 21 | D | 21 |
| OPEN: Q43 | The export does not say at which scroll offsets the film frames were taken, and frames `03` and `08` are missing. Step 23 derives the mapping, a human confirms it. | step 23 | D | 23 |
| OPEN: Q42 | If measured LCP is above target because H1 words start at opacity 0 for about 1.5 s, is a motion change acceptable? Default: no change. | step 25 | D | none |
| OPEN: Q44 | Production app URL for live mode (`PUBLIC_APP_URL`). Must be https. | launch | F | 28 |
| OPEN: Q45 | Approve or replace the DRAFT Thai waitlist copy (`act6.waitlist.*`). | before launch | D, F | 28 |

Count: 41 open questions (Q14, Q15, Q40 closed by revision 2; Q30 obsolete; Q44 and Q45 added).

---

## Appendix A. Copy inventory (`src/content/copy.ts`)

Every value below is the exact string from `yant-landing/index.html`.
The key names are suggestions; values are not.
Do not retype: copy and paste from the reference, then let `copy.test.ts` compare.
Strings marked `UI` appear in the reference markup but only in a dropzone state; they are present in the build only after hydration, so direction 2 of the test skips them.
Trailing and leading spaces matter and are written in `<...>` where visible.

### shared and meta

| Key | String |
| --- | --- |
| `meta.title` | `YANT Project - สแกนความปลอดภัยแอปที่สร้างด้วย AI` |
| `shared.sourceLine` | `ที่มา: Escape.tech, The State of Security of Vibe Coded Apps · [SOURCE FOR 63%]` (separator is U+00B7 middle dot) |
| `shared.logoAlt` (header) | `YANT Project` |

### header

| Key | String |
| --- | --- |
| `header.logoAlt` | `YANT Project` |
| `header.cta` | `สแกนฟรี` (href `#act6`; logo href `#top`) |

### act1

| Key | String |
| --- | --- |
| `act1.h1` | groups: `สร้าง`,`ระบบ`,`ด้วย` / `AI` / `เสร็จ`,`ใน` / `3` / `วัน...` (reads `สร้างระบบด้วย AI เสร็จใน 3 วัน...`) |
| `act1.subLead` | `...กดติดทุกปุ่ม<space>` |
| `act1.subAlert` | `แต่พร้อมให้แฮกเกอร์เจาะตั้งแต่วันแรก` |
| `act1.pos.title` | `POS · Counter 1` |
| `act1.badge` (twice) | `Ready to Launch` |
| `act1.pos.items` | `ลาเต้เย็น` `65.00`; `ครัวซองต์เนยสด` `55.00`; `เค้กมัทฉะ` `89.00` |
| `act1.pos.totalLabel`, `.total` | `รวม`, `฿209.00` |
| `act1.pos.buttons` | `ชำระเงิน`, `พิมพ์ใบเสร็จ`, `คืนเงิน`, `ปิดกะ` |
| `act1.xray.title` | `// x-ray: pos/checkout.ts` |
| `act1.xray.left` | `const KEY = "sk_live_…"` / `items.map(render)` / `db.from('customers')` / `.select('*')` / `// RLS: disabled` |
| `act1.xray.right` | `<Button onPay />` / `POST /api/refund` / `// no auth check` / `<Button onClose />` |
| `act1.stock.title` | `คลังสินค้า` |
| `act1.stock.rows` | `เมล็ดกาแฟ 1 kg` `24`; `นมสด 2 L` `18` |
| `act1.stock.buttons` | `เพิ่มสินค้า`, `Export` |

### act2

| Key | String |
| --- | --- |
| `act2.back` | `กดแล้วใช้งานได้ ≠ ปลอดภัย` |
| `act2.kicker` | `ACT 02` |
| `act2.title` | `ระเบิดเวลาหลังบ้าน` |
| `act2.code1.file` | `src/lib/supabase.ts` |
| `act2.code1.lines` | 1 `import { createClient } from '@supabase/supabase-js'`; 2 `export const supabase = createClient(`; 3 `  'https://pos-shop.supabase.co',`; 4 (flagged) `  'eyJhbGciOi...service_role'`; 5 `)` (lines 3 and 4 start with two spaces) |
| `act2.code2.file` | `app/api/orders/route.ts` |
| `act2.code2.lines` | 1 `export async function GET(req) {`; 2 `  // TODO: check login later`; 3 (flagged) `  return Response.json(await db.order.findMany())`; 4 `}` |
| `act2.cards[0]` | `01` / `ข้อมูลลูกค้าหลุดยกตาราง เพราะปิด Row Level Security` |
| `act2.cards[1]` | `02` / `เว็บค้างทันทีที่ลูกค้าเข้าพร้อมกัน เพราะ N+1 Query` |
| `act2.cards[2]` | `03` / `API Key ฝังอยู่ในโค้ดฝั่งหน้าเว็บ ใครเปิดดูก็เห็น` |

Line numbers are printed as `n` plus two spaces (`1  `).

### act3

| Key | String |
| --- | --- |
| `act3.kicker` | `ACT 03` |
| `act3.title` | `ตัวเลขจริง` |
| `act3.stat1.sr` | `5,600` (wheels: digits strip `01234567890123456789` x4 and `,`, `--d` = 15, 16, 10, 10) |
| `act3.stat1.caption` | `แอปที่สร้างด้วย Vibe Coding ถูกนำมาสแกนตรวจความปลอดภัย` |
| `act3.stat2.value` | `2,000+` |
| `act3.stat2.caption` | `ช่องโหว่ความปลอดภัยระดับร้ายแรงที่ตรวจพบ` |
| `act3.stat3.value` | `400+` |
| `act3.stat3.caption` | `Secret และ API Key ที่หลุดสู่สาธารณะ` |
| `act3.stat4.value` | `[63%]` (placeholder, OPEN Q1) |
| `act3.stat4.caption` | `[ของผู้ใช้ Vibe Coding ไม่ใช่นักพัฒนา จึงมองไม่เห็นภัยเงียบเหล่านี้]` (placeholder, OPEN Q1) |
| source line | `shared.sourceLine` |

### act4

| Key | String |
| --- | --- |
| `act4.kicker` | `ACT 04` |
| `act4.title` | `ตรวจโค้ด 2 ขั้น ในระบบปิดที่ไม่มีอะไรหลุดออก` |
| `act4.sandboxLabel` | `Isolated Sandbox - ตัดเน็ตขาออก 100%` |
| `act4.zip` | `.zip` |
| `act4.cp1.kicker` | `CHECKPOINT 1` |
| `act4.cp1.title` | `Deterministic Tools` |
| `act4.cp1.chips` | `gitleaks`, `Semgrep`, `Trivy` |
| `act4.cp2.kicker` | `CHECKPOINT 2` |
| `act4.cp2.title` | `AI Deep Analysis` (OPEN Q7) |
| `act4.cp2.chip` | `Yant Inspector` |
| `act4.cp2.desc` | `วิเคราะห์บริบทธุรกิจ และคัดผลมั่วออก` |
| `act4.pdf` | `PDF` |
| `act4.deleteLine` | `ลบโค้ดลูกค้าทิ้งทันทีหลังจบงาน` |

### act5

| Key | String |
| --- | --- |
| `act5.kicker` | `ACT 05` |
| `act5.title` | `ผลตรวจภาษาคน ไม่ใช่ภาษาต่างดาว` |
| `act5.legend` | `38/100`, `65/100`, `94/100` |
| `act5.sampleChip` | `ตัวอย่างรายงาน` |
| `act5.exec` | `EXECUTIVE SUMMARY` |
| `act5.reportTitle` | `สรุปผลตรวจ ระบบ POS ร้านตัวอย่าง` |
| `act5.logoAlt` | `YANT` |
| `act5.gauge` | `38/100`, `65/100`, `94/100` |
| `act5.scoreLabel` | `คะแนนความปลอดภัย` |
| `act5.risksTitle` | `3 ความเสี่ยงที่ต้องแก้ก่อน` |
| `act5.risks[0]` | `สูงมาก` / `ใครก็ดึงรายชื่อและเบอร์โทรลูกค้าออกไปได้ทั้งตาราง` |
| `act5.risks[1]` | `สูงมาก` / `กุญแจระบบหลังบ้านเปิดให้ทุกคนเห็นในหน้าเว็บ` |
| `act5.risks[2]` | `สูง` / `หน้าขายค้างเมื่อลูกค้าเข้าพร้อมกันช่วงโปรโมชัน` |
| `act5.next.label` | `ขั้นต่อไป:<space>` |
| `act5.next.text` | `ปิด 3 จุดนี้ก่อนเปิดรับลูกค้าจริง` |
| `act5.caption` | `มีทีม Software Engineer คนไทยพร้อมเข้าไปแก้ให้จนจบ ไม่ใช่แค่ส่งรายการปัญหามาให้ปวดหัว` |

### act6 and footer

| Key | String |
| --- | --- |
| `act6.kicker` | `ACT 06` |
| `act6.title` | `เช็กฟรีใน 1 วัน` |
| `act6.drop.emptyTitle` | `ลากไฟล์ .zip มาวางที่นี่` |
| `act6.drop.emptySub` | `หรือคลิกเพื่อเลือกไฟล์จากเครื่อง` |
| `act6.drop.zipChip` (UI) | `ZIP` |
| `act6.drop.selectedHint` (UI) | `เลือกไฟล์แล้ว คลิกเพื่อเปลี่ยนไฟล์` |
| `act6.drop.uploading` (UI, removed in rev 2) | `กำลังอัปโหลด<space>` then `N` then `%` |
| `act6.cta` | `สแกนโค้ดฟรีตอนนี้ (รับ Simple Report ใน 24 ชม.)` |
| `act6.badges` | `สแกนรอบแรกฟรี`, `รองรับมาตรฐาน PDPA`, `ลบโค้ดทิ้งทันที` |
| `footer.logoAlt` | `YANT Project - Audit & Hardening` |
| `footer.contact.label` | `ติดต่อเรา` |
| `footer.contact.href` | `mailto:[YOUR-EMAIL]` (placeholder, OPEN Q4) |
| source line | `shared.sourceLine` |

Revision 2 added `act6.waitlist.*` DRAFT keys and removed the `act6.drop.*` state keys from `copy.ts` (reference strings allowlisted). `notFound.title` is still `null` (Q41).

---

## Appendix B. Sources relied on

Verified in this session (fetched 2026-12-16) unless marked "known".

| Topic | Page |
| --- | --- |
| Adapter options, headers, images, session, v13/v15 migration, Wrangler removal in v15 | https://docs.astro.build/en/guides/integrations-guide/cloudflare/ |
| Astro deploy on Cloudflare (`cf` flow, `notFoundHandling`) | https://docs.astro.build/en/guides/deploy/cloudflare/ |
| Static site and adapter manual setup with Wrangler, custom 404, Node requirement | https://developers.cloudflare.com/workers/framework-guides/web-apps/astro/ |
| Static assets `_headers` (limits, detach, Worker responses not covered) | https://developers.cloudflare.com/workers/static-assets/headers/ |
| Workers limits (request body by plan) | https://developers.cloudflare.com/workers/platform/limits/ |
| `cf` CLI requirements, "Bun is not supported" | https://developers.cloudflare.com/cf/get-started/ and https://developers.cloudflare.com/cf/wrangler/ |
| R2 presigned URLs (GET, HEAD, PUT, DELETE; no POST; CORS) | https://developers.cloudflare.com/r2/api/s3/presigned-urls/ |
| Astro fonts API and `<Font preload>` | https://docs.astro.build/en/guides/fonts/ and https://docs.astro.build/en/reference/modules/astro-assets/ |
| Astro config: `security.csp`, `build.inlineStylesheets`, fonts, subsets | https://docs.astro.build/en/reference/configuration-reference/ |
| `is:inline` scripts not hashed by CSP (closed by design) | https://github.com/withastro/astro/issues/18915 |
| Astro styles (scoping, `:global()`, `scopedStyleStrategy`) | https://docs.astro.build/en/guides/styling/ |
| `client:visible` and `rootMargin` | https://docs.astro.build/en/reference/directives-reference/ |
| Sitemap integration | https://docs.astro.build/en/guides/integrations-guide/sitemap/ |
| llms.txt format | https://llmstxt.org/ |
| Structured data guidelines (do not mark up invisible content) | https://developers.google.com/search/docs/appearance/structured-data/sd-policies |
| Core Web Vitals thresholds | https://web.dev/articles/vitals |
| Google generative AI controls and `Google-Extended` | https://developers.google.com/search/docs/fundamentals/gen-ai-controls |
| OpenAI crawlers | https://developers.openai.com/api/docs/bots |
| Anthropic crawlers | https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler |
| Perplexity crawlers | https://docs.perplexity.ai/docs/resources/perplexity-crawlers |
| Cloudflare managed `robots.txt` and AI Crawl Control | https://developers.cloudflare.com/bots/additional-configurations/managed-robots-txt/ and https://developers.cloudflare.com/ai-crawl-control/configuration/ai-crawl-control-with-waf/ |
| robots.txt group matching | https://www.rfc-editor.org/rfc/rfc9309 (known) |
| Open Graph, X summary card | https://ogp.me/ , https://developer.x.com/en/docs/x-for-websites/cards/overview/summary-card-with-large-image (known) |
| Package versions | npm registry, queried 2026-12-16 |

## Appendix C. Probe results (what was actually built and checked)

Probe at `/tmp/probe` (Astro 7.5.2, `@astrojs/cloudflare@14.4.11`, `@astrojs/preact@6.1.7`, `@astrojs/sitemap@3.7.8`, Fontsource fonts, Node 24.22.2, Bun 1.4.4).
Not part of the repo.

| Check | Result |
| --- | --- |
| Static build with adapter | `dist/client` holds assets, `dist/server` is empty, no Worker `main`. `wrangler deploy --dry-run` read 22 files from `dist/client`. |
| Default config | Adds a `SESSION` KV binding. `session: false` removes it. |
| `compatibility_date: 2026-12-16` | Build error (newest supported by the workerd binary was 2026-12-15). `2026-12-01` works. |
| `public/_headers` | Adapter prepends `/_astro/*` immutable cache rule, keeps user rules. |
| CSP | Meta emitted with `script-src` and `style-src` hashes for the island runtime, island script, and font style blocks. The `is:inline` head script ran (not blocked, placed before the meta) and was not hashed. |
| Fonts | 11 files: Thai subset about 12 KB per weight, Latin 18-22 KB. Preload link emitted for one chosen file. Metric-adjusted fallbacks generated. |
| Island | `client:visible={{rootMargin:'200px'}}`: SSR button present in HTML. JS: client 1.7 KB, preact 4.6 KB, hooks 1.1 KB, signals 3.0 KB, component 0.4 KB (gzip). |
| Sitemap | `sitemap-index.xml` plus `sitemap-0.xml`, lists `/`, excludes `404`. |
| Shiki | Build warns that Shiki is incompatible with CSP. The site has no Markdown, so ignore the warning, or set `markdown.syntaxHighlight` to false if it is noisy. |
