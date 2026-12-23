# Add greet function

## Ticket

n/a

## Summary

Add greet(name) returning hello <name> with a unit test.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

Lint and unit tests passed via smsai check (chk-006, chk-005). No separate type-check command is configured.

## Notes for reviewer

trivial: no security review, no QA clearance (the runner gates passed).

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

3 file(s) changed:

- `docs/impl/IMPL-T-0001.md` (added)
- `src/index.js` (modified)
- `test/index.test.js` (modified)

## Commits

- fec28b1 Add greet function

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
