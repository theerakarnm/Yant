# Adding a scanner

This guide uses `packages/scanners/gitleaks` as the example.
`packages/scanners/osv` is the example for a tool that needs installed data, a report that is not SARIF, or a check of what was left out.
Read "The scanned code is hostile" in [`architecture.md`](architecture.md) first.

## 1. Learn how the tool behaves

Run the pinned version by hand and write down the answers:

- Which flag writes SARIF, and to a file? If it has no SARIF output, `toSarif` must build it.
- What are the exit codes for "nothing found", "found something" and "crashed"? They must be distinguishable. Which failures would happen again on a second try?
- Which files in a repo can switch it off: config files, ignore files, inline comments?
- Does it need the network? A scan must work without it, so a database has to be baked into the image. Which flag or variable tells the tool where the database is?
- Does it execute anything from the repo, such as a config file that is code? Then it cannot be used for Basic.
- Which files does it skip silently? Does its output reveal that?
- Does it report a line for every result, and are the paths relative or absolute?

For gitleaks this showed that leaks and crashes both exit with 1, that no flag disables `.gitleaksignore`, and that the version in its SARIF is wrong.

## 2. Create the package

```text
packages/scanners/<tool>/
  package.json          name @yant/scanner-<tool>, private, depends on @yant/core, and on zod if needed
  tsconfig.json         extends ../../../tsconfig.neutral.json
  src/index.ts          the adapter
  src/<tool>.test.ts
```

Run `bun install` afterwards and check that `bun.lock` only gained lines.

## 3. Implement `ScannerAdapter`

The interface is in `packages/core/src/scanner.ts`.

| Member | gitleaks |
| --- | --- |
| `id`, `stage` | `gitleaks`, `B2.gitleaks` |
| `category` | `security`: what a clean run gives a score for |
| `toolVersion` | a constant, equal to the version in the Dockerfile |
| `ecosystems` | empty, because it checks no dependencies |
| `dataId` | not set, because it needs no installed data |
| `appliesTo` | always `true`; it gets the stack, the dependency files and the size of the copy |
| `command` | an argv array; scans `.`, writes to `reportPath`, exits with 0 for leaks |
| `toSarif` | parses the report and repairs an end column of 0 |
| `describe` | severity, confidence, CWE, Thai text and generic Thai text per rule, with a fallback for unknown rules |
| `coverage` | compares the bytes gitleaks scanned with the bytes in the copy |

An adapter only describes work.
It cannot read files or start processes, and the type check stops it from trying.

### Exit codes

`command` returns `exitCodes`, which gives every code you know a meaning:

- `{ read: true }`: the report is complete and can be read. A tool that exits with 1 when it finds something needs this for 1 as well.
- `{ read: false, note, retry }`: a known failure. The report stays closed, `note` goes into the result, and `retry` says whether a second try can help.

Leave out every other code.
The engine treats it as a crash and tries once more.

### Paths and lines

The tool runs in the folder above the copy, so paths in its report start with `source/`.
Leave them as they are: `core` removes the prefix and rejects a path outside the copy.
When the tool prints absolute paths, use `sourceRoot` to turn them into this form in `toSarif`.

Leave `region` out of a result about a whole file.
Never write line 1 instead, because the report would then point at innocent code.

When several results of one file are about different things, such as packages in a lockfile, name the thing in `partialFingerprints["yantIdentity/v1"]`.
It is text of 1 to 512 characters and decides alone what merges within a file.
It is also part of the fingerprint, so changing its format later turns every known finding into a new one.

### Describing a result

`describe` gets the rule id, the path and the SARIF `properties` that `toSarif` left on the result.
Use `properties` for what the rule id cannot tell, such as a severity from the report.

`core` accepts only the fields of `RuleMeta` and checks every value.
One bad value fails the whole stage and drops its findings, so handle odd input in the adapter.
A finding about a dependency can set `package`, whose names and versions have a maximum length and no control characters.

**Generic texts.**
`genericTitleTh` and `genericImpactTh` are required, so an adapter without them does not compile.
They describe the same problem for the reader of the simple report, who learns that there is a problem but not where.
They name nothing from the scanned code, such as a package, a version or a path, and they name no tool either.
The simple report shows these texts instead of `titleTh` and `impactTh`, so whatever you put into them reaches that reader.
`core` checks only that they are not empty, so a test in your package has to check what they say.

- gitleaks uses the same fixed texts for both, because no scanned content is in them.
- osv-scanner names the package and its version in `titleTh`, and gives only the number of known vulnerabilities in `genericTitleTh`.
- General advice such as "revoke the key" is fine.

Set `cwe` whenever you can.
Without it `core` cannot merge the finding with the same finding from another tool.
Results with an identity never merge across tools.

### Coverage

`coverage` runs after a readable report and says what the tool did not check:

- Return `undefined` when nothing is missing.
- Return `status: "ok"` with a note for a gap that belongs to the tool, such as the file types gitleaks skips.
- Return `status: "failed"` with a note when something the scan promises was not checked. The findings stay, but the scan is not complete.

Compare the report with `dependencyFiles`, which also lists files that are missing from the copy.
Text from the repo in a note needs a length limit and no control characters.

List in `ecosystems` only what the tool really checks.
The list removes the warning about unchecked dependencies, also when `appliesTo` returns `false`.

### Installed data

Set `dataId` when the tool needs a database.
The sandbox looks for `<data root>/<dataId>/data.json`, described under "Scanner data" in [`architecture.md`](architecture.md).
`command` then gets the folder as `dataDir`, and can pass it on in `argv` or `env`.
Without valid data the stage fails before `command` is called.

The folder can be read-only, so the tool must not write to it.

## 4. Make sure a repo cannot silence it

Handle every way from step 1 with a flag, or by where the tool runs.
Add a sample repo to `fixtures/repos/` that tries each way.
Test each way twice: the plain tool must find nothing, and `yant scan` must still find it.
Without the first half, the test can pass because the trick never worked.

## 5. Test it

- Unit tests for `describe`, `toSarif` and `coverage` next to the adapter.
- An end-to-end test in `apps/cli/test` with the real tool.
- A test that needs a vulnerability database builds the invented one with `buildOsvFixture` from `fixtures/osv-db/build.mts`, in a temporary data root. Real data changes every day.
- Never write a secret-looking string into a file. Use the helpers in `apps/cli/test/helpers.ts`, which build one at runtime.

## 6. Register it

1. Add the adapter to `adapters` in `apps/cli/src/main.ts` and `apps/runner/src/main.ts`, and to their `package.json`.
2. Install the pinned tool in `images/scan/Dockerfile` with `ADD --checksum`.
3. Install it in `.github/workflows/engine.yml` too, which reads the version and the checksum from the Dockerfile.
4. Add it to the test in `apps/cli/test/osv.test.ts` that allows the name of a scanner in the adapter lists only.
5. Run `bun run check`, `bun run image:scan` and `bun run test:image`.
