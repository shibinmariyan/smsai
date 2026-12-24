# Add greet(name) returning hello name

## Ticket

n/a

## Summary

Adds greet(name) to src/sample_app/__init__.py. It returns the string hello followed by name, with no input validation (accepted assumption A-001 in LLD-000001). Adds test_greet in tests/test_hello.py.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check -- pytest passed on the staged tree (2 passed). Security review SEC-000001 passed; QA clearance QA-000001 passed on the same tree.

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

- 53ea532 Add greet(name) returning hello name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
