# AGENTS.md

Instructions for AI coding agents (Claude Code, Cursor, Codex and others) working in the public `yant` repository. Humans: read `README.md` and `docs/ARCHITECTURE.md` first; this file is the short, strict version.

## What this repository is

The open-source YANT engine, CLI and container runner. `runAudit()` takes a source, runs scanners inside a throwaway sandbox, normalizes their output into `Finding` objects, optionally runs AI passes, scores the result and returns an `AuditResult`. `yant-runner` wraps the same call for container platforms: `JobManifest` in, `AuditResult` JSON out.

**The engine outputs JSON only.** PDF and HTML rendering, payments, quotas, accounts, leads and anything hosted-service specific live in a separate private repository. Nothing here may depend on it or mention its internals.

## Commands

```bash
bun install
bun run lint                  # biome
bun run typecheck             # tsc --noEmit across workspaces
bun test                      # unit tests, no Docker, no network, no API key
bun run deps:check            # dependency-cruiser boundary rules
bun run images:build          # builds images/scan and images/deep locally
bun run test:golden           # Basic and --deep against fixtures/repos (needs Docker)
bun run test:golden --update  # only when a change in findings is intended; explain it in the PR
bun changeset                 # required for any change to a published package or image
```

Run `lint`, `typecheck`, `test` and `deps:check` before you say a task is done. Run `test:golden` when you touched `core`, `scanners`, `rules/`, `apps/runner` or `images/`.

## Where things go

| You are changing | Put it in | Never in |
| --- | --- | --- |
| A shape (JobManifest, Finding, AuditResult, event, ReportModel) | `packages/contracts` | any other package |
| Pipeline order, scoring, dedup, fingerprint, ASVS mapping | `packages/core` | `apps/*` |
| A new tool | `packages/scanners/<tool>/` + install it in the right image | `core` |
| An isolation backend | `packages/sandbox/drivers/<name>/` | `core` |
| An AI pass, its prompt and output schema | `packages/ai/passes/<name>/` | inline strings |
| How a result becomes a view model | `packages/report` (`buildReportModel`) | anything that renders HTML or PDF |
| Reading a manifest, writing the result | `apps/runner` | `core` |
| A Semgrep rule | `rules/semgrep/` with tests | a scanner adapter |
| A tool that only Basic needs | `images/scan` and `images/deep` | only one of them |
| A tool that only the deep scan needs | `images/deep` | `images/scan` |

## Hard rules

1. **The public API is a promise.** `runAudit`, `buildReportModel`, `JobManifest`, `AuditResult`, `ScannerAdapter`, `SandboxDriver` and `AiPass` follow semver. A breaking change needs an ADR in `docs/adr/`, a major changeset and a migration note.
2. **Contracts first.** Change the Zod schema in `packages/contracts` before the code that uses it, and regenerate JSON Schema (`bun run schemas`). A breaking schema change bumps `schemaVersion` and keeps the previous version readable for one major release.
3. **Dependency boundaries.** `core` imports only `contracts`. `scanners`, `sandbox`, `ai` and `report` import `contracts` and the interfaces in `core`, never each other's internals. `apps/*` may import any package. `deps:check` enforces this; do not add exceptions.
4. **Adapters never execute.** `command()` returns a `SandboxCommand`; `normalize()` parses output. No `Bun.spawn`, `child_process`, `fetch` or filesystem writes inside `packages/scanners`. Only `core` runs commands, and only through a `SandboxDriver`.
5. **JSON out, no rendering.** Do not add HTML, PDF or chart rendering to this repository. `buildReportModel` returns data; consumers render it.
6. **The runner holds no secrets.** `apps/runner` reads only the manifest and its input location. It never reads API keys from the environment and never calls a hosted service. Network and credentials are the host's job.
7. **Source code stays in the sandbox.** Never log, print, send or persist the scanned source outside the sandbox workspace. Findings carry path, line range and a snippet capped by `MAX_SNIPPET_CHARS`. The Basic AI summary receives normalized findings only, never files.
8. **AI findings need evidence.** Every finding from an `AiPass` lists `evidenceIds` that point to tool findings or test results. `core` drops AI findings without evidence; do not weaken that check.
9. **Network is denied by default.** A stage gets network only through its manifest (`network: "none" | "registry" | "anthropic"`). Vulnerability databases are baked into the images, so scan stages need none. Widening a manifest needs an ADR.
10. **No real secrets anywhere.** Fixtures use the fake formats in `fixtures/README.md`. Never paste a real key, token or connection string into code, tests, docs or commit messages.
11. **Pin scanner versions.** Versions live in `images/*/Dockerfile` and each `manifest.json`; keep them in sync. A bump must pass `test:golden`.

## Adding a scanner (checklist)

1. Create `packages/scanners/<tool>/` with `manifest.json`, `adapter.ts`, `adapter.test.ts` and `fixtures/`.
2. `manifest.json`: `id`, `version`, `tiers`, `stage`, `network`, `timeoutSec`, `output` (`sarif` or `json`).
3. `detect(stack)` returns `true` only for stacks the tool supports.
4. `command(ctx)` returns the exact CLI invocation and writes output under `ctx.outDir`.
5. `normalize(raw, ctx)` maps output to `Finding[]`: severity through `core/severity`, CWE when the tool gives one, `source.tool = "<tool>"`.
6. Save a real output sample in `fixtures/` (scrubbed) and test `normalize` against it.
7. Install the tool at the pinned version in `images/deep` and, if Basic uses it, `images/scan`. If it needs a database, bake the database into the image.
8. Register it in `packages/scanners/index.ts`, run `test:golden`, and add a changeset.

## Tests

- Unit tests need no Docker, network or API key. Mock at the driver interface.
- New logic in `core` comes with a table-driven test.
- A bug fix comes with a test that fails before the fix.
- Never delete or loosen a golden snapshot to make CI pass. Explain changed findings in the PR.

## Style

- TypeScript strict, ESM, formatted by Biome. Bun APIs are fine in `apps/cli` and `apps/runner`; keep `packages/*` on web-standard APIs so they run anywhere.
- Names say what something is: `normalizeGitleaksReport`, not `process`.
- Errors carry a stable `code` from `packages/contracts/errors.ts`.
- Comments explain why, not what. Public exports have a TSDoc comment.

## Commits and PRs

- Conventional Commits: `feat(scanners): add trivy adapter`, `fix(core): dedup findings across line shifts`.
- One concern per PR, with a changeset when a published package or image changes.
- PR description: what changed, why, how you tested it, and any change in golden findings.

## Ask a human before you

- Change the public API or a contract in a breaking way.
- Change a stage's network policy, a sandbox driver, or an image's security settings.
- Add a dependency to `contracts` or `core`.
- Change scoring weights, which changes every user's score.