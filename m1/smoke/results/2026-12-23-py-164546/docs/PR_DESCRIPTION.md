# Add greet(name) function with unit test

## Ticket

n/a

## Summary

Adds greet(name) to src/sample_app/__init__.py, returning 'hello <name>', and test_greet in tests/test_hello.py. No input validation (assumption A-001).

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check -- pytest: 2 passed on the staged tree (QA chk-004). Secret scan clean. Lint and type check are not in the project facts.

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

- 4814ea5 Add greet(name) function with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
