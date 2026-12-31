# Add greet(name) returning hello NAME

## Ticket

n/a

## Summary

Adds greet(name) next to hello in sample_app, returning hello followed by one space and the name. The test is in tests/test_greet.py. hello() is unchanged. Per LLD-000001, SEC-000001 and QA-000001.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

pytest: 2 passed (test_greet, test_hello) on the staged tree 5a2fa6309cdf. Security secret scan: no findings.

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

6 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `src/sample_app/__init__.py` (modified)
- `tests/test_greet.py` (added)

## Commits

- baa249d Add greet(name) returning hello NAME

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
