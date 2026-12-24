# Engine architecture

This page describes what exists today.
The last section lists what is deliberately not built yet.

## Package map

| Package | Name | Job | May use |
| --- | --- | --- | --- |
| `packages/contracts` | `@yant/contracts` | Zod schemas, inferred types, JSON Schema | web standards only |
| `packages/core` | `@yant/core` | `runAudit`: stages, SARIF normalize, dedup, fingerprint, scoring, stack detection | web standards only |
| `packages/scanners/gitleaks` | `@yant/scanner-gitleaks` | Describes the gitleaks command and its rules | web standards only |
| `packages/sandbox` | `@yant/sandbox` | Copies the input, starts processes, cleans up | Node APIs |
| `apps/cli` | `yant` | `yant scan <dir>` | Node APIs |
| `apps/runner` | `yant-runner` | `JobManifest` in, `AuditResult` out | Node APIs |

Dependencies point one way:

```text
apps/* -> sandbox, scanners/* -> core -> contracts
```

Scanners and `sandbox` never import each other.
The neutral packages must also run in Cloudflare Workers.
`tsconfig.neutral.json` loads no Bun or Node types and `biome.json` bans their modules and globals, so a mistake fails `bun run check`.

## Data flow

```text
directory
  -> sandbox: copy to a temp folder, compute contentHash
  -> core: detect the stack from package.json and Dockerfile names
  -> core: ask each adapter for its command; sandbox runs them in parallel
  -> adapter: tool output -> SARIF
  -> core: validate SARIF -> merge duplicates -> fingerprint -> score
  -> core: validate the AuditResult against its schema
  -> app: write JSON
  -> sandbox: delete the temp folder
```

`auditDirectory` in `sandbox` joins these steps, and both apps call it.
`runAudit` in `core` does no I/O: it gets a workspace, a command runner, a clock and an id generator as ports.

## The scanned code is hostile

- Nothing in the scanned directory is executed, imported or installed.
- The original is only read. Links are not followed, and pipes and sockets are not opened.
- The copy leaves out `.git`, `node_modules`, `.next`, `dist`, files over 5 MB, and files that have both a binary extension and a NUL byte.
- Tools run in an engine-owned folder above the copy, so they never find the repo's own config or ignore files.
- Tools start without a shell and without host environment variables except `PATH`. On timeout the whole process group is killed.
- `yant` starts Bun with `--config=/dev/null --no-env-file`. Without that, Bun would run `preload` scripts from a `bunfig.toml` in the scanned repo when somebody runs `yant scan .` there.

The CLI is not a container: the tool itself runs as the current user.
For stronger isolation use the image with `--network none`.

## Results that do not overclaim

- A stage is `ok`, `failed`, `timeout` or `skipped`. Everything except a complete `ok` carries a `coverageNote`, and so does an `ok` stage that left files out.
- A failed run or unreadable report is retried once. A timeout and a missing tool are not, because a second try would give the same result.
- A category without a finished stage scores `null`, never 100.
- `light` is `null` when a stage did not finish and nothing serious was found. Green would call unchecked code safe.
- A directory with no files to scan is an input error with exit code 2.

## Findings

**Dedup.** Within one tool, findings merge only when their regions overlap, so three keys on three lines stay three findings.
Across tools they merge when path and CWE match and the lines are at most three apart.
Every source and every evidence id is kept.

**Fingerprint.** A SHA-256 over tool, rule, path and the finding's own first line, with every value that could be a secret masked.
It has no line number, so it survives edits elsewhere in the file.
Identical lines get a counter.

**Scoring.** Each category starts at 100 and loses severity times confidence, with a floor of 0.
The weights in `packages/core/src/scoring.ts` are a first guess and not calibrated.

## Known limits

- gitleaks 8.30.1 skips some files by name, for example lock files, `*.svg` and names that contain `.br`. The stage then says how many bytes were skipped, but not which files.
- gitleaks 8.30.1 has no rule for the newer Supabase secret keys or for passwords inside database URLs.
- Files in UTF-16 are copied, but gitleaks does not match secrets in them.
- When the first of two identical lines is fixed, the second one takes over its fingerprint.
- The amd64 image does not run under QEMU on Apple silicon, because Bun crashes there. Use Rosetta or an amd64 machine.

## Not built yet

These are decisions, not gaps to fill with placeholders:

- scanners other than gitleaks, and Yant's own Semgrep rules
- zip and GitHub input, and git history scanning
- the Full tier: build, tests and AI passes
- `buildReportModel`, PDF and any other rendering
- Cloudflare code and result caching
- npm publishing and release automation
