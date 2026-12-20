# Handoff: lld, att-004e4ed2 (T-0001)

## Done
- Wrote LLD-000001 (`docs/lld/LLD-000001.md`) for task T-0001, owner Developer 1.
- Scope: add `greet(name: str) -> str` to `src/sample_app/__init__.py`, exported like `hello`; add `tests/test_greet.py` with one unit test.
- Criteria AC-1 (`greet('world') == 'hello world'`), AC-2 (test in `tests/test_greet.py`), AC-3 (pytest passes). These criteria are defined in the LLD, since no BRD or TDD exists on the small tier.
- Must not change: `hello()` and `tests/test_hello.py`.

## Evidence
- Read `src/sample_app/__init__.py:1-2` and `tests/test_hello.py:1-5` (observed).
- No `smsai check` run was made by the Architect. The pytest criterion is therefore not evidenced yet; the developer's check run will be the evidence.

## Open items
- Both pinned inputs are listed, with the hashes the Lead supplied from the runner's stage start output.
- No TDD and no BRD on the small tier: the LLD's `tdd` and `brd` front-matter fields say so.

## Next stage needs
- Developer 1 implements the single task T-0001 as described in the LLD and runs `smsai check` with the project's pytest command after the last edit.
