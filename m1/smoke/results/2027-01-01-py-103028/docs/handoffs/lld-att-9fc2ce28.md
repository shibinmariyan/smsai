# Handoff: lld (att-9fc2ce28), task T-0001

## Done

- Wrote `docs/lld/LLD-000001.md` for T-0001 on the small tier. No BRD or TDD exists on this tier, so the LLD holds the criteria `T-0001.AC1` and `T-0001.AC2` from the request.
- Design: add `greet(name)` to `src/sample_app/__init__.py`, returning `'hello '` plus the name. Add a unit test in `tests/test_greet.py`. `hello()` is unchanged.
- The LLD was not changed in this attempt. Its approval record is the runner's.

## Evidence

- `src/sample_app/__init__.py:1-2` holds only `hello()`, which returns a fixed string. It is not reused, so `greet` is new.
- `tests/test_hello.py:1-5` is the test pattern to follow.
- `pyproject.toml:6-8` sets the test paths and the `src` path. The confirmed test command is `pytest` (`.smsai/facts.json`).
- No check run was made. This is a design document, so no pass is claimed.

## Open items

- None in the LLD. No assumptions are declared.
- The task field names T-0001 with owner Developer 1, because the small tier has no TDD task table to cite.

## For the next stage

- Developer 1 implements `greet` and the test cases in the LLD, then runs `pytest` with `smsai check`.
