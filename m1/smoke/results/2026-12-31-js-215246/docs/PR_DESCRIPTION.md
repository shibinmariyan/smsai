# Add greet function returning hello NAME with a unit test

## Ticket

n/a

## Summary

Adds the exported greet function to src/index.js, returning hello followed by the name, and one unit test in test/index.test.js. The hello export and its test are unchanged. Security review and QA clearance passed on the staged tree.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint passed and npm run test passed with 2 tests and 0 failures on the cleared tree.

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

- 5fdb796 Add greet function returning hello NAME with a unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
