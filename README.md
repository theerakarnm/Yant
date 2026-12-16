# YANT

**Open-source audit engine for vibe-coded web apps.**

YANT scans a web app built with AI coding tools and finds what will hurt in production: leaked secrets, missing access control, slow queries, vulnerable dependencies and fragile code. Every finding is backed by evidence from a standard scanner or a reproducible test. AI explains and connects findings; it never invents them.

This repository is the engine, the CLI and the container runner. It outputs structured JSON; turning that into a PDF or a web page is up to whoever consumes it. The hosted service at [your-domain] runs on this engine.

> Status: pre-alpha. The public API is settling; expect breaking changes before `v0.1`.

## What you can run

| Command | What runs | Executes your code? | Output |
| --- | --- | --- | --- |
| `yant scan` | Static scanners: gitleaks, OSV-Scanner, Semgrep, config checks | No | `result.json`, `summary.md` |
| `yant scan --deep` | Everything above, plus deep scanners (TruffleHog, Trivy, Supabase advisors, knip, jscpd) and build/test in a sandbox | Yes, inside a throwaway container | `result.json`, `summary.md` |
| `yant scan --summary` | Adds a one-call AI summary of the findings | No | adds `summary` to `result.json` |

`result.json` is an `AuditResult` (schema in `packages/contracts`, also published as JSON Schema). `summary.md` is a short Markdown summary you can paste into a PR or an issue.

First supported stack: **JavaScript/TypeScript on Next.js or Vite, with Supabase or Postgres** (Prisma, Drizzle). Firebase rules are checked statically. Other stacks are welcome as scanner plugins.

## Quick start

```bash
# requires Docker
bunx @yant/cli scan ./my-app
bunx @yant/cli scan ./my-app --deep
ANTHROPIC_API_KEY=sk-... bunx @yant/cli scan ./my-app --summary
```

Results go to `./yant-report/`. Nothing leaves your machine unless you use `--summary`, and that sends only normalized findings, never your source.

## Run it on your own infrastructure

`yant-runner` is the container entrypoint the hosted service uses. It works on any platform that runs containers:

1. Start a container from `ghcr.io/<org>/yant-scan` (Basic) or `ghcr.io/<org>/yant-deep` (deep scan).
2. Give it a `JobManifest` (job id, tier, stage, where to read the source, where to write the result).
3. It runs `runAudit()` and writes an `AuditResult` JSON to the output location.

The runner holds no credentials. Network access, storage access and any API keys are the host's job, so you decide what the container may reach.

## Use the engine as a library

```ts
import { runAudit, buildReportModel } from "@yant/core"
import { dockerSandbox } from "@yant/sandbox"
import { defaultScanners } from "@yant/scanners"

const result = await runAudit(
  { jobId: crypto.randomUUID(), tier: "basic", source: { type: "dir", path: "./my-app" } },
  { sandbox: dockerSandbox(), scanners: defaultScanners, onEvent: (e) => console.log(e.stage, e.status) },
)

const model = buildReportModel(result, "basic") // a view model, ready for your own renderer
```

### Extension points

| Interface | Package | Implement it to |
| --- | --- | --- |
| `ScannerAdapter` | `@yant/scanners` | add a security, performance or quality tool |
| `SandboxDriver` | `@yant/sandbox` | run jobs on another isolation backend |
| `AiPass` | `@yant/ai` | add an AI analysis pass (output must cite evidence) |

`runAudit`, `buildReportModel`, `JobManifest`, `AuditResult` and these three interfaces are the public API. They follow semver.

## How it works

```
JobManifest or CLI flags ─▶ runAudit
                              ├─ intake       stack detection
                              ├─ scan         scanners in a sandbox, output → SARIF
                              ├─ normalize    SARIF → Finding, fingerprint, dedup
                              ├─ deep         deep scanners, build/test (--deep)
                              ├─ AI passes    optional, every finding must cite evidence
                              └─ score        category scores, Red / Amber / Green
                           ─▶ AuditResult (JSON)
```

- **Scanners are plugins.** An adapter returns the command to run and parses the output; it never executes anything itself.
- **Your code stays in the sandbox.** One container per job, network closed except what a stage declares, removed when the job ends.
- **JSON out, nothing else.** The engine never renders PDFs or HTML, so consumers can present results however they like.
- **Contracts first.** Every shape is a versioned Zod schema in `packages/contracts`, exported as JSON Schema so adapters and consumers can use any language.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and [`docs/adr/`](docs/adr).

## Repository layout

```
apps/
  cli/          yant scan
  runner/       yant-runner: container entrypoint, JobManifest in, AuditResult out
packages/
  contracts/    Zod schemas: JobManifest, Finding, AuditResult, ReportModel, events
  core/         runAudit, pipeline, dedup, fingerprint, scoring, ASVS mapping
  scanners/     one folder per tool (manifest, adapter, fixtures, tests)
  sandbox/      SandboxDriver interface + docker and local drivers
  ai/           AiPass interface, runner, Basic summary pass
  report/       buildReportModel (view model only, no rendering)
rules/semgrep/  YANT's own Semgrep rules, each with tests
images/
  scan/         Dockerfile for yant-scan (static tools, vulnerability DBs baked in)
  deep/         Dockerfile for yant-deep (adds build tools, Chromium, Postgres)
fixtures/repos/ intentionally vulnerable sample apps with known answers
docs/           architecture, ADRs, contributor guides
```

## Contributing

The most useful contributions, in order:

1. **A scanner adapter.** See [`docs/adding-a-scanner.md`](docs/adding-a-scanner.md). Adapters are testable without Docker.
2. **A Semgrep rule** in `rules/semgrep/`, with a passing and a failing case.
3. **A fixture repo** in `fixtures/repos/` that reproduces a real-world mistake, with its expected findings.
4. **Stack support** (a new framework or database) through detection plus adapters.

Before opening a PR:

```bash
bun install
bun run lint && bun run typecheck && bun test && bun run deps:check
bun run test:golden      # Basic and --deep against fixtures/repos, diffs result.json snapshots (needs Docker)
```

- Use [Conventional Commits](https://www.conventionalcommits.org/) and add a changeset (`bun changeset`) for anything that changes a published package or image.
- A change to the public API or a contract needs an ADR.
- Contributions require signing the [CLA](CLA.md) [only if you choose AGPL].
- Using an AI coding agent? It must follow [`AGENTS.md`](AGENTS.md).

## Security

- Never put real secrets in fixtures. Use the fake key formats in `fixtures/README.md`.
- Report vulnerabilities in YANT privately to `security@[your-domain]`. See [`SECURITY.md`](SECURITY.md).

## License

[Apache-2.0 or AGPL-3.0: to be decided]