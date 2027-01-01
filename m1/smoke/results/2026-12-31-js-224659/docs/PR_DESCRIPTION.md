# Add greet(name) function with unit test

## Ticket

n/a

## Summary

Adds an exported greet function to src/index.js that returns hello NAME, with unit tests cited to T-0001 AC1 to AC3.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint and npm run test passed on the cleared tree 2e5197263a5de05bd688f8545ca096a604555aba20ebca70b02f9f8d51b47346 (QA round 3, security round 3).

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

7 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/impl/IMPL-000002.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `src/index.js` (modified)
- `test/index.test.js` (modified)

## Commits

- 145798b Add greet(name) function with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
