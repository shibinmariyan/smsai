# Add greet(name) returning hello name with unit tests

## Ticket

n/a

## Summary

Adds greet(name) to src/sample_app/__init__.py returning the string hello followed by the name, and tests in tests/test_hello.py: test_greet covers AC1 and test_greet_empty_name covers AC2.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

pytest: 3 passed on the staged tree (check run chk-008). Security review SEC-000001 passed (round 2). QA-000001 cleared the tree. Lint and type check are not in the project facts and were not run.

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

7 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/impl/IMPL-000002.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `src/sample_app/__init__.py` (modified)
- `tests/test_hello.py` (modified)

## Commits

- 7b60f49 Add greet(name) returning hello name with unit tests

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
