# QA handoff, T-0001, attempt att-c38a02fb

Outcome: blocked (test verdict pass; clearance not issued).

## Done
- Ran `pytest` through `smsai check --run run-T-0001` as check run chk-003: passed, 2 of 2 (`tests/test_hello.py`).
- AC-1 met: `test_greet` (`tests/test_hello.py:8-10`), implementation `src/sample_app/__init__.py:5-6`.
- AC-2 met: `hello()` unchanged (`src/sample_app/__init__.py:1-2`, diff against 722df5d empty for that body), `test_hello` unchanged and passing.
- Wrote the QA report `docs/qa/QA-000001.md` (round 1).

## Blockers for the Lead
1. Pinned hash mismatch. `sha256sum docs/impl/IMPL-000001.md` = 8358ad879560a7f9248ba0ae111bc1536b6636052204c26fac7ce6823b2b3597. The pinned afc959a8... is not valid for the file now. The file was not edited. Content matches the handoff claims as far as observed; what changed from the pinned version is unknown.
2. No confirmed lint or type-check command in `.smsai/facts.json`. Not run; status not runnable. The clearance needs them to pass or the user to accept them as not runnable.

## Open items for others
- SEC-000002 F-1 (low, non-str input raises TypeError): owner Analyst, per LLD-000001 Risks. Not a QA fix.

## Next stage needs
- Lead: decide on the pinned hash and the lint/type-check question, then QA runs again on the same staged tree for the clearance.
