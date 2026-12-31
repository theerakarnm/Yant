# Security policy

## Report a vulnerability

Use GitHub's private vulnerability reporting: open the [Security tab](https://github.com/theerakarnm/Yant/security) of this repository and choose **Report a vulnerability**.
Only you and the maintainers can read the report.
Please do not open a public issue or pull request for it.

Include:

- the version or the commit, and how you ran it: the CLI, the container or one of the packages
- what an attacker can do, and what they need for it
- the smallest steps that show it; for a zip file, a script that builds it is better than the file
- the operating system, and the Bun or Node version

Never include a real secret or somebody else's code.

## Supported versions

Only the latest 0.x release gets security fixes.

## What counts

The engine treats the code it scans as hostile, so these are vulnerabilities:

- scanned code that gets executed, or that writes or reads outside the temporary copy
- an archive that gets past the limits
- a secret from the scanned code in a result, a report or a log
- scanned code that switches a check off without a note in the result

A finding in code that you scanned is not a vulnerability of the engine.
Report it to the people who own that code.
A finding that is wrong or missing is a normal bug, so an issue is fine, as long as it holds no secret and no private code.
[Known limits](docs/architecture.md#known-limits) are documented.
