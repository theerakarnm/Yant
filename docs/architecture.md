# Engine architecture

This page describes what exists today.
[`design/engine.md`](design/engine.md) is the target design, and [`design/roadmap.md`](design/roadmap.md) gives the build order.

## Package map

| Package | Name | Job | May use |
| --- | --- | --- | --- |
| `packages/contracts` | `@yant/contracts` | Zod schemas, inferred types, JSON Schema | web standards only |
| `packages/core` | `@yant/core` | `runAudit`: stages, SARIF normalize, dedup, fingerprint, scoring, stack detection, dependency file list | web standards only |
| `packages/scanners/gitleaks` | `@yant/scanner-gitleaks` | Describes the gitleaks command and its rules | web standards only |
| `packages/scanners/osv` | `@yant/scanner-osv` | Describes the osv-scanner command, turns its report into SARIF and finds dependencies it did not check | web standards only |
| `packages/sandbox` | `@yant/sandbox` | Copies the input, finds installed scanner data, starts processes, cleans up | Node APIs |
| `apps/cli` | `yant` | `yant scan <dir>` | Node APIs |
| `apps/runner` | `yant-runner` | `JobManifest` in, `AuditResult` out | Node APIs |

Dependencies point one way:

```text
apps/* -> sandbox, scanners/* -> core -> contracts
```

Scanners and `sandbox` never import each other.
A scanner depends on `@yant/core` and, if needed, on `zod`, and on nothing else.
The neutral packages must also run in Cloudflare Workers.
`tsconfig.neutral.json` loads no Bun or Node types and `biome.json` bans their modules and globals, so a mistake fails `bun run check`.

## Data flow

```text
directory
  -> sandbox: copy to a temp folder, compute contentHash
  -> core: detect the stack from package.json and Dockerfile names
  -> core: list manifests and lockfiles by name
  -> core: ask each adapter whether it applies
  -> sandbox: find the data an adapter needs
  -> core: ask each adapter for its command; sandbox runs them in parallel
  -> adapter: tool output -> SARIF
  -> core: validate SARIF -> merge duplicates -> fingerprint -> score
  -> core: validate the AuditResult against its schema
  -> app: write JSON
  -> sandbox: delete the temp folder
```

`auditDirectory` in `sandbox` joins these steps, and both apps call it.
`runAudit` in `core` does no I/O: it gets a workspace, a command runner, a lookup for scanner data, a clock and an id generator as ports.

## The scanned code is hostile

- Nothing in the scanned directory is executed, imported or installed.
- The original is only read. Links are not followed, and pipes and sockets are not opened.
- The copy leaves out `.git`, `node_modules`, `.next`, `dist`, files over 5 MB, and files that have both a binary extension and a NUL byte.
- Tools run in an engine-owned folder above the copy, so they never find the repo's own config or ignore files.
- Tools start without a shell and without host environment variables except `PATH`. On timeout the whole process group is killed.
- An adapter can add environment variables for its tool. When it tries to replace `PATH`, `HOME`, `TMPDIR` or `LANG`, the command does not start and the stage fails.
- What an adapter makes of a report can carry scanned content, so `core` checks every result against a strict schema. A bad value fails that stage and not the audit.
- `yant` starts Bun with `--config=/dev/null --no-env-file`. Without that, Bun would run `preload` scripts from a `bunfig.toml` in the scanned repo when somebody runs `yant scan .` there.

The CLI is not a container: the tool itself runs as the current user.
For stronger isolation use the image with `--network none`.

## Scanner data

Some tools compare the code with data that has to be installed first, such as a vulnerability database.
Today only the osv-scanner adapter does.
The `yant-scan` image contains the tool and its npm vulnerability database.

An adapter names its data with `dataId`.
The sandbox looks for `<data root>/<dataId>/data.json`:

| Field | Value |
| --- | --- |
| `publishedAt` | ISO datetime in UTC, with a final `Z` |
| `sha256` | 64 lowercase hexadecimal characters |
| `bytes` | A whole number above 0 |

- The adapter gets the folder as `dataDir`, and the stage records `publishedAt` as `dataPublishedAt`. A stage that fails or times out later has the date too.
- When the file is missing or not valid, the stage is `failed` and the tool never starts. A lookup that crashes has the same effect.
- A skipped stage looks nothing up.
- `sha256` and `bytes` are checked for their form only. The engine does not compare them with the installed files.

