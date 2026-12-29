# Engine design

This is the target design of the Yant engine and the reference for all engine work.
[`architecture.md`](../architecture.md) describes what exists today, [`contracts.md`](../contracts.md) describes the contracts for a host, and [`roadmap.md`](roadmap.md) gives the build order.

Every stage, tool and component has one status:

| Status | Meaning |
| --- | --- |
| `Built` | It exists in this repository, and the row or line links to it. |
| `Planned` | It is decided and has a roadmap step. |
| `Open` | It needs a decision first. Do not build it. |

Q1 to Q22 refer to [Open questions](#open-questions) and [Answered questions](#answered-questions).

## Purpose and principles

The engine takes the source code of a web app and returns findings, scores and a list of what it could not check.
It serves two tiers.
`basic` is a static scan that never runs the scanned code.
`full` adds deeper scans, a build and test run in a sandbox, and AI passes.

1. **Deterministic tools come before AI.** Tools give evidence that can be reproduced, and AI filters, explains and looks for what tools cannot see.
2. **Full builds on Basic.** Results of the same content are reused, so the same scan does not run twice.
3. **Any stage may fail without failing the audit.** The gap is recorded and reported, because a scan that did not happen must never look clean.
4. **The scanned code is hostile.** Everything read from it is data, never an instruction or a configuration.

## Boundaries

The engine is a set of packages, a CLI and container images.
A host is whatever calls them: a person at a terminal, a CI job or a service.

| The engine does | The host does |
| --- | --- |
| Scan, normalize, merge, score | Fetch the code, including any clone that needs a credential |
| Check AI output against the files | Supply the AI passes of the Full tier and make the model reachable |
| Return JSON | Store, cache, render and deliver results |
| Record what it did not check | Order the stages, enforce the network policy, destroy the container |

What the engine expects from its host:

- **One container per job, used once.** A reused container could leak one repo into the audit of another.
- **Input and output as files.** The host mounts a store, passes a `JobManifest` and reads back an `AuditResult`, or an `AuditFailure` when the input is rejected.
- **No credentials in the container or the manifest.** Code from the scanned repo runs in the same container during F2 and could use them.
- **A stronger isolation layer for the Full tier,** such as a kernel boundary, because F2 runs code nobody has reviewed.
- **Network closed by default, and opened per stage:**

| Stage | Network | Why | Status |
| --- | --- | --- | --- |
| B0-B3 scan | None | Tools and databases are in the image, so nothing can leave | `Built`: [image test with `--network none`](../../images/scan/image.test.mts) |
| B4 Basic summary | Not in the container | The host makes the model call, so the scan container stays closed | `Planned` |
| F1 deep scan | None | Same as B0-B3 | `Planned` |
| F2 build and test | Package registries only | Dependencies must be installed, and the model API stays closed to the code that runs here | `Planned` |
| AI passes | The API of the chosen model only | The host adds the key outside the container and checks the spending limit on every request | `Planned` |

Outside this repository: accounts, orders, delivery, rendering, storage, job orchestration and human review.
Testing a deployed site (DAST) is not part of the first version, because it needs proof of domain ownership and carries legal risk.

## Pipeline and stages

```text
Basic:  B0 intake -> B1 stack -> B2 scan -> B3 normalize -> B4 summary
Full:   F0 fetch -> F1 deep scan -> F2 build and test -> AI passes -> merge and score
```

All tools of a stage run in parallel.
AI passes start only after every tool has finished, because their input is the tool results.

| Stage | What it does | Status |
| --- | --- | --- |
| B0 directory intake | Copies a directory, applies exclusions and limits, computes the content hash | `Built`: [`workspace.ts`](../../packages/sandbox/src/workspace.ts) |
| B0 zip intake | Checks and unpacks an archive, then continues as for a directory | `Built`: [`zip.ts`](../../packages/sandbox/src/zip.ts) |
| B1 stack, first signals | Detects JavaScript, TypeScript, Next.js and Docker | `Built`: [`stack.ts`](../../packages/core/src/stack.ts) |
| B1 dependency files | Lists manifests and lockfiles by name, and reports every ecosystem that no scanner checks | `Built`: [`dependency-files.ts`](../../packages/core/src/dependency-files.ts) |
| B1 stack, other signals | Languages, frameworks, databases, auth providers and deploy targets | `Planned`, with the scanner that needs them |
| B2 secrets | Runs gitleaks on the current files | `Built`: [`gitleaks`](../../packages/scanners/gitleaks/src/index.ts) |
| B2 dependencies | Runs osv-scanner on npm lockfiles, without installing anything | `Built`: [`osv`](../../packages/scanners/osv/src/index.ts) |
| B2 code rules | Runs Semgrep with Yant's own rules | `Planned`, step 4 |
| B2 quick config checks | Committed `.env` files, CORS `*`, debug flags, a service role key in client code, tables created without RLS | `Planned`, step 4 (Q10) |
| B3 normalize | Validates SARIF, merges duplicates, fingerprints, scores | `Built`: [`run-audit.ts`](../../packages/core/src/run-audit.ts) |
| B3 test-file filter | Leaves out findings in tests, fixtures and examples | `Open` (Q11) |
| B4 Basic summary | One model call that picks the top three findings | `Planned`, step 5 |
| F0 fetch | Compares the content hash with the Basic result: equal means reuse, different means B0-B3 run again | `Planned`, step 6 (Q4) |
| F1 deep scan | Git history, IaC and database checks, then code quality tools | `Planned`, steps 6 and 8 |
| F2 build and test | Installs, builds, runs existing tests with coverage, measures bundle size and page performance | `Planned`, step 9 (Q1) |
| F2 query measurement | Runs `EXPLAIN` on the temporary database | `Open` (Q17) |
| AI passes | The host supplies the passes, the engine runs them with `runPass()` | `Planned`, step 7 |
| Merge and score | The host calls `core` to merge tool and AI findings and score them again | `Planned`, step 7 |

F2 installs with lifecycle scripts switched off first, because an install script is the easiest way for a package to run code.
A step that fails in F2 is a result, not an engine error: "the build fails" and "there are no tests" are readiness findings.

## Contracts

The Zod schemas are the only definition, and types and JSON Schema are generated from them.
This page links to them and does not repeat fields.

| Contract | Between | Status |
| --- | --- | --- |
| [`JobManifestV1`](../../packages/contracts/src/job-manifest.ts) ([JSON Schema](../../packages/contracts/schemas/job-manifest.v1.json)) | host -> `yant-runner` | `Built` |
| [`AuditResultV1`](../../packages/contracts/src/audit-result.ts) ([JSON Schema](../../packages/contracts/schemas/audit-result.v1.json)) | engine -> host | `Built` |
| [`AuditFailureV1`](../../packages/contracts/src/audit-failure.ts) ([JSON Schema](../../packages/contracts/schemas/audit-failure.v1.json)) | engine -> host, instead of a result | `Built` |
| [`JobOutputV1`](../../packages/contracts/src/job-output.ts) ([JSON Schema](../../packages/contracts/schemas/job-output.v1.json)) | a result or a failure, as a host finds it | `Built` |
| [`Finding` and `Evidence`](../../packages/contracts/src/finding.ts) | inside `AuditResultV1` | `Built` |
| [`ScannerAdapter`](../../packages/core/src/scanner.ts) | scanner -> `core` | `Built` |
| [`AuditPorts`](../../packages/core/src/ports.ts) | `core` -> sandbox | `Built` |
| AI pass output, sent through the `submit_findings` tool | AI pass -> `core` | `Planned`, step 7 |
| [`ReportModelV1`](../../packages/contracts/src/report-model.ts) ([JSON Schema](../../packages/contracts/schemas/report-model.v1.json)) | `buildReportModel` -> renderer | `Built` |

Rules:

- Every top-level payload has a `schemaVersion`, so a reader can reject what it does not know.
- The manifest is strict and rejects unknown fields at every level, so a credential does not go unnoticed.
- Readers of everything the engine returns ignore unknown fields, so a new optional field needs no new version.
- What an adapter says about a finding is checked against a strict schema, so an adapter cannot set a field that belongs to `core`.
- Every finding needs evidence: the id of a tool result, or a path, lines and quoted code.

[`contracts.md`](../contracts.md) says which changes need a new version and what a host has to check itself.
The answers to Q2, Q4, Q5, Q6 and Q13 say how the planned parts of this design fit into v1.

## Scanner adapters and tool matrix

An adapter describes a command and translates the output.
It never runs anything, so all process handling and all safety rules stay in one place.
[`adding-a-scanner.md`](../adding-a-scanner.md) explains how to write one.

SARIF 2.1.0 is the common format, because most scanners can write it.
Versions are pinned in the adapter and in the image, because an unpinned tool changes results without a code change.

| Tool | Finds | Stage | Image | Status |
| --- | --- | --- | --- | --- |
| [gitleaks](https://github.com/gitleaks/gitleaks) | Secrets in current files | B2 | `yant-scan` | `Built`: [adapter](../../packages/scanners/gitleaks/src/index.ts) |
| [osv-scanner](https://github.com/google/osv-scanner) | npm packages with known vulnerabilities | B2 | `yant-scan` | `Built`: [adapter](../../packages/scanners/osv/src/index.ts) |
| [Semgrep CE](https://semgrep.dev/docs/) with Yant's rules | Injection, XSS, unsafe `eval`, auth patterns, mistakes typical for AI-written code | B2 | `yant-scan` | `Planned`, step 4 |
| Semgrep taint rules | Data flow from input to a dangerous call, per stack | F1 | `yant-deep` | `Open` (Q17) |
| [splinter](https://github.com/supabase/splinter) | RLS switched off, loose grants, foreign keys without an index | F1 | `yant-deep` | `Planned`, step 6 |
| [Trivy](https://trivy.dev/docs/latest/guide/scanner/misconfiguration/) `config` | Unsafe Dockerfile, compose and cloud config | F1 | `yant-deep` | `Planned`, step 6 |
| [hadolint](https://github.com/hadolint/hadolint) | Dockerfile mistakes | F1 | `yant-deep` | `Planned`, step 6 |
| [TruffleHog](https://github.com/trufflesecurity/trufflehog) | Secrets in git history | F1 | `yant-deep` | `Planned`, step 6 (Q7) |
| [knip](https://knip.dev) | Unused files, exports and dependencies | F1 | `yant-deep` | `Planned`, step 8 |
| [jscpd](https://github.com/kucherenko/jscpd) | Duplicated code | F1 | `yant-deep` | `Planned`, step 8 |
| [lizard](https://github.com/terryyin/lizard) | Functions that are too complex | F1 | `yant-deep` | `Planned`, step 8 |
| `tsc --noEmit` | Type errors | F1 | `yant-deep` | `Planned`, step 8 |
| The project's own test runner | Failing tests, coverage | F2 | `yant-deep` | `Planned`, step 9 |
| [Lighthouse CI](https://web.dev/articles/lighthouse-ci) | LCP, CLS, TBT, resource size | F2 | `yant-deep` | `Planned`, step 9 |
| [Checkov](https://www.checkov.io), [Bandit](https://bandit.readthedocs.io), [ESLint security plugin](https://github.com/eslint-community/eslint-plugin-security), ESLint, [Ruff](https://docs.astral.sh/ruff/), [fallow](https://docs.fallow.tools) | IaC, Python, JavaScript lint, code quality | F1 | `yant-deep` | `Open` (Q17) |

Known behavior that an adapter handles or has to handle:

- **osv-scanner:** `--offline` uses a local database and sends nothing out ([docs](https://google.github.io/osv-scanner/usage/offline-mode/)). Its SARIF has no line numbers ([source](https://github.com/google/osv-scanner/blob/main/internal/output/sarif.go)) and does not say which packages are for development only, so the adapter reads the JSON report and builds the SARIF for `core` itself. A repo can add packages, hide lockfiles or ignore vulnerabilities with files of its own, so the adapter switches those files off and tests it. The exit code does not tell whether every lockfile was read, so the adapter compares the report with the list of dependency files.
- **Semgrep:** a repo can hide code with `.semgrepignore` and `nosemgrep` comments ([docs](https://semgrep.dev/docs/ignoring-files-folders-code)), so both must be switched off and tested. The rules published by Semgrep may not be offered to others as a service ([license](https://semgrep.dev/legal/rules-license/)), so the engine ships only its own rules in `rules/semgrep/`.
- **splinter:** it is a SQL query, so it needs a temporary Postgres with the repo's migrations applied. It checks structure and cannot tell whether a policy is correct ([explanation](https://www.guardlayer.io/blog/supabase-security-advisor)). That part belongs to the AI passes.
- **Trivy:** its config checks are embedded in the binary and work without network ([docs](https://trivy.dev/docs/latest/guide/advanced/air-gap/)).
- **hadolint:** inline ignore comments need `--disable-ignore-pragma` ([docs](https://github.com/hadolint/hadolint#inline-ignores)).
- **TruffleHog:** it clones a local repo before scanning to avoid a malicious git config. Never pass `--trust-local-git-config` ([docs](https://github.com/trufflesecurity/trufflehog#readme)).
- **knip:** its plugins load the repo's config files dynamically, which runs code from the repo ([docs](https://knip.dev/explanations/plugins)). It falls under Q1.
- **Lighthouse CI:** single runs vary, so it runs several times and uses the median ([docs](https://web.dev/articles/lighthouse-ci)).

SAST cannot see missing business logic such as an absent ownership check ([course notes](https://web.cecs.pdx.edu/~dmcgrath/courses/Su26/secdevops/sast.html)).
This is why the Full tier has AI passes and why a clean Basic result is not proof of safety.

### Known limits of the dependency scan

osv-scanner reads lockfiles, and the engine never looks at what is really installed.

- **The scan trusts the versions written in a lockfile.**
  It does not compare them with `package.json`, so an edited lockfile can hide a vulnerable package.
- **`portal:` and `link:` folders in a `yarn.lock` of Yarn 2 or later are skipped without a note.**
  Yarn gives them the same version as the repo's own packages, also when the folder holds somebody else's code.
- **A git URL without a commit is matched like a registry package,** by its name, and by its version when the lockfile has one.
  The code behind the URL can differ from the published package.
  A git package with a commit is reported as not checked.
- **A vendored `file:` tarball in a `package-lock.json` or `pnpm-lock.yaml` is never matched,** and next to other packages there is no note about it.
  In a `yarn.lock` or `bun.lock` it is matched like a registry package.
- **A package that `bun.lock` takes from a tarball URL is never matched,** because the tool reports it without a version.
  There is no note either, because only a `package-lock.json` tells whether a package without a version comes from the registry.
- **`fixedVersion` can still be vulnerable.**
  For each advisory the adapter takes the lowest fixed version above the installed one, and then the highest of these.
  It does not check that version again, and an advisory can have a second affected range that contains it.
  The field is absent when one advisory has no such version, or when the installed version is not strict semver.
- **A report over 20 MiB fails the stage and its findings are lost.**
  The limit is the same for every tool.
  A very large lockfile, or a large one with many vulnerable packages, can reach it.
- **.NET and Dart dependencies are not noticed,** like those of every other language without a row in [Stack-based tool selection](#stack-based-tool-selection).
  A repo with only these can get a complete scan and a green light.
- **A `pnpm-workspace.yaml` without a `package.json` beside it is not seen as a workspace.**
  Its packages are then reported as not checked, although the lockfile covers them.
- **A workspace root with a readable lockfile covers every folder below it.**
  The patterns for its members are not read, so an app in there that is no member and has no lockfile is not reported.

How packages for development only are treated today:

- A high or critical advisory about such a package counts as `medium`, except when it is malware.
- Every package in a `pnpm-lock.yaml` counts as production, because the tool can mark one as development only although production uses it too.
- Every package in a `yarn.lock` or `bun.lock` counts as production, because the tool reports no such mark for these files.

## Stack-based tool selection

B1 builds a [`StackProfile`](../../packages/contracts/src/audit-result.ts) from file names and manifests, which are parsed as data.
Each adapter answers `appliesTo(target)`, where the target holds the stack, the dependency files and the size of the copy.
A scanner that does not apply is recorded as `skipped`.
This keeps irrelevant rules out of the result and makes the choice visible.

| Signal | Sets | Turns on | Status |
| --- | --- | --- | --- |
| Any repo | - | gitleaks | `Built`: [adapter](../../packages/scanners/gitleaks/src/index.ts) |
| `package.json`, with `typescript` or `next` as a dependency | language, framework | Nothing yet | `Built`: [`stack.ts`](../../packages/core/src/stack.ts) |
| A file named `Dockerfile` | `hasDocker` | Nothing yet; later hadolint and Trivy | `Built`: [`stack.ts`](../../packages/core/src/stack.ts) |
| A `package.json` with dependencies, or an npm lockfile without a `package.json` beside it | - | osv-scanner | `Built`: [`coverage.ts`](../../packages/scanners/osv/src/coverage.ts) |
| A manifest or lockfile of Python, Go, PHP, Ruby, Rust or Java | - | Nothing; a `skipped` stage says that nobody checked it, and the scan is not complete. Python tools are Q17 | `Built`: [`dependency-files.ts`](../../packages/core/src/dependency-files.ts) |
| `supabase/` | database, auth provider | RLS rules, splinter | `Planned`, steps 4 and 6 |
| `firebase.json`, `prisma/schema.prisma`, `next.config.*` | database, framework | Rules for that stack | `Planned`, step 4 (Q9) |

## Workspace and sandbox safety

| Component | Rule | Status |
| --- | --- | --- |
| Copy | Tools see a temporary copy, and the original is only read | `Built`: [`workspace.ts`](../../packages/sandbox/src/workspace.ts) |
| Exclusions | Vendor folders, build output, binary files and very large files are left out and named or counted in `coverageNote`; `.git` and the metadata of macOS are left out without a note | `Built`: [`source-copy.ts`](../../packages/sandbox/src/source-copy.ts) |
| Limits | Maximum file count and total size, and for a zip also its size, entries, paths and time | `Built`: [`limits.ts`](../../packages/sandbox/src/limits.ts) |
| Limits per job | One set of defaults, and a host can only lower them in the manifest, for example for Basic (Q21) | `Built`: [runner](../../apps/runner/src/main.ts) |
| Safe unzip | Rejects paths that leave the target folder, archives that contradict themselves and input above a limit; leaves links out with a note | `Built`: [`zip.ts`](../../packages/sandbox/src/zip.ts), [`zip-directory.ts`](../../packages/sandbox/src/zip-directory.ts) |
| Content hash | SHA-256 over the paths and contents that were copied | `Built`: [`source-copy.ts`](../../packages/sandbox/src/source-copy.ts) |
| Command runner | No shell, no host environment except `PATH`, time limit per process group, capped output | `Built`: [`command.ts`](../../packages/sandbox/src/command.ts) |
| Clean-up | The copy is deleted after the audit, also when the input is rejected and on Ctrl-C | `Built`: [`temp-folder.ts`](../../packages/sandbox/src/temp-folder.ts) |
| `yant scan <dir\|zip>` | Runs Basic on a directory or a zip file and writes JSON | `Built`: [CLI](../../apps/cli/src/main.ts) |
| `yant scan --deep` | Runs the deep stages from the CLI | `Open` (Q16) |
| `yant-runner`, stage `scan` | Reads a manifest, writes a result or a failure in one step | `Built`: [runner](../../apps/runner/src/main.ts) |
| `yant-runner`, stages `deep` and `ai-pass` | The same for the Full tier | `Planned`, steps 6 and 7 |
| `yant-scan` image | Static scanners, the npm vulnerability database and the runner, not as root | `Built`: [Dockerfile](../../images/scan/Dockerfile) |
| `yant-deep` image | Everything in `yant-scan` plus deep tools, Postgres and build tools | `Planned`, step 6 |
| Database refresh | A scheduled workflow builds the image with a new database and tests it. It publishes nothing, so a host builds its image again when it wants newer data (Q19) | `Built`: [`nightly.yml`](../../.github/workflows/nightly.yml) |

Decisions:

- **Vulnerability databases are baked into the image.** The scan stage can then run without any network, and is faster.
- **There are two images.** Basic stays small, and only Full carries a database server and build tools.
- **The content hash ignores excluded files.** Reinstalling dependencies does not change the result.
- **A host may cache a stage** by content hash, stage, tool version, ruleset version and `dataPublishedAt`. Without that date a cached result would hide a new vulnerability. One gap is not solved in v1: the content hash covers copied files only, so it stays the same when a lockfile is added that is a link or too large to copy. A new scan reports that lockfile as not checked, and a cached result does not ([Q22](#answered-questions)).

## AI harness

Nothing in this section is built.
The code belongs in `packages/ai` (`Planned`, step 7, Q8).

### Basic summary

Status: `Planned`, step 5.

- One call with a small model. The host makes the call, and the engine supplies the input and checks the output.
- The input is the `StackProfile` and the normalized findings, never the repository.
- The output is JSON: the top three findings, each with one or two Thai sentences about the business impact.
- Thai texts are prepared per rule ([gitleaks example](../../packages/scanners/gitleaks/src/rules.ts)). The model only orders and polishes them, which keeps the text predictable.

### `runPass()`

Status: `Planned`, step 7.

`runPass()` runs one AI pass with [Pi](https://pi.dev/docs/latest/cli) through its [SDK](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md).
Pi was chosen because one `provider/id` value selects the model, so a pass does not depend on one vendor.
The host supplies the pass: its prompt, model and limits.
The engine does not contain the Full passes.

- **One goal per pass.** A small pass can be checked and repeated on its own.
- **Structured output.** The only way to return a result is the `submit_findings` tool, which validates the schema and ends the pass.
- **Limits.** Pi has no option for a schema, a turn limit or a spending limit, so `runPass()` adds them. At 80% of a limit it tells the model to submit, and at 100% it stops. It stops between turns, so it can exceed a limit by one turn. The hard limit is the host's.

### Guardrails

Status: `Planned`, step 7.

- The only tools are `read`, `grep`, `find`, `ls` and `submit_findings`. There is no shell and no write access, because everything that has to run already ran in F1 and F2.
- Nothing is loaded from the scanned repo: no `CLAUDE.md`, `AGENTS.md`, `.pi/`, `.claude/`, `.agents/` or `.mcp.json`. By default Pi discovers such files, so `runPass()` passes an empty `ResourceLoader` and in-memory sessions and settings. A test uses a repo with hostile versions of these files.
- The prompt says that repo content is data. Text that tries to instruct an AI is reported as a finding.
- `rg` and `fd` are installed in the image. Without `fd`, Pi tries to download it, and that fails without network.
- Skills live in the image, never in the scanned repo. A third-party skill is forked, pinned, checked for its license and stripped of anything that runs an exploit.
- Filesystem and network isolation are both required, because an agent under prompt injection needs only one gap to leak data ([docs](https://code.claude.com/docs/en/sandboxing)).
- A new model must pass the golden fixtures first.

### Evidence check

Status: `Planned`, step 7.

- Every AI finding needs `evidenceIds` from a tool, or `codeEvidence` with path, lines and quoted code.
- `core` compares the quote with the file and drops the finding when they differ. This removes invented findings without trusting a second model.
- A finding with only `codeEvidence` starts as `needs_review`, because no tool confirmed it (Q6).

## Scoring

| Rule | Why | Status |
| --- | --- | --- |
| Four categories start at 100 and lose points by severity and confidence of open findings | One number per topic is easy to follow | `Built`: [`scoring.ts`](../../packages/core/src/scoring.ts) |
| One tool can take at most 50 points from a category. The light ignores this limit | A long list from one tool must not hide what another one found | `Built`: [`scoring.ts`](../../packages/core/src/scoring.ts) |
| One critical finding is red, one high finding is amber, otherwise green | An average could look good next to a serious hole | `Built`: [`scoring.ts`](../../packages/core/src/scoring.ts) |
| The overall score is the lowest score of the checked categories | An average could hide the weak one | `Built`: [`scoring.ts`](../../packages/core/src/scoring.ts) |
| `null` when nothing checked a category, or when an incomplete scan found nothing serious | Unchecked must not look clean | `Built`: [`scoring.ts`](../../packages/core/src/scoring.ts) |
| Weights calibrated against real audits | Today's weights are a first guess | `Planned`, step 5 |
| Pass/fail standard: a checklist where every item is passed, failed or not checked | A reader can compare it with a public standard | `Planned`, step 5 (Q12) |

The standard follows [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/).
The target is all of level 1, plus the level 2 items on authentication, access control and data protection, because AI-written apps often fail there.
ASVS levels are cumulative, so level 2 includes level 1 ([overview](https://quality.arc42.org/standards/owasp-asvs)).

### Dedup and fingerprint

| Rule | Why | Status |
| --- | --- | --- |
| Findings from different tools with the same path, CWE and nearby lines become one, and every source is kept | One problem should be listed once | `Built`: [`dedup.ts`](../../packages/core/src/dedup.ts) |
| All advisories about one version of a package in one lockfile become one finding | The fix is one upgrade | `Built`: [`dedup.ts`](../../packages/core/src/dedup.ts), [`results.ts`](../../packages/scanners/osv/src/results.ts) |
| Agreement between tools raises confidence | Two independent tools are rarely wrong together | `Open` (Q18) |
| A fingerprint contains no line number | A later scan can match a finding after the code moved | `Built`: [`fingerprint.ts`](../../packages/core/src/fingerprint.ts) |

## Report model

Status: `Built`: [`build-report-model.ts`](../../packages/report/src/build-report-model.ts).

`buildReportModel(result, tier)` turns an `AuditResult` into the data a renderer needs.
`tier` is `simple` or `full` and names the report, not the checks that ran.
Each report is built from its own list of fields, because a field that is only hidden by a template still reaches the reader.
Rendering is the host's job.

| Data | `simple` | `full` |
| --- | --- | --- |
| Project label, date, `light`, whether the scan was complete | Yes | Yes |
| `contentHash` | No | Yes |
| Score | Overall score | Overall score and per category |
| Number of open findings by category and severity | Yes | Yes |
| Findings | The three most serious open ones, each with general texts that name nothing from the scanned code | All, each with its status, `titleTh`, `impactTh`, `package` and `cwe` |
| `location`, evidence with tool and rule | No | Yes |
| `fix`, including `effort` | No | When the finding has one |
| Standard checklist | No | `Planned`, step 5 |
| Scope | States that it was an automated static scan, and how many stages have a gap | The same, with every stage, its versions and its `coverageNote` |

Findings are ordered by severity, then confidence, then fingerprint.
A missing verdict must stay visible in both reports: `light: null` is never shown as green.
The report adds no source of secrets: the tools leave the secret out of a finding, and the model has no `codeEvidence`.

## Failure handling

| Case | Behavior | Status |
| --- | --- | --- |
| A tool crashes or writes an unreadable report. Every exit code that the adapter does not list is a crash | One retry, then `failed` with a `coverageNote` | `Built`: [`run-audit.ts`](../../packages/core/src/run-audit.ts) |
| A tool ends with an exit code that its adapter lists as a failure | `failed` with the note of the adapter. The report stays closed, and the adapter decides about a retry | `Built`: [`run-audit.ts`](../../packages/core/src/run-audit.ts), [`osv`](../../packages/scanners/osv/src/index.ts) |
| A tool times out or is not installed | No retry, because the result would be the same | `Built`: [`run-audit.ts`](../../packages/core/src/run-audit.ts) |
| The database of a tool is not installed | `failed` with a `coverageNote`, and the tool never starts | `Built`: [`run-audit.ts`](../../packages/core/src/run-audit.ts) |
| A tool finishes, but a dependency file or a package was not checked | `failed` with a `coverageNote`, no retry, and the findings stay | `Built`: [`coverage.ts`](../../packages/scanners/osv/src/coverage.ts) |
| An adapter throws | Its stage is `failed`, and the other scanners finish | `Built`: [`run-audit.ts`](../../packages/core/src/run-audit.ts) |
| The time budget of the job runs out | Remaining work ends as `timeout`, and finished stages are kept | `Built`: [`run-audit.ts`](../../packages/core/src/run-audit.ts) |
| A tool skips files on its own | The stage stays `ok` with a `coverageNote` | `Built`: [`gitleaks`](../../packages/scanners/gitleaks/src/index.ts) |
| The input is read and rejected, for example an unsafe zip or one above a limit | Exit code 3, and the runner writes an `AuditFailure` with a stable code | `Built`: [`input-error.ts`](../../packages/sandbox/src/input-error.ts), [runner](../../apps/runner/src/main.ts) |
| Wrong usage, an invalid manifest, a missing input or an engine error | Exit code 2 and no result | `Built`: [CLI](../../apps/cli/src/main.ts), [runner](../../apps/runner/src/main.ts) |
| A step in F2 fails | A readiness finding, and the audit continues | `Planned`, step 9 |
| AI output does not match the schema | One retry with the error attached, then the pass is `failed` with a `coverageNote` | `Planned`, step 7 |
| An AI pass reaches its limit | It stops, and valid partial results are kept with a `coverageNote` | `Planned`, step 7 |

Default time limits, to be tuned with real audits:

| Limit | Basic | Full |
| --- | --- | --- |
| One tool | 3 minutes, `Built`: [`scanner.ts`](../../packages/core/src/scanner.ts) | 15 minutes, `Planned` |
| Build and test | - | 30 minutes, `Planned` |
| Whole job | 10 minutes | 90 minutes |

The whole-job limit comes from the host as `budget.maxMinutes` in the manifest (`Built`: [runner](../../apps/runner/src/main.ts)).
It limits the unpacking of a zip and then, counted again from zero, all tools together.
Copying a directory has no limit, so a host that needs a hard one stops the container itself.
The engine has no default of its own, so the 10 and 90 minutes are what a host should send.
Logs contain progress and metadata only, never scanned code or secrets.

## Differences from the original design

The original design had two generations.
Where they disagree, this page follows the newer one: databases are baked into the image, the Basic summary runs outside the container, and no credential enters the container.

For parts that exist, this page describes the code:

| Topic | Original design | Code today |
| --- | --- | --- |
| Link in a zip | The archive is rejected | The link is left out with a note, as in a directory |
| Result delivery | The container notifies the host | The runner writes a file, and its exit code is the signal |
| Manifest schema | Unknown fields allowed | Strict, unknown fields rejected |
| Stack detection | Many manifests and config files | `package.json` and Dockerfile names |
| Finding filter | Findings in tests, fixtures and examples are dropped | Kept |
| Fingerprint | Rule, path and normalized surrounding code | Tool, rule, path, masked first line, and a counter for identical lines. For a package: tool, path, name and version |
| Agreement between tools | Raises confidence | The most serious report wins, and confidence stays the same |
| Secrets | Masked, with the last four characters visible | Never in the result, not even in part |
| Retry | Once for every tool failure | Not after a timeout, for a missing tool or database, or for a failure the adapter marks as final |
| Coverage note | When a stage fails or is skipped | Also on an `ok` stage that left something out |
| Traffic light | Red, amber, green | Also `null` when the scan was incomplete |
| Score weights | In a config file | A constant in the code |
| Ruleset version | Part of the cache key | Not recorded |

## Adapter verdict

osv-scanner is the second scanner, so it shows whether `ScannerAdapter` fits a tool that is not like gitleaks.

**Verdict: Pass with fixes.**

- It is not a plain pass, because existing parts changed: members of the interface were replaced, a location can have no line, and the score has a limit per tool.
- These changes are general, and gitleaks runs on the same changed interface and scoring.
- It is not a fail: a search of `core`, `sandbox` and the apps found no branch for one tool, no second adapter interface and no way around `runAudit`.
- A [test](../../apps/cli/test/osv.test.ts) checks that code in `core` and `sandbox` names no scanner outside a comment, and that each app names one only to register it.

Two things are worth knowing before the contract freeze.
`core` knows the file names of npm and its workspaces, which are facts about the ecosystem and not about a tool, but only the osv-scanner adapter reads `workspaceRoot` today.
gitleaks uses none of the added parts for databases, packages and identities, so only one real tool has tried them.

Every shared change the second adapter needed, outside `packages/scanners/osv`:

| File | Reason | Would Semgrep need it too? |
| --- | --- | --- |
| `packages/contracts/src/audit-result.ts` | A stage records the date of its database | No, its rules have no such date |
| `packages/contracts/src/finding.ts` | A finding names a package, its versions and its CVE ids | No |
| `packages/contracts/src/common.ts` | A location can have no line | No, it reports lines |
| `packages/contracts/schemas/audit-result.v1.json` | Generated from the three files above | No |
| `packages/core/src/scanner.ts` | `describe` gets the whole result, `exitCodes` replaces the list of good codes, `coverage` can fail a stage, and `appliesTo` gets the dependency files | In part: `coverage` for files it could not parse, and `exitCodes` for its [documented failures](https://semgrep.dev/docs/cli-reference) |
| `packages/core/src/scanner.ts` | New members: `ecosystems`, `dataId`, `dataDir`, `sourceRoot` and `env` | Only an empty `ecosystems` |
| `packages/core/src/run-audit.ts` | A failed stage can keep its findings, and an adapter that throws fails only its own stage | Yes |
| `packages/core/src/run-audit.ts` | Looks up the database, and adds a stage for every ecosystem nobody checks | No |
| `packages/core/src/dependency-files.ts`, `stack.ts` | Lists manifests and lockfiles, and reads each `package.json` once for both | No |
| `packages/core/src/sarif.ts` | Checks what `describe` returns, because it can now hold text from the report | Yes |
| `packages/core/src/sarif.ts`, `dedup.ts`, `fingerprint.ts` | A result without a line, and an identity that decides what merges | No |
| `packages/core/src/scoring.ts` | One tool takes at most 50 points from a category | Yes |
| `packages/core/src/ports.ts`, `index.ts` | The new port, the new workspace fields and the new types | No |
| `packages/sandbox/src/command.ts` | Adds variables for a tool, and opens a report only after an exit code that allows it | In part: the exit codes |
| `packages/sandbox/src/scanner-data.ts`, `data-root.ts`, `audit-directory.ts`, `index.ts`, `package.json` | Finds an installed database, and checks its description with `zod` | No |
| `packages/sandbox/src/workspace.ts` | Names the files it leaves out, and gives the absolute path of the copy | No |
| `packages/scanners/gitleaks/src/index.ts` | Moved to the changed interface | No, it starts with that interface |
| `apps/cli`, `apps/runner`: `src/main.ts`, `package.json` | Registers the adapter, and picks the data folder | In part: the registration |
| `images/scan/Dockerfile` | Installs the tool and its database | In part: the tool |
| `scripts/fetch-osv-db.mts`, `.dockerignore` | Downloads the database for the image and for local use | No |
| `.github/workflows/engine.yml` | Installs the tool for the tests, and can build with a new database | In part: the tool |
| `.github/workflows/nightly.yml` | Builds with a new database every night | No |
| `package.json` | Commands to download the database, and `test:image` runs every image test | No |
| `biome.json` | Checks the invented advisories | No |
| `bun.lock` | The new package | Yes |
| `fixtures/osv-db` | An invented database, because the real one changes every day | No |
| `fixtures/repos` | A lockfile for each sample repo, so its scan stays complete | No |
| Tests in `packages/contracts`, `packages/core`, `packages/sandbox`, `packages/scanners/gitleaks` and `scripts` | Cover the changes above | In part: for what it uses |
| Tests in `apps/cli`, `apps/runner` and `images/scan` | Scan with both tools, in the CLI, the runner and the image | Yes, cases of its own |
| `AGENTS.md`, `README.md`, `docs` | Describe the interface, the tool and its limits | In part: the tool and its limits |

The last column is an estimate, because no Semgrep adapter exists yet.

## Open questions

Each question names the roadmap step that needs the answer.

| | Question | Needed by |
| --- | --- | --- |
| Q1 | Hard rule 1 in [`AGENTS.md`](../../AGENTS.md) says scanned code is never executed. F2 executes it, splinter needs the repo's migrations, and knip loads its config. Is there an exception for `yant-deep` only? The rule stands until a human approves one. | Step 6 |
| Q7 | TruffleHog needs git history, but the workspace leaves out `.git`. How does history reach the container? Verifying a secret with its provider needs network and consent: is it left out? | Step 6 |
| Q8 | `packages/ai` needs Pi as a dependency and read access to files. Today `zod` is the only runtime dependency besides `yauzl` in `packages/sandbox`, and only `sandbox` and `apps/*` may touch files. Which rule changes? | Step 7 |
| Q9 | Which stacks does the first version support? The original suggests JavaScript and TypeScript with Next.js or Vite, and Supabase or Firebase. | Step 4 |
| Q10 | Are quick config checks Semgrep rules, or a check inside the engine? An adapter can only describe a command. | Step 4 |
| Q11 | Are findings in tests and fixtures dropped, lowered or marked? A real secret in a test file is still leaked, and a dropped finding needs a `coverageNote`. | Step 4 |
| Q12 | Who maps rules to ASVS items, which level 2 items are included, and where does the checklist live in the result? | Step 5 |
| Q15 | In F2, code from the repo runs in the same container as the engine. How is it kept from changing results, for example with a separate user? | Step 9 |
| Q16 | Does `yant scan --deep` require a container? Without one, the scanned code would run as the current user. | Step 6 |
| Q17 | Are Semgrep taint rules, Checkov, Bandit, ESLint, Ruff, fallow and `EXPLAIN` in scope? No roadmap step covers them. The original also bakes in Trivy's vulnerability database, but names no check that uses it. | Step 8 |
| Q18 | Does agreement between tools raise confidence, and by how much? | Step 5 |
| Q20 | What does the Basic summary return without a model, as in the CLI, or when the call fails? | Step 5 |

### Answered questions

| | Question | Answer |
| --- | --- | --- |
| Q2 | Findings and evidence require a file. How are "the build fails", "there are no tests", a Lighthouse value or a database lint expressed? | They use the path `.`, which stands for the whole repo and has no lines. The contract accepts it, and no scanner uses it yet. |
| Q3 | Where do a package name, a fixed version and a severity from the report come from, and how do vulnerabilities in one lockfile stay separate? | `describe` gets the whole result with the properties that `toSarif` left on it, not only the rule. A finding has a `package` field. A location can have no line, and an adapter can name what a result is about, which alone decides what merges: [`scanner.ts`](../../packages/core/src/scanner.ts), [`dedup.ts`](../../packages/core/src/dedup.ts). |
| Q4 | How does the manifest name an AI pass or point to an earlier result, and is `deep` split into two stages? | With new optional fields and new values of `stage`, which are additive in v1. Step 6 can decide about the split without a new version. A runner that does not know a field or a stage answers with exit code 2. |
| Q5 | Where does the Basic summary go? | Into a new optional field of `AuditResultV1`, which is additive. The simple report shows it only when its own list of fields names it. |
| Q6 | Does a critical AI finding in `needs_review` change the light, and how is a secret inside `codeEvidence.text` masked? | Scoring counts `open` findings only, so it does not. No result has `codeEvidence` today, and the step that first produces it settles the masking. |
| Q13 | How is the overall score computed, where does the project name come from, and which finding statuses are listed? | The overall score is the lowest score of the checked categories, and `null` when none was checked. The name is `projectLabel` from the manifest. The full report lists every finding with its status, and the simple report and all counts use `open` findings only. |
| Q14 | Where are the ruleset version and the vulnerability database version recorded? | A stage has the date of its database in `dataPublishedAt`: [`audit-result.ts`](../../packages/contracts/src/audit-result.ts). There is no field for a ruleset version. gitleaks uses the rules inside its pinned version, so `toolVersion` covers them. A tool with separate rules, such as Semgrep in step 4, has to record their version as well. |
| Q19 | Which license applies to the first release, who publishes, and how often is the vulnerability database rebuilt? | The license is [Apache-2.0](../../LICENSE). GitHub Packages gets only the packages a host needs, `contracts` and `report`. A pushed version tag starts [`release.yml`](../../.github/workflows/release.yml), and a person approves the upload. No image is published: a host checks out the release tag, builds one itself, and repeats the build to get a newer database. |
| Q21 | What are the limits for zip files and for the repo size of each tier? | Both tiers have the same defaults: [`limits.ts`](../../packages/sandbox/src/limits.ts). A host can lower each one per job. |
| Q22 | The content hash covers copied files only. How does a cache key notice a lockfile that is left out of the copy, because it is a link or too large? | It does not, and v1 leaves this open. [`contracts.md`](../contracts.md#contenthash-is-not-a-cache-key-on-its-own) tells hosts not to use the hash alone, and a new optional field could close the gap later. |
