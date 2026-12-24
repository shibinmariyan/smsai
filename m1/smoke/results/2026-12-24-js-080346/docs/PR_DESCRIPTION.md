# Add greet(name) returning hello NAME

## Ticket

n/a

## Summary

Adds greet(name) in src/index.js next to hello, returning the string hello followed by name, with a unit test in test/index.test.js. Per LLD-000001; security review SEC-000001 and QA-000001 passed on the staged tree.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint and npm run test pass on the cleared tree (QA check runs). Two unit tests pass: hello and greet.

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

- 9f57a17 Add greet(name) returning hello NAME

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
