# Adding a scanner

This guide uses `packages/scanners/gitleaks` as the example.
Read "The scanned code is hostile" in [`architecture.md`](architecture.md) first.

## 1. Learn how the tool behaves

Run the pinned version by hand and write down the answers:

- Which flag writes SARIF, and to a file? If it has no SARIF output, `toSarif` must build it.
- What are the exit codes for "nothing found", "found something" and "crashed"? They must be distinguishable.
- Which files in a repo can switch it off: config files, ignore files, inline comments?
- Does it need the network? A scan must work without it, so a database has to be baked into the image.
- Does it execute anything from the repo, such as a config file that is code? Then it cannot be used for Basic.
- Which files does it skip silently?

For gitleaks this showed that leaks and crashes both exit with 1, that no flag disables `.gitleaksignore`, and that the version in its SARIF is wrong.

## 2. Create the package

```text
packages/scanners/<tool>/
  package.json          name @yant/scanner-<tool>, private, depends on @yant/core only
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
| `appliesTo` | always `true` |
| `command` | an argv array; scans `.`, writes to `reportPath`, exits with 0 for leaks |
| `toSarif` | parses the report and repairs an end column of 0 |
| `describe` | severity, confidence, CWE and Thai text per rule, with a fallback for unknown rules |
| `coverageNote` | compares the bytes gitleaks scanned with the bytes in the copy |

An adapter only describes work.
It cannot read files or start processes, and the type check stops it from trying.

The tool runs in the folder above the copy, so paths in its report start with `source/`.
Leave them as they are: `core` removes the prefix and rejects a path outside the copy.

Set `cwe` whenever you can.
Without it `core` cannot merge the finding with the same finding from another tool.

## 4. Make sure a repo cannot silence it

Handle every way from step 1 with a flag, or by where the tool runs.
Add a sample repo to `fixtures/repos/` that tries each way.
Test each way twice: the plain tool must find nothing, and `yant scan` must still find it.
Without the first half, the test can pass because the trick never worked.

## 5. Test it

- Unit tests for `describe`, `toSarif` and `coverageNote` next to the adapter.
- An end-to-end test in `apps/cli/test/scan.test.ts` with the real tool.
- Never write a secret-looking string into a file. Use the helpers in `apps/cli/test/helpers.ts`, which build one at runtime.

## 6. Register it

1. Add the adapter to `adapters` in `apps/cli/src/main.ts` and `apps/runner/src/main.ts`, and to their `package.json`.
2. Install the pinned tool in `images/scan/Dockerfile` with `ADD --checksum`.
3. Install the same version in `.github/workflows/engine.yml`.
4. Run `bun run check`, `bun run image:scan` and `bun run test:image`.
