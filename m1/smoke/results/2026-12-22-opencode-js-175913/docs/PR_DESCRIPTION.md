# Add greet(name) export

## Ticket

n/a

## Summary

Add greet(name) to src/index.js returning hello <name> and keep hello() unchanged. Add unit test covering greet(name).

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check chk-005: npm run lint (pass). smsai check chk-006: npm run test (pass, 2 tests).

## Notes for reviewer

trivial: no security review, no QA clearance (the runner gates passed).

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

3 file(s) changed:

- `docs/impl/IMPL-T-0001.md` (added)
- `src/index.js` (modified)
- `test/index.test.js` (modified)

## Commits

- 3f96717 Add greet(name) export

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
