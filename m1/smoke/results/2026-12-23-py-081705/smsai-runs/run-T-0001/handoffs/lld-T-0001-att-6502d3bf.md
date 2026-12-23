# Handoff: lld (att-6502d3bf), task T-0001

## Done
- Wrote LLD-000001 (`docs/lld/LLD-000001.md`), owner Developer 1, task T-0001.
- Covers: file `src/sample_app/__init__.py` (new `greet(name)` after `hello()`), new test file `tests/test_greet.py`, signature, return value `'hello ' + name`, errors (none expected; non-string raises TypeError, recorded as A-002), configuration (none), what must not change (`hello()`, `tests/test_hello.py`).

## Evidence
- Existing code read: `src/sample_app/__init__.py:1-2`, `tests/test_hello.py:1-5`. `tests/` holds only `test_hello.py`, so `tests/test_greet.py` is new.
- No check runs were made; this stage writes a design document only.

## Assumptions and open items (need the user)
- A-001: no BRD or TDD exists for the small tier, so the two behaviours are taken from the request and the plan. The user confirms or corrects them.
- A-002: the caller passes a string for `name`.
- R-1: the project's test command and import path are not confirmed by this LLD; the developer takes them from the facts file and runs them with `smsai check`.

## Notes for the Lead
- The runner's trace check may expect the TDD Implementation tasks table to list T-0001 with an owner. The small tier has no TDD, so the owner is recorded in the LLD front matter only. Flagged for the Lead to confirm.

## Next stage needs
- Developer 1 (implementation) needs the user's approval of this LLD and of A-001 and A-002, then the LLD as the input.
