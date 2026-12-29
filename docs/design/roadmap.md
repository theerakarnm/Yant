# Engine roadmap

This is the build order for [`engine.md`](engine.md).
Work on one step at a time, and do not start a step before the ones it depends on are done.
Q1 to Q22 are the [open](engine.md#open-questions) and [answered](engine.md#answered-questions) questions in the design.

Every step also needs this:

- [ ] `bun run check` passes.
- [ ] The status labels in `engine.md` and the text in [`architecture.md`](../architecture.md) match the code.
- [ ] Every question that names the step is answered in `engine.md`.

## 1. Verify the bootstrap

**Goal:** know that what is marked `Built` works before anything is added.

**Depends on:** nothing.

**Done when:**

- [x] `bun run check` passes with gitleaks on `PATH`, and no test is skipped.
- [x] `bun run build:engine` and `bun run test:packed` pass.
- [x] `bun run schema` changes no file.
- [x] `bun run image:scan` and `bun run test:image` pass.
- [x] The `engine` workflow is green on `main`.

## 2. osv-scanner with an offline database

**Goal:** find vulnerable dependencies without network and without installing anything.

**Depends on:** step 1, and answers to Q3 and Q14, which are [answered](engine.md#answered-questions).

**Done when:**

- [x] A fixture with two vulnerable packages in one lockfile gives two findings, each with its package name and a severity from the report.
- [x] The image finds the same with `--network none`.
- [x] A missing database gives a `failed` stage with a `coverageNote`, never a clean result.
- [x] A test shows that files in the scanned repo cannot switch the scanner off.
- [x] The result records the date of the database.
- [ ] The scheduled workflow has built and tested the image with a new database. GitHub runs it only from the default branch, and it publishes nothing, because the project does not publish images.

## 3. Safe zip intake, `buildReportModel`, contract freeze, first package release

**Goal:** give hosts a stable interface to build on.

**Depends on:** step 2, and answers to Q2, Q4, Q5, Q6, Q13, Q19, Q21 and Q22, which are [answered](engine.md#answered-questions).

**Done when:**

- [x] Archives with a path outside the target, too many files or too much data are rejected, each with a test.
- [x] A link in an archive is left out with a note and never written, as in a directory.
- [x] A directory and a zip of the same files give the same `contentHash`.
- [x] Tests show that the `simple` report model contains no location, evidence or fix, and that `light: null` is kept.
- [ ] Q2, Q4, Q5 and Q6 are settled in the schemas, or the design says which later version settles them.
- [ ] CI fails when a frozen v1 schema changes.
      Today it fails when a schema file does not match its source or when a golden sample breaks, which does not catch every change.
- [ ] A license is chosen, and the packages install from the registry in an empty project.
      The license is chosen (Apache-2.0), but the install from the registry in an empty project is not proven yet.

## 4. Golden fixtures, then Semgrep rules and quick config checks

**Goal:** find the mistakes that are typical for AI-written apps, and measure it.

**Depends on:** step 3, and answers to Q9, Q10 and Q11.

**Done when:**

- [ ] Every supported stack has a fixture with an expected result and a clean one, written before the rules.
- [ ] CI compares the results with the expected ones and reports missed and unexpected findings.
- [ ] Every Semgrep rule has a case that matches and one that does not, a CWE and Thai text.
- [ ] Tests show that `.semgrepignore` and `nosemgrep` comments do not hide a finding.
- [ ] Each quick config check in `engine.md` has a fixture.
- [ ] The rules are Yant's own, and none is copied from the Semgrep registry.

## 5. Pass/fail standard, score calibration, Basic AI summary

**Goal:** make a Basic result meaningful to somebody who does not write code.

**Depends on:** step 4, and answers to Q12, Q18 and Q20.

**Done when:**

- [ ] Every checklist item is passed, failed or not checked, and an item without a check is never "passed".
- [ ] The weights are set from recorded audits, and the method is written down.
- [ ] The summary input contains only the `StackProfile` and findings, and a test proves it.
- [ ] Invalid model output is retried once, and then the behavior from Q20 applies.
- [ ] A finding that is not in the result cannot appear in the summary.

## 6. `yant-deep` image: splinter first, then Trivy, hadolint, TruffleHog

**Goal:** add the deep static checks, one tool at a time.

**Depends on:** step 3, and answers to Q1, Q7 and Q16.
Do not start before a human approves an exception to hard rule 1.

**Done when:**

- [ ] `yant-runner` accepts the deep stage and works with `--network none`.
- [ ] splinter reports a table without RLS from a fixture's migrations.
- [ ] A hostile migration cannot read engine files, change a result or keep the job running past its limit.
- [ ] Trivy, hadolint and TruffleHog each have a pinned version, a fixture and a test that the repo cannot silence them.
- [ ] A secret that exists only in git history is found, and its value is not in the result or the logs.

## 7. AI harness (`runPass()` on Pi)

**Goal:** run a pass from the host safely and check every claim it makes.

**Depends on:** step 6, and an answer to Q8.

**Done when:**

- [ ] A fixture with hostile `CLAUDE.md`, `AGENTS.md`, `.pi/`, `.claude/`, `.agents/` and `.mcp.json` files does not change the prompt, tools or settings.
- [ ] Only the five allowed tools are available.
- [ ] A finding with a quote that is not in the file is dropped.
- [ ] A finding with only `codeEvidence` starts as `needs_review`.
- [ ] Tests cover the 80% and 100% limits, one retry after invalid output, and partial results.
- [ ] Merging tool and AI findings keeps all evidence and scores the result again.
- [ ] The repository contains no prompt of a Full pass.

## 8. Code quality tools: knip, jscpd, lizard, `tsc`

**Goal:** cover the `quality` category.

**Depends on:** step 6, and an answer to Q17.

**Done when:**

- [ ] Each tool has a pinned version, a fixture and an adapter.
- [ ] No tool runs code from the repo, unless the exception to hard rule 1 covers it.
- [ ] Config files in the repo cannot switch a tool off.
- [ ] The `quality` score is a number when the tools finish, and `null` when they do not.

## 9. Build, test and Lighthouse in the sandbox

**Goal:** show whether the app builds, passes its tests and loads fast enough.

**Depends on:** steps 6 and 8, and an answer to Q15.

**Done when:**

- [ ] Dependencies are installed with lifecycle scripts switched off, and a test proves that a `postinstall` script does not run.
- [ ] Only package registries are reachable, and only in this stage.
- [ ] Code from the repo cannot change or read engine results.
- [ ] A failing build and a repo without tests each give a readiness finding and a valid result.
- [ ] Lighthouse values are the median of several runs.
- [ ] A process that never ends is stopped at the time limit, together with its children.
