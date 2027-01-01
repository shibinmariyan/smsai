# Add greet function with unit test

## Ticket

n/a

## Summary

Add greet(name) returning hello NAME in src/sample_app, with test_greet in tests/test_hello.py. Design LLD-000001, security review SEC-000001 passed, QA-000001 passed.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check -- pytest passed with 2 tests on the staged tree.

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

6 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `src/sample_app/__init__.py` (modified)
- `tests/test_hello.py` (modified)

## Commits

- 557eb26 Add greet function with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
