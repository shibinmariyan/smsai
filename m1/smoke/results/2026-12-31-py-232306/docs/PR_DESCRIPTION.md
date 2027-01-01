# Add greet name function returning hello name

## Ticket

n/a

## Summary

Adds greet(name) in src/sample_app/__init__.py returning the string hello followed by name, with a unit test in tests/test_hello.py. Covers T-0001.AC1 and AC2.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check pytest passed, 2 tests, on the cleared tree 957f7771b050. Security review SEC-000001 passed. QA-000001 passed.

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

- a575ea3 Add greet name function returning hello name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
