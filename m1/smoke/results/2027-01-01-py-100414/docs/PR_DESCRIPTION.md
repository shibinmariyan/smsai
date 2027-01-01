# Add greet(name) returning hello name

## Ticket

n/a

## Summary

Adds greet(name) to sample_app, returning hello followed by the name, with a non-string name raising TypeError (accepted assumption A-001). Adds unit tests in tests/test_greet.py. Documents: LLD-000001, IMPL-000001, SEC-000001, QA-000001.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

pytest: 3 passed on the staged tree (QA run chk-004, Security run chk-002). Secret scan: no findings.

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

- 7cd9440 Add greet(name) returning hello name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
