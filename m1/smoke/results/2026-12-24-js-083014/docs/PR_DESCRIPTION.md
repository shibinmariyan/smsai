# Add greet(name) returning hello name

## Ticket

n/a

## Summary

Adds greet(name) in src/index.js beside hello, returning the string hello followed by the name. hello is unchanged. Adds one unit test in test/index.test.js covering greet. Design in LLD-000001, implementation in IMPL-000001, security review SEC-000001 passed, QA-000001 cleared the tree.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint passed (node --check). npm run test passed, 2 of 2. Secret scan on staged tree: no findings. Assumption A-001 (name inserted unchanged, no trim or validation) is untested and was accepted by the user.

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

- 3c31e8e Add greet(name) returning hello name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
