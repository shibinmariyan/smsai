# Add greet(name) function with unit test

## Ticket

n/a

## Summary

Add greet(name) to sample_app returning hello NAME, with test_greet. Design LLD-000001, security review SEC-000001, QA QA-000001.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check with pytest: 2 of 2 tests pass. Lint and type check not configured.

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

- 4f44362 Add greet(name) function with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