**The npm vulnerability database.** `bun run osv:db` downloads it from [OSV](https://osv.dev) into `<data root>/osv-npm`, about 226 MB.
`publishedAt` is the date the server gives for the file.
The script replaces an installed database only after the size, the checksum and the end of the zip are right.

The image build runs the same script and puts the result in `/opt/yant/data`, which is the data root there.
Root owns that folder, so a scan cannot change what it is compared with.

- `bun run image:scan` reuses a cached download, which can be old. It can even be older than the one from the last `image:scan:fresh`.
- `bun run image:scan:fresh` always downloads again. `bun run test:image` asks for it when the database is more than 7 days old.
- The `nightly` workflow builds with a fresh database and tests that image. It pushes no image, so it proves that a fresh build works but refreshes nothing for users.
- The licence of the database and the attribution it needs must be settled before the image goes to any registry.

**Data root.** It is `YANT_DATA_DIR`, or `.yant/data` in the home folder when the variable is missing or empty.
A relative path is an input error with exit code 2.

**The safe start.** Start `yant` and `yant-runner` directly, or with `bun --config=/dev/null --no-env-file <file>`.
The first line of each `main.ts` sets both flags for a direct start.
Without them Bun loads the `.env` files and the `bunfig.toml` of the current folder, and that folder can be the scanned repo.
A repo could then choose the data it is judged by, or run its own code in a `preload` script.
Both apps therefore ignore `YANT_DATA_DIR` unless Bun was started with both flags, spelled exactly like this, and without `--env-file`.
They print a warning when they ignore it, without its value.
The check is only there for a user who forgets the flags.
A `preload` script runs before the app and can fake the flags, so only the safe start protects against it.

## Results that do not overclaim

- A stage is `ok`, `failed`, `timeout` or `skipped`. Everything except a complete `ok` carries a `coverageNote`, and so does an `ok` stage that left files out.
- The adapter says what each exit code of its tool means. A code it does not list counts as a crash.
- A crash or an unreadable report is retried once. A timeout, a missing tool and missing data are not, because a second try would give the same result. For a known failure code the adapter decides.
- A tool can finish and still miss something. When the adapter reports that as a failure, the stage is `failed` but keeps its findings.
- `complete` is true when every stage that applies is `ok` and no language went unchecked.
- A category without a finished stage and without findings scores `null`, never 100.
- `light` is `null` when nothing critical or high was found, but the scan is not complete or no category was checked. Green would call unchecked code safe.
- A directory with no files to scan is an input error with exit code 2.

## Dependencies nobody checked

`core` recognises manifests and lockfiles of npm, Python, Go, PHP, Ruby, Rust and Java by file name alone.
The one exception is Python, where every `.txt` file directly inside a folder named `requirements` counts too.
The names are in `packages/core/src/dependency-files.ts`.
Only `package.json` is also read, as data.

- Every adapter lists the ecosystems it checks. An ecosystem that is in the repo but on no list gets its own `skipped` stage, for example `B2.dependencies.python`, and the scan is not complete.
- The stage of a scanner that does not apply is `skipped` too, but it leaves nothing unchecked and does not affect `complete`.
- The sandbox names every file it leaves out: too large, binary, unreadable, a link or a special file. These names count as well, or a lockfile that is too large would look like no lockfile. Files inside the excluded folders or an unreadable folder are not listed.
- A `package.json` without dependencies is not a gap, and neither is an old lockfile beside it. One that is broken or missing from the copy counts as one with dependencies.

The osv-scanner adapter lists npm, and no adapter lists another ecosystem.
Today every repo with dependency files of one of the other languages gets an incomplete scan.

## Findings

**Location.** A finding has a path, and lines when the tool gives them.
A result about a whole file has no line, and `core` never makes one up.

**Identity.** An adapter can say what a result is about, for example one version of a package.
Results of one tool and one file with the same identity are one finding, and results with different identities never merge.
Lines do not matter for either.

**Dedup.** The rules below are for results without an identity.
Within one tool, findings merge only when their regions overlap, so three keys on three lines stay three findings.
Across tools they merge when path and CWE match and the lines are at most three apart.
Without a line, only results of the same tool, rule and file merge.

Every merged finding keeps all its sources and evidence ids.
Its most serious result comes first and gives it the text, severity and package.

**Fingerprint.** A SHA-256 over tool, rule, path and the finding's own first line, with every value that could be a secret masked.
It has no line number, so it survives edits elsewhere in the file.
Identical lines get a counter.
With an identity it covers only tool, path and identity, so a reordered lockfile or one more advisory does not change it.

**Scoring.** Each category starts at 100 and loses severity times confidence, with a floor of 0.
One tool can take at most 50 points from a category, so a long list from one tool cannot hide what another one found.
A finding counts for its first source.
The light reads the findings and not the score, so the limit never changes it.
The weights in `packages/core/src/scoring.ts` are a first guess and not calibrated.

## Known limits

The limits of the dependency scan are in [`design/engine.md`](design/engine.md#known-limits-of-the-dependency-scan).

- gitleaks 8.30.1 skips some files by name, for example lock files, `*.svg` and names that contain `.br`. The stage then says how many bytes were skipped, but not which files.
- gitleaks 8.30.1 has no rule for the newer Supabase secret keys or for passwords inside database URLs.
- Files in UTF-16 are copied, but gitleaks does not match secrets in them.
- When the first of two identical lines is fixed, the second one takes over its fingerprint.
- The amd64 image does not run under QEMU on Apple silicon, because Bun crashes there. Use Rosetta or an amd64 machine.

## Not built yet

[`design/engine.md`](design/engine.md) marks every stage, tool and component as `Built`, `Planned` or `Open`.
What is missing is a decision, not a gap to fill with placeholders.
