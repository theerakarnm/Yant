## What and why

## Self-check

Tick an item only with an `Evidence:` line under it: the command and its result, or the test name.
An item without evidence stays unticked, or says `n/a` with the reason.

### Tests

- [ ] The change is tested end to end.
  - Evidence:
- [ ] A search for the old text, test ids and routes finds nothing left behind.
  - Evidence:
- [ ] The new tests fail when the change is reverted.
  - Evidence:

### Callers

- [ ] Every caller of the changed code is checked.
  - Evidence:

### CI

- [ ] CI is green.
  - Evidence:
- [ ] Every commit typechecks on its own.
  - Evidence:

### Commits

- [ ] The branch is rebased on the base branch.
  - Evidence:
- [ ] `--force-with-lease` was used only on my own lane branch.
  - Evidence:

### Money and data

- [ ] Money is in integer satang.
  - Evidence:
- [ ] Double payment and partial payment are handled.
  - Evidence:
- [ ] Bangkok midnight is handled.
  - Evidence:
- [ ] A data script has a dry run before `--apply`, and writes an audit log.
  - Evidence:

## Assumptions

## Verified / Assumed / Not checked

- Verified:
- Assumed:
- Not checked:
