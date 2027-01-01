# Add greet(name) function and unit test

## Ticket

n/a

## Summary

Adds greet(name) to sample_app, returning hello followed by a space and name. Adds tests/test_greet.py covering T-0001 AC1 and AC2. hello and its test are unchanged.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check -- pytest passed 2 of 2 on the cleared tree 05060ebe. Security review and QA passed on that tree. Lint and type check are not configured in the project.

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
- `tests/test_greet.py` (added)

## Commits

- f2ff637 Add greet(name) function and unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
