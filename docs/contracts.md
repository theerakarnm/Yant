# Contracts for hosts

This page is for the author of a host: the program that starts the engine and reads what it returns.
It describes the v1 contracts, what may change in them, and what a host has to check itself.
[`architecture.md`](architecture.md) describes the engine behind them.

Each release publishes them as [`@theerakarnm/yant-contracts`](../packages/contracts/README.md), and `buildReportModel` as [`@theerakarnm/yant-report`](../packages/report/README.md), starting with v0.1.0.
The rules about changes on this page apply from that release on.

## The five contracts

| Contract | Direction | JSON Schema | Unknown fields |
| --- | --- | --- | --- |
| [`JobManifestV1`](../packages/contracts/src/job-manifest.ts) | host to engine | [`job-manifest.v1.json`](../packages/contracts/schemas/job-manifest.v1.json) | rejected |
| [`AuditResultV1`](../packages/contracts/src/audit-result.ts) | engine to host | [`audit-result.v1.json`](../packages/contracts/schemas/audit-result.v1.json) | ignored |
| [`AuditFailureV1`](../packages/contracts/src/audit-failure.ts) | engine to host | [`audit-failure.v1.json`](../packages/contracts/schemas/audit-failure.v1.json) | ignored |
| [`JobOutputV1`](../packages/contracts/src/job-output.ts) | engine to host | [`job-output.v1.json`](../packages/contracts/schemas/job-output.v1.json) | ignored |
| [`ReportModelV1`](../packages/contracts/src/report-model.ts) | `buildReportModel` to renderer | [`report-model.v1.json`](../packages/contracts/schemas/report-model.v1.json) | ignored |

The Zod schemas are the source, and the JSON Schema files are generated from them.
`JobOutputV1` is a result or a failure, and the field `kind` tells which one.
Use it to read the file at `outputKey`.
On this page, "what the engine returns" means every contract except the manifest.

"Ignored" and "rejected" hold at every level, also in nested objects.
Where unknown fields are ignored, Zod drops them when it parses a payload, and the JSON Schema accepts them.
Store the raw JSON, because saving what Zod parsed loses every field that is newer than your schema.

The manifest is strict so that an extra field, for example one with a credential, is rejected.
It catches extra fields only.
A credential in a known field such as `projectLabel` is not detected, and the label is copied into the result.

## What may change

**Breaking changes** need v2:

