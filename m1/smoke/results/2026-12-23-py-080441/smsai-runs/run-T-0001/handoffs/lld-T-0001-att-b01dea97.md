# Handoff: lld, attempt att-b01dea97 (task T-0001)

## Done
- Wrote LLD-000001 at `docs/lld/LLD-000001.md`: scope, two criteria (AC-1 `greet("world") == "hello world"`,
  AC-2 the test passes under `pytest`), the signature `greet(name)` returning `'hello ' + name`, the new test
  file `tests/test_greet.py`, and the must-not-change list (`hello()` and its test stay as they are).

## Evidence
- Observed, from reading the files (no check run): `src/sample_app/__init__.py:1-2` (only `hello()`),
  `tests/test_hello.py:1-5`, `pyproject.toml:4` and `pyproject.toml:6-8` (pytest paths and `pythonpath = ["src"]`).
- No `smsai check` run was made. Nothing here claims that pytest passes; that is for the Developer's check run.

## Open items
- None for this stage. The user's accepted option is applied; where nothing was specified, the simplest behaviour is used
  (no input validation; a non-string `name` raises `TypeError` from the concatenation, not covered by a criterion).
- No TDD or BRD exists for this small-tier task; the LLD front matter says so.

## For the next stage
- Developer: add `greet` to `src/sample_app/__init__.py` after `hello()`, add `tests/test_greet.py` as in the LLD,
  then run `smsai check` with `pytest` after the last edit and cite the run.
- No injection flags. No secrets or personal data were read or written.
