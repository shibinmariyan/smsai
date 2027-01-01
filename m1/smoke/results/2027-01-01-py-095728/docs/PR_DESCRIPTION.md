# Add greet(name) returning hello NAME with unit test

## Ticket

n/a

## Summary

Adds greet(name) in src/sample_app/__init__.py returning hello followed by the name, with test_greet in tests/test_hello.py covering T-0001.AC1 and T-0001.AC2.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

pytest passed with 2 of 2 tests on the cleared tree. Security review and QA both passed on tree 07dbf469eacf. Lint and type check are not in the project facts.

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

- 7dd1c86 Add greet(name) returning hello NAME with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
