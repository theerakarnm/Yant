# AGENTS.md

Rules for AI coding agents and humans working in the public `yant` repository.
Read `docs/architecture.md` for the package map and data flow.

## What this is

The Yant audit engine: `yant scan <dir|zip>` copies a directory or unpacks a zip, runs scanners on the copy and writes a validated `AuditResult` JSON.
`yant-runner` does the same for a container: `JobManifest` in, `AuditResult` out, or `AuditFailure` when the input is rejected.
The engine outputs JSON only.
Payments, accounts, PDF, email, storage and job orchestration do not belong here.

## Design

- Read `docs/design/engine.md` before engine work, and follow the order in `docs/design/roadmap.md`.
- Update the status labels and the design in the same change as the code.
- Stop and ask when code needs to depart from the design.

## Commands

```bash
bun install             # Bun 1.4.4 exactly; other versions can rewrite bun.lock
bun run check           # engine lint, types and tests; needs no build
bun run build:engine    # JavaScript and .d.ts for the publishable packages
bun run schema          # rewrites packages/contracts/schemas after a contract change
bun run image:scan      # builds the yant-scan image (docker, or CONTAINER_ENGINE=podman)
```

`dev`, `build`, `lint`, `typecheck`, `test` and `deps:check` belong to the landing site.
Tests that need gitleaks or osv-scanner print a skip message when it is not on `PATH`; CI fails instead.

## Git hooks

`bun install` points git at `.githooks/`.
`commit-msg` checks the commit message.
`pre-push` runs `bun run check`.
Never bypass a hook with `--no-verify`.
`wip:`, `fixup!` and `squash!` are fine locally but must be squashed before the pull request.
The `commit-messages` CI check runs on pull requests to main and rejects them.

## Dependency direction

`apps/*` -> `packages/sandbox`, `packages/scanners/*` -> `packages/core` -> `packages/contracts`

`packages/report` -> `packages/contracts`

- Scanners and `sandbox` never import each other.
- A scanner depends on `@yant/core` and, if needed, on `zod`, and on nothing else.
- `report` depends on `@yant/contracts` and on nothing else.
- `contracts`, `core`, `report` and `scanners/*` are runtime neutral: no `Bun.*`, no `node:*`, no `process`, no `fetch`. `tsconfig.neutral.json` and `biome.json` enforce this.
- Only `sandbox` and `apps/*` touch the filesystem or start processes.
- Import another package by its name, and declare it in that package's `package.json`. Never add `@yant/*` to the root.

## Hard rules

1. Scanned code is hostile input. Never execute it, import it, install its dependencies or honor its config files.
2. Never commit a string that looks like a real secret, even a fake one. Tests build fake secrets at runtime.
3. Never commit private design documents, pricing, costs or details of private repositories.
4. A raw secret must never reach a result, stdout, stderr or a log. Do not copy tool output into a result.
5. A scan that did not happen must never look clean. Record every gap in `coverageNote`.
6. Contracts first. Change the Zod schema in `packages/contracts`, run `bun run schema`, then change the code. Types are inferred, never written twice. Use unions instead of refinements where a rule must survive in JSON Schema.
7. The runner and its manifest hold no credentials, and scans work with no network.
8. `zod` is the only runtime dependency, and `yauzl` is allowed next to it in `packages/sandbox` only. Ask before adding any other.
9. Pin tool versions in the adapter and in `images/scan/Dockerfile`, and keep them equal.

## Landing site

`apps/site`, its root scripts and `packages/contracts/src/waitlist.ts` are off limits for engine work.
The site may import `@yant/contracts` only, and it deploys by hand.

## Adding a scanner

1. Create `packages/scanners/<tool>/` as its own package that depends on `@yant/core`, and on `zod` if needed.
2. Implement `ScannerAdapter`: it describes the command and maps rule ids; it never runs anything.
3. Make sure the scanned repo cannot switch the tool off through config files or comments, and test it.
4. Install the pinned, checksum-verified tool in `images/scan/Dockerfile`, with any database baked in.
5. Register the adapter in `apps/cli` and `apps/runner`.

`docs/adding-a-scanner.md` walks through these steps with gitleaks.

## Style

- TypeScript strict, ESM, formatted by Biome. Relative imports end in `.ts`.
- Comments explain why, not what.
- New logic in `core` comes with a test. A bug fix comes with a test that fails before the fix.
- Conventional Commits, one concern per commit.
- Ask a human before changing a contract field, a dependency direction, scoring weights or image security.