- Take a field away, or give it another name.
- Change whether a field has to be present, in either direction.
- Change the type, the unit or the meaning of a field.
- Make a rule for what the engine returns looser, because existing readers reject the new values.
- Make a rule for what the engine returns stricter, because stored payloads fail.
- Make a rule of the manifest stricter, because existing hosts fail.
- Add a value to a closed enum, or a variant to a union.
- Remove a value of an enum, a variant of a union, or a value of `stage` in the manifest.
- Change one of the [conventions](#conventions).

**Additive changes** stay in v1:

- Another optional field in what the engine returns.
- One more value for an open string, such as a failure code.
- A new optional field in the manifest, or a new value of its `stage`.
- A new contract, unless it is a new variant of `JobOutputV1`.

**An older runner rejects a newer manifest.**
A new manifest field is additive for a host that does not send it.
A runner that does not know the field answers with exit code 2, also when the field is inside `budget` or `limits`.
The same happens with a new `stage`.
So send only what the version of your runner knows.

**An older reader rejects a new enum value.**
A reader of what the engine returns ignores a field it does not know, but not a new value of a closed enum or a new variant of a union.
That is why both need v2.

**How v2 would arrive:**

- Its schemas go into files of their own next to the v1 files, and its payloads have `schemaVersion: 2`.
- A host reads `schemaVersion` from the raw JSON before it picks a schema, because a v1 schema rejects a v2 payload.
- After v2 appears, `@yant/contracts` keeps exporting the v1 schemas for one minor release or longer.
  This alone does not promise that a newer runner accepts v1 manifests or writes v1 outputs.

## Enums and open strings

| Field | Kind | An unknown value |
| --- | --- | --- |
| `schemaVersion`, `kind`, `tier` of a report | closed | Parsing fails, because the reader is too old for the payload. |
| `tier` of a result, `category`, `severity`, `confidence`, `status` and `triagedBy` of a finding, `effort`, `light`, `status` of a stage, `method` of a report | closed | Parsing fails. |
| `stage` of a manifest | can grow in v1 | The runner stops with exit code 2. |
| `tier` of a manifest | closed, because the result repeats it | The runner stops with exit code 2. |
| `code` and `limit.name` of a failure | open | Show a general message for an unknown code. |
| `tool`, `ruleId`, `stage` of a result, `ecosystem`, `cwe`, `cves`, `asvs`, the lists in `stack` | open | Show it as text. |

`code` keeps the form `^[a-z][a-z0-9_]*$`, and `cwe` keeps the form `CWE-<number>`.
`AUDIT_FAILURE_CODES` in `@yant/contracts` lists the codes that this version knows.

Today the runner accepts only `tier: "basic"` with `stage: "scan"`.
It accepts `model` and `budget.maxUsd` and does nothing with them.
No result has `fix`, `asvs` or `codeEvidence` yet.

## Conventions

- **Absent and `null` differ.**
  An absent field does not apply or was not given.
  `null` means that no value is possible, for example the score of a category nobody checked.
  It is used only for scores, for the light and for the number of open findings of an unchecked category.
- **Times** use UTC and the ISO 8601 format, and they always end in `Z`.
  A time with an offset such as `+07:00` is rejected, and the number of decimals can differ.
- **Paths** are relative to the scanned root and use `/`.
  A backslash or a newline is an ordinary character in a name.
  The path `.` stands for the whole repo, and no scanner uses it today.
- **Lines** start at 1, and `endLine` is part of the range.
  A location without lines belongs to the whole file.
- **Ids:** the host chooses `jobId`, which has to be a UUID.
  The `id` of a finding or of evidence is new in every run.
- **`fingerprint`** recognises a finding in a later scan.
  Do not read anything out of its text.
- **Text for people** names its language at the end, as in `titleTh`.
  Thai is always there, and another language would be a new optional field.
  Two fields have no such ending: the `message` of a failure, which is English, and `coverageNote`.
  A `coverageNote` is English too, except the one about an ecosystem that no scanner checks, which is Thai today.
  Do not match on the wording of any text for people; use codes and ids such as `code`, `stage` and `ruleId`.

## Versions in a result

| Field | Says |
| --- | --- |
| `engineVersion` | which engine ran |
| `stages[].toolVersion` | which version of the tool ran |
| `stages[].dataPublishedAt` | how old the database of the tool is, when it has one |
| `fingerprintVersion` | which rules made the fingerprints; it is raised when unchanged code could get a different one |
| `scoringVersion` | which rules made the scores and the light; it is raised when unchanged findings could lead to different ones |

Compare fingerprints of two results only when `fingerprintVersion` is equal.
Compare scores and lights only when `scoringVersion` is equal.
An equal `scoringVersion` is needed but not enough, because the tools, their databases and the limits can differ too.

## What the schemas do not check

JSON Schema cannot say that `endLine` is not before `startLine`.
Zod checks it for every `location`.

Neither Zod nor the JSON Schema checks these:

- The lines of `codeEvidence` are in order.
- Every `fingerprint` in a result is unique.
- Every id in `evidenceIds` exists in `evidence`.
- `startedAt` is not after `finishedAt`.
- `score.overall` equals the lowest score of the assessed categories.

`buildReportModel` checks the third one and throws `ReportInputError` when an id is missing.

**The length of text** is counted in code points, as JSON Schema does it.
The engine uses Zod 4.6.7, which counts the same way.
Zod before 4.5.0 counts UTF-16 units and rejects a valid label of 61 emoji.
The declared range `^4.5.0` leaves those versions out.

## Golden samples

[`packages/contracts/samples/v1`](../packages/contracts/samples/v1) has example payloads with invented data:

- `valid/<contract>/` holds payloads that every v1 reader must accept.
- `invalid/<contract>/` holds payloads that break one rule each.
- `invalid-index.json` names the valid sample behind each invalid one, and the path where Zod reports the problem.

You can use them to test your own reader.
From v0.1.0 on, the set of valid samples only grows: those that exist keep their content and their place.

**What the tests prove.**
One test compares the committed JSON Schema files with the Zod source.
It shows only that the two match, so a breaking edit followed by `bun run schema` passes it.
The samples catch some changes that make a rule stricter or looser, but not every breaking change.
For example, they do not notice a new value of `severity`, or an `engineVersion` that becomes optional.
A person has to compare a schema change with [the list above](#what-may-change).

## Start a job

`yant-runner <manifest.json> --store <dir>` reads a manifest and writes one JSON file into the store.
`inputKey` and `outputKey` are paths inside the store.

`inputKey` names a directory or a zip file.
The file system decides which one it is, and the name of the file plays no part.
It can be a link when the target is inside the store too.
It cannot be the store itself, and the output cannot be inside the input.

### The project label

`projectLabel` is optional and is copied into the result and both reports.
A label has 1 to 120 characters, counted in code points.
It must not contain any of these:

| Code points | What they are |
| --- | --- |
| U+0000 to U+001F, U+007F to U+009F | control characters |
| U+2028, U+2029 | separators of lines and paragraphs |
| U+2066 to U+2069, U+202A to U+202E, U+200E, U+200F, U+061C | bidirectional controls |

A label that holds nothing but white space is rejected too.
There are no other forbidden characters.
Emoji and some scripts are joined with U+200D or U+200C, so both are valid.
A label of only invisible characters such as U+200B is therefore valid.

**Cleaning the label is up to the host.**
The runner does not repair it: a label that breaks one of these rules makes the whole manifest invalid, which means exit code 2 and no output file.

### Limits

| Limit | Default | Counts for | Above the limit |
| --- | --- | --- | --- |
| `maxArchiveBytes` | 100 MB | zip | `zip_too_large` |
| `maxEntries` | 250,000 | zip, including folders without an entry of their own | `zip_too_many_entries` |
| `maxFiles` | 100,000 | directory and zip, without files in folders that are left out | `input_too_many_files` |
| `maxTotalBytes` | 500 MB | directory and zip, only files that are kept | `input_too_large` |
| `maxFileBytes` | 5 MB | directory and zip | The file is left out with a note. |
| `maxPathBytes` | 800 | zip, in UTF-8 | `zip_path_too_long` |
| `maxPathDepth` | 64 | zip | `zip_path_too_long` |
| `maxExtractSeconds` | 120 | zip | `input_timeout` |

One MB is 1,048,576 bytes here.
A host can lower each limit in `limits` of the manifest, and a limit that is left out keeps its default.
A value above the default makes the manifest invalid.
Only the runner checks this, because the schema does not know the defaults.

Folders named `.git`, `node_modules`, `.next`, `dist` and `__MACOSX` are always left out.
One more limit is fixed: a single file or folder name in a zip has at most 255 bytes.

Unpacking also stops when `budget.maxMinutes` is over.
The tools then get the full `budget.maxMinutes` again, and copying a directory has no time limit.
A host that needs a hard limit has to stop the container itself.

**Memory.**
An archive with long names needs more memory.
On Linux arm64, in a container with 512 MB, a zip of 3.1 MB with long names reached 209 MB and one of 92 MB reached 434 MB.
Both were rejected with their code.
This is a measurement and not a guarantee.

## Read the outcome

| Exit code | Meaning | `yant-runner` | `yant scan` |
| --- | --- | --- | --- |
| 0 | There is a result, also when it has findings or a scanner failed. | `AuditResultV1` at `outputKey` | JSON on stdout or in `--out` |
| 2 | Wrong usage, invalid manifest, missing input or engine error. | writes nothing | writes no result |
| 3 | The input was read and rejected. | `AuditFailureV1` at `outputKey` | the code and message on stderr |
| 130, 143 | Stopped by SIGINT or SIGTERM. | writes nothing | writes no result |

The runner writes the file in one step, so a reader never sees half of it.
With exit code 2 an older file at `outputKey` stays as it was.
Use a new `outputKey` for every job, or compare the `jobId`.

### Show `score.complete` and the notes next to the score

`score.complete` is `true` when every scanner that applies ended with `ok` and no dependency ecosystem went unchecked.
It does not mean that every file was scanned.
A stage can be `ok` and still have left out files, such as links, files above the size limit and binary files.
Its `coverageNote` then says so.
Files under `.git` and `__MACOSX`, and files named `.DS_Store` or `.git`, are left out with no `coverageNote`, because they hold no code of the project.

A score can be high although the scan is not complete, because a tool that did not run finds nothing.
Always show `score.complete` and the `coverageNote` texts next to the score, also when `score.complete` is `true`.
The simple report has no `coverageNote`, so show the numbers in its `scope.gaps` there.
Never show a `light` of `null` as green.

### Failure codes

An `AuditFailureV1` has a `code`, a `message` in English and a `messageTh` in Thai.
The texts are fixed for each code, apart from the value of a limit.
They hold nothing from the input, not even a file name.

| Code | Reason |
| --- | --- |
| `input_not_zip` | The file does not start like a zip. |
| `zip_empty` | The file has 0 bytes, or the archive has no file and no link. |
| `zip_too_large` | See [Limits](#limits). |
| `zip_truncated` | The end of the archive is missing, or there are more than about 65 KB of extra bytes after the end. |
| `zip_corrupt` | The archive or its data cannot be read, a checksum is wrong, or there are up to about 65 KB of extra bytes after the end. |
| `zip_encrypted` | A file is encrypted. An encrypted entry that is left out counts only with strong encryption, or when its data could hold a file that is not listed. |
| `zip_unsupported_method` | A file is neither stored nor compressed with deflate. An entry that is left out counts only when its data could hold a file that is not listed. |
| `zip_unsafe_path` | A name is empty, is absolute, or has a `..` part, a backslash or a NUL. A file or link has a name with nothing but dots and slashes, such as `.`. Both also count in a folder that is left out and in the Unicode path field of an entry. |
| `zip_path_too_long` | See [Limits](#limits). |
| `zip_too_many_entries` | See [Limits](#limits). |
| `zip_inconsistent` | Two parts of the archive say different things, such as the two headers of an entry, its name and its Unicode path field, or the end of its data and its packed size. Also when entries share data, a folder entry holds data, or the archive holds a file that it does not list. |
| `zip_duplicate_name` | Two files have the same path, or one path is a file and a folder. |
| `zip_case_collision` | Names differ only in upper and lower case, and the disk cannot keep both. |
| `input_too_many_files` | See [Limits](#limits). |
| `input_too_large` | See [Limits](#limits). |
| `input_no_files` | No file remains for the tools, for example because all of them were left out. |
| `input_timeout` | See [Limits](#limits). |

The codes that start with `input_` can also come from a directory, except `input_not_zip` and `input_timeout`.

`limit` names the limit that was exceeded, with the value that applied to this job.
Its name can be `maxSegmentBytes`, which is the fixed limit of 255 bytes and no field of the manifest.
With `input_timeout` the value is the time budget when that is lower than `maxExtractSeconds`, so it can be a fraction.

### What a zip scan does not tell

**The wrapper folder.**
Some zips keep all their files and links in a single folder at the top.
The engine then drops the name of this folder from every path.
This happens once, and never for a folder that is left out of a scan, such as `dist`.
A zip of a project whose only content is one folder looks the same.
Its paths then start inside that folder, and its `contentHash` equals a scan of the inner folder.

**Content that is not listed.**
The engine reads the files that the central directory of the archive lists.
The checks reject the contradictions that are described on this page, and they are no proof that an archive hides nothing.
Data that the archive does not list is not scanned and may not be reported.
`score.complete` covers only the files that the archive lists.
A host that unpacks the same archive itself should use a tool that reads the central directory, so that both work from the same list of files.

**Links** are left out and counted in `coverageNote`, as in a directory.

### `contentHash` is not a cache key on its own

`contentHash` covers the paths and contents of the files that were scanned.
Files that were left out do not change it, for example a lockfile above the size limit or one that is a link.
Two inputs can therefore have the same hash and different gaps.
The tools, their databases and the limits of the job change a result too.

## Render a report

`buildReportModel(result, tier)` in [`packages/report`](../packages/report/src/build-report-model.ts) turns a valid result into the data for a page.
`tier` is `simple` or `full` and names the report, not the checks that ran.

- The simple report has up to three open findings, and no package, path, tool or rule.
  Its `titleTh` and `impactTh` are the `genericTitleTh` and `genericImpactTh` of the result.
- The full report has every finding with its status, its evidence and the notes about gaps.
- Counts cover open findings only.

**Escape every text for your output format.**
The model holds plain text, not HTML or Markdown.

- The full report escapes control characters and bidirectional controls in paths, in the form `\u{XXXX}`.
  U+2028 and U+2029 are neither, so they stay in the path.
- An `AuditResultV1` has the paths as they are on disk.
- The name and version of a package can hold bidirectional controls, and so can the `titleTh` and `impactTh` made from them.
  A `coverageNote` can name files and hold them too.
  They reach the full report unchanged.
- `ruleId`, `cves` and `coverageNote` have no maximum length, so cut or wrap them.
