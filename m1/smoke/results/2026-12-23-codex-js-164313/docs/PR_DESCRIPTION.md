# Add greet function and unit test

## Ticket

n/a

## Summary

Add exported greet(name) returning hello followed by the name, with a unit test and design, implementation, security and QA reports.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

Implementation lint and both unit tests passed. Security review passed with secret scan and unit tests. QA passed and recorded clearance for tree 8756a96205fa.

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

6 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `src/index.js` (modified)
- `test/index.test.js` (modified)

## Commits

- 9e1db54 Add greet function and unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
