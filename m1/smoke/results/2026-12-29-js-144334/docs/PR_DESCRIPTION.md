# Add greet(name) returning hello name

## Ticket

n/a

## Summary

Adds an exported greet function to src/index.js that returns hello followed by the name, with one unit test in test/index.test.js. Covers T-0001.AC1.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

Lint and unit tests passed on the staged tree (2 of 2). Secret scan passed. Security review SEC-000001 passed and QA-000001 cleared.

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

- f8a8535 Add greet(name) returning hello name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
