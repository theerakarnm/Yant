# AGENTS.md

Instructions for AI coding agents (Claude Code, Cursor, Codex and others) working in this repository. Humans: read `README.md` and `docs/ARCHITECTURE.md` first; this file is the short, strict version.

## What this project is

YANT audits vibe-coded web apps. A job moves through stages (Basic: B0-B5, Full: F0-F6), runs scanners inside a throwaway sandbox, normalizes their output into `Finding` objects, optionally runs AI analysis passes, and renders a PDF report. The pipeline design lives in `docs/ARCHITECTURE.md`.

## Commands

```bash
bun install                 # install all workspaces
bun dev                     # web + api + worker
bun --filter site dev       # landing page only, no Postgres or MinIO needed (needs Postgres and MinIO from deploy/docker-compose.yml)
bun run lint                # biome
bun run typecheck           # tsc --noEmit across workspaces
bun test                    # unit tests, no Docker, no network
bun run test:golden         # Basic against fixtures/repos, diffs snapshots (needs Docker)
bun run test:golden --update  # only when the change in findings is intended; say so in the PR
bun run deps:check          # dependency-cruiser boundary rules
bun run db:generate         # new Drizzle migration after a schema change
```

Run `lint`, `typecheck`, `test` and `deps:check` before you say a task is done. Run `test:golden` when you touched `packages/scanners`, `packages/core`, `rules/` or `images/sandbox`.

## Where things go

| You are changing | Put it in | Never in |
| --- | --- | --- |
| A shape shared across processes | `packages/contracts` | an app or another package |
| Scoring, dedup, fingerprint, severity, ASVS mapping | `packages/core` (pure functions) | anything with I/O |
| A new scanner | `packages/scanners/<tool>/` | `apps/worker` |
| A database table or query | `packages/db` | `apps/*` directly |
| An AI prompt or its output schema | `packages/ai/prompts`, `packages/ai/schemas` | inline strings in the worker |
| Report layout | `packages/report/templates` | the worker or the API |
| Landing page, marketing copy, public pricing text | `apps/site` | `apps/web` |
| A Semgrep rule | `rules/semgrep/` with tests | a scanner adapter |

## Hard rules

1. **Contracts first.** Change the Zod schema in `packages/contracts` before the code that uses it. A breaking change bumps `schemaVersion`, keeps the old version readable during the transition, and needs an ADR in `docs/adr/`.
2. **Dependency boundaries.** `apps/*` may import `packages/*`; apps never import each other. `packages/core` imports only `packages/contracts`. Drivers implement interfaces declared in `core`. `deps:check` enforces this; do not add exceptions to its config.
3. **Adapters never execute.** A `ScannerAdapter` returns a `SandboxCommand` from `command()` and parses output in `normalize()`. No `Bun.spawn`, `child_process`, `fetch` or filesystem writes inside `packages/scanners`. Only the orchestrator runs commands, and only inside a sandbox.
4. **Customer code stays in the sandbox.** Never read, copy, log or send customer source outside the job's sandbox workspace. Never add code that writes source to logs, error messages, traces or the database. Findings carry file path, line range and a short snippet capped by `MAX_SNIPPET_CHARS`.
5. **AI findings need evidence.** Every finding from an AI pass must list `evidenceIds` that point to tool findings or test results. Code that accepts AI findings without evidence is a bug.
6. **Network is denied by default.** A stage gets network only through its manifest (`network: "none" | "registry" | "osv" | "anthropic"`). Do not widen a manifest without an ADR.
7. **Reports read only `ReportModel`.** Templates never import `db` or receive raw `Finding[]`. Tier-based redaction (Basic hides file, line and fix) happens in the builder on the server, never with CSS.
8. **No real secrets anywhere.** Fixtures use the fake formats in `fixtures/README.md`. Never paste a real key, token or connection string into code, tests, docs or commit messages.
9. **`apps/site` is public and standalone.** It imports no `packages/db`, `packages/queue` or `packages/sandbox`, reads no job or source-code data, and holds no secrets. Exception (site-spec rev 2): the site Worker may own the `WAITLIST_DB` D1 binding and handle waitlist email/source submissions through the `packages/contracts` waitlist contract. Any call to the API goes through a contract in `packages/contracts`. Marketing claims must match what Basic and Full actually do (see README table).
10. **Pin scanner versions.** Tool versions live in `images/sandbox/Dockerfile` and in each `manifest.json`; keep them in sync. A version bump must pass `test:golden`.

## Adding a scanner (checklist)

1. Create `packages/scanners/<tool>/` with `manifest.json`, `adapter.ts`, `adapter.test.ts`, `fixtures/`.
2. `manifest.json`: `id`, `version`, `tiers`, `stage`, `network`, `timeoutSec`, `output` (`sarif` or `json`).
3. `detect(stack)` returns `true` only for stacks the tool supports.
4. `command(ctx)` returns the exact CLI invocation, writing output under `ctx.outDir`.
5. `normalize(raw, ctx)` maps output to `Finding[]`: severity through `core/severity`, CWE when the tool provides one, `source.tool = "<tool>"`.
6. Save a real output sample in `fixtures/` (scrubbed) and test `normalize` against it.
7. Install the tool in `images/sandbox/Dockerfile` at the pinned version.
8. Register the adapter in `packages/scanners/index.ts` and update golden snapshots if findings change.

## Tests

- Unit tests must not need Docker, network or an API key. Mock at the driver interface, not deeper.
- New logic in `core` comes with a table-driven test.
- A bug fix comes with a test that fails before the fix.
- Do not delete or loosen a failing golden snapshot to make CI pass. Explain the change in findings in the PR.

## Style

- TypeScript strict, ESM, Bun APIs where available. Formatting by Biome; do not hand-format.
- Names say what something is: `normalizeGitleaksReport`, not `process`.
- Errors carry a stable `code` from `packages/contracts/errors.ts`; user-facing text lives in the web app.
- Comments explain why, not what.

## Commits and PRs

- Conventional Commits: `feat(scanners): add trivy adapter`, `fix(core): dedup findings across line shifts`.
- One concern per PR. Add a changeset for anything user-facing.
- PR description: what changed, why, how you tested it, and any change in golden findings.

## Ask a human before you

- Change a contract in a breaking way, or a stage's network policy.
- Touch `packages/sandbox` drivers or the sandbox image's security settings.
- Add a dependency to `packages/core` or `packages/contracts`.
- Change how findings are scored, which changes every customer's score.
- Touch payment verification or anything that moves money.
