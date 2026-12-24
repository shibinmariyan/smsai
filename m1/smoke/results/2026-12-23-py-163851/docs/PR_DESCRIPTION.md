# Add greet(name) function with unit tests

## Ticket

n/a

## Summary

Adds greet(name) to sample_app, returning "hello <name>", next to the existing hello(). Adds two unit tests in tests/test_hello.py. Design LLD-000001, implementation IMPL-000001, security review SEC-000001 (pass), QA QA-000001 (pass).

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

pytest: 3 tests passed (smsai check chk-005). No lint or type-check command is confirmed for the project, so neither was run.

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

- e8145af Add greet(name) function with unit tests

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
