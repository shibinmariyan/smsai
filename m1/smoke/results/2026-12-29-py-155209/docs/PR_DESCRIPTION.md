# Add greet(name) function with unit test

## Ticket

n/a

## Summary

Adds greet(name) which returns hello followed by name, plus test_greet covering T-0001 AC1 and AC2. The change is limited to src/sample_app/__init__.py and tests/test_hello.py, with the LLD, implementation, security and QA documents.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check -- pytest passed 2 tests on the QA staged tree (chk-005).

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

- 47a4bbe Add greet(name) function with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
