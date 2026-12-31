# Contributing

Thank you for helping.
The most useful contribution is a scanner adapter: [`docs/adding-a-scanner.md`](docs/adding-a-scanner.md) shows how.
For anything larger, open an issue first, and read [`docs/design/engine.md`](docs/design/engine.md) before you change the engine.

## Setup

You need [Bun](https://bun.sh) 1.4.4 exactly, because other versions can rewrite `bun.lock`.
The tests also use Node with npm, gitleaks 8.30.1 and osv-scanner 2.8.1; the [README](README.md#try-it) links to both scanners.

```bash
bun install             # also turns on the git hooks
```

## Checks

```bash
bun run check           # lint, types and tests of the engine; run it before every pull request
bun run schema          # after a change in packages/contracts: rewrites the JSON Schema files
```

Tests that need a scanner print a skip message when it is not on your `PATH`.
CI runs all of them.

After a change to `packages/contracts`, `packages/report` or the build, also check the packages that get published:

```bash
bun run build:engine && bun run test:packed
```

- New logic in `packages/core` comes with a test.
- A bug fix comes with a test that fails before the fix.
- [`AGENTS.md`](AGENTS.md) has the design rules and the dependency directions, and it applies to humans and AI agents.

## Commits

- Use [Conventional Commits](https://www.conventionalcommits.org/), with a subject of at most 72 characters.
- One commit is one concern, and every commit passes the checks.
- Squash `wip:` and `fixup!` commits before the pull request.
- Never edit `CHANGELOG.md` by hand. `bun run changelog` writes it from the commit messages before a release.

The hooks check the message and run `bun run check` before a push.

## What must never be in a commit

- **A secret, real or fake, that looks real.** Tests put fake secrets together at runtime.
- **A hostile archive.** Tests write zip bombs and broken zip files to a temp folder at runtime.
- **Code or data of somebody else's project.** Samples hold invented data only.

Report a security problem as [`SECURITY.md`](SECURITY.md) describes, not in an issue or a pull request.

## License

Contributions are under [Apache-2.0](LICENSE), like the rest of the repository.
There is no contributor license agreement to sign.
