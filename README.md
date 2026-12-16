# YANT

**Code audit and hardening for vibe-coded web apps.**

YANT scans a web app built with AI coding tools and reports what will hurt in production: leaked secrets, missing access control, slow queries, vulnerable dependencies and fragile code. Every finding is backed by evidence from a standard scanner or a reproducible test. AI is used to explain and connect findings, never to invent them.

> Status: pre-alpha. Contracts and layout are settling; expect breaking changes before `v0.1`.

## What it does

| Mode | What runs | Executes your code? | Output |
| --- | --- | --- | --- |
| **Basic** | Static scanners (gitleaks, OSV-Scanner, Semgrep, config checks) + one LLM summary | No | Simple report: score, counts by category, top 3 issues |
| **Full** | Basic + deep scanners, build and test in a sandbox, query and page-speed measurement, 5 Claude Code analysis passes | Yes, inside a throwaway sandbox | Full report: business impact, tool evidence, file and line, fix steps, ready-made prompts, effort and regression risk |

First supported stack: **JavaScript/TypeScript on Next.js or Vite, with Supabase or Postgres** (Prisma, Drizzle). Firebase rules are checked statically. Other stacks are welcome as scanner plugins.

## Quick start

### Scan a project from the CLI (Basic)

```bash
# requires Docker
bunx @yant/cli scan ./my-app
# writes yant-report/findings.json and yant-report/report.pdf
```

### Run the full stack locally

```bash
git clone https://github.com/<org>/yant.git
cd yant
cp .env.example .env          # add your ANTHROPIC_API_KEY for AI passes
bun install
docker compose -f deploy/docker-compose.yml up -d postgres minio
bun run db:migrate
bun run images:sandbox        # build the scanner sandbox image
bun dev                       # web :3000, api :8787, worker
```

The landing page in `apps/site` is independent: run it alone with `bun --filter site dev`. It needs no database, queue or API key.

## How it works

```
web (Next.js) ──HTTP──▶ api (Bun + Hono) ──queue──▶ Postgres (pg-boss) ◀──▶ worker
                                                                         │
                                                         commands ▼      ▼ PDF, email, LINE
                                                  sandbox (one per job, destroyed after)
                                                  scanners → SARIF · build/test · Claude Code
```

- **3 processes, 1 database.** `api` and `worker` never call each other over HTTP. Jobs go through a Postgres queue; status comes back through tables.
- **Customer code only lives in the sandbox.** One container (or microVM) per job, network closed except what each stage needs, deleted when the job ends.
- **Scanners are plugins.** Adding a tool is one folder under `packages/scanners/`.
- **Contracts first.** Every boundary is a versioned Zod schema in `packages/contracts`, also exported as JSON Schema.

Read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full picture and [`docs/adr/`](docs/adr) for why things are the way they are.

## Repository layout

```
apps/
  site/       public landing page (marketing only, no auth, no job data)
  web/        Next.js customer and admin UI
  api/        Bun + Hono HTTP API
  worker/     orchestrator and queue consumers
  cli/        `yant scan` for local Basic scans
packages/
  contracts/  Zod schemas: API, queue payloads, Finding, ReportModel
  core/       pipeline, dedup, fingerprint, scoring, ASVS mapping (no I/O)
  db/         Drizzle schema, migrations, repositories
  queue/      typed pg-boss wrapper
  sandbox/    SandboxDriver interface + docker, gvisor, local drivers
  scanners/   one folder per tool (manifest, adapter, fixtures, tests)
  ai/         prompts, output schemas and runner for each AI pass
  report/     ReportModel builder, templates, PDF rendering
  payments/   PaymentVerifier interface + drivers
  notify/     email and LINE drivers
rules/semgrep/   YANT's own Semgrep rules, each with tests
images/sandbox/  Dockerfile with every scanner pinned
fixtures/repos/  intentionally vulnerable sample apps with known answers
docs/            architecture, ADRs, contributor guides
deploy/          docker-compose for self-hosting
```

## Contributing

The most useful contributions, in order:

1. **A new scanner adapter.** See [`docs/adding-a-scanner.md`](docs/adding-a-scanner.md). An adapter returns the command to run and normalizes the output; it never executes anything itself, so it is testable without Docker.
2. **A new Semgrep rule** in `rules/semgrep/`, with a passing and a failing test case.
3. **A fixture repo** in `fixtures/repos/` that reproduces a real-world mistake, with its expected findings.
4. **Report templates and translations** in `packages/report/templates/`.

Before opening a PR:

```bash
bun run lint && bun run typecheck && bun test
bun run test:golden      # runs Basic against fixtures/repos and diffs the snapshots
```

- Use [Conventional Commits](https://www.conventionalcommits.org/) and add a changeset (`bun changeset`) for anything user-facing.
- A change that breaks a contract needs a new `schemaVersion` and an ADR.
- Using an AI coding agent? It must follow [`AGENTS.md`](AGENTS.md).

## Security

- Do not put real secrets in fixtures. Use the fake key formats listed in `fixtures/README.md`.
- Report vulnerabilities in YANT itself privately to `security@[your-domain]`, not in public issues. See [`SECURITY.md`](SECURITY.md).
- Customer source code is never logged, never sent to the AI in full during Basic, and never kept after a job ends.

## License

MIT
