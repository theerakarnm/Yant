# YANT

**Open-source audit engine for vibe-coded web apps.**

YANT scans a web app built with AI coding tools and finds what will hurt in production.
Every finding is backed by evidence from a standard scanner.

> Status: pre-alpha.
> Two scanners work end to end today: gitleaks for leaked secrets, and osv-scanner for npm packages with known vulnerabilities.
> Each release is a `v*` tag, starting with v0.1.0.
> It publishes two packages to GitHub Packages, [`yant-contracts`](packages/contracts) and [`yant-report`](packages/report), and no container image.
> Every API may change, except the v1 contracts from v0.1.0 on.

This repository holds the engine, the CLI, the container runner and the landing site.
The engine outputs JSON only.
`buildReportModel` in [`packages/report`](packages/report) picks the data for a simple or a full report, and rendering it is up to whoever consumes it.

## Try it

You need these on your `PATH`:

- [Bun](https://bun.sh) 1.4.4
- [gitleaks](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1) 8.30.1
- [osv-scanner](https://github.com/google/osv-scanner/releases/tag/v2.8.1) 2.8.1: download the file for your system, check it against `osv-scanner_SHA256SUMS` from the same release, rename it to `osv-scanner` and make it executable

[`images/scan/Dockerfile`](images/scan/Dockerfile) pins the versions of both scanners, with the checksums for Linux on amd64.

```bash
bun install
bun run osv:db                                         # vulnerability database for osv-scanner, about 226 MB
apps/cli/src/main.ts scan ../my-app                    # JSON on stdout, progress on stderr
apps/cli/src/main.ts scan ../my-app --out result.json
apps/cli/src/main.ts scan ../my-app.zip                # a zip file works too
```

`bun run osv:db` stops after 10 minutes, so a slow connection can fail.
A failed download leaves an installed database as it was.
Run it again when you want newer data, because a scan never downloads anything.
Without osv-scanner or its database a repo with npm dependencies gets an incomplete scan, and the result says so.
The [known limits of the dependency scan](docs/design/engine.md#known-limits-of-the-dependency-scan) list what it can miss.

Start the file directly, as shown.
Its first line turns off Bun's config and `.env` loading, which matters when you run it inside a repo you do not trust.

The exit code is 0 when there is a valid result, also when it has findings or a scanner failed.
It is 2 for wrong usage, a missing input or an engine error.
It is 3 when the input is rejected, for example a damaged or unsafe zip, or a project without files; the reason is on stderr.

Your code is copied or unpacked to a temp folder, scanned there and deleted.
It is never executed, and nothing leaves your machine.

## Read the result

The result is an `AuditResult`; its JSON Schema is in [`packages/contracts/schemas`](packages/contracts/schemas).
[`docs/contracts.md`](docs/contracts.md) explains every contract, the limits, the failure codes and what may change.

- `findings`: what was found, where, how serious, with Thai text for business owners. The secret itself is never included.
- `stages`: which scanner ran, what it could not check (`coverageNote`) and how old its database is (`dataPublishedAt`).
- `score.categories`: 0 to 100, or `null` when nothing checked that category.
- `score.overall`: the lowest of these scores.
- `score.complete`: whether every scanner that applies ended `ok` and no dependency ecosystem went unchecked.
  Files can still be left out, so read it together with the score and every `coverageNote`.
- `score.light`: `red`, `amber`, `green`, or `null` when the scan was not complete enough to say.

The scoring weights are not calibrated yet.

## Run it in a container

```bash
bun run image:scan      # downloads the database too; docker by default, CONTAINER_ENGINE=podman also works
docker run --rm --network none -v "$PWD/store:/store" yant-scan /store/manifest.json --store /store
```

`store/manifest.json` names the input, which is a directory or a zip file, and the output file, both relative to the store:

```json
{
  "schemaVersion": 1,
  "jobId": "3f0c9c1e-6d1f-4c53-9a39-0f6d6f1f2a10",
  "tier": "basic",
  "stage": "scan",
  "inputKey": "my-app",
  "outputKey": "result.json",
  "budget": { "maxMinutes": 5 }
}
```

The image runs as user 1000, which must be able to write to the store.
It holds no credentials and needs no network.
When the input is rejected, the exit code is 3 and the output file holds an `AuditFailure` with a code instead of a result.

## Planned

Not built yet: more scanners (code rules, config), GitHub input, a Full tier that builds and tests the app, and AI passes that explain findings.
See [`docs/design/engine.md`](docs/design/engine.md) for the design and the full list, and [`docs/architecture.md`](docs/architecture.md) for what exists today.

## Contributing

The most useful contribution is a scanner adapter: [`docs/adding-a-scanner.md`](docs/adding-a-scanner.md) shows how.

```bash
bun run check           # lint, types and tests for the engine
```

- [`CONTRIBUTING.md`](CONTRIBUTING.md) has the setup, the checks and the commit rules.
- Follow [`AGENTS.md`](AGENTS.md); it applies to humans and AI agents.
- Use [Conventional Commits](https://www.conventionalcommits.org/).
- Never commit a real secret, or a fake one that looks real.
- Report a security problem as [`SECURITY.md`](SECURITY.md) describes, not in an issue.

## Landing site

`apps/site` is the public website.
Run it with `bun run dev`; it has its own `build`, `lint`, `typecheck` and `test` scripts.

## License

[Apache-2.0](LICENSE).
Copies already taken under the MIT license stay under MIT.
