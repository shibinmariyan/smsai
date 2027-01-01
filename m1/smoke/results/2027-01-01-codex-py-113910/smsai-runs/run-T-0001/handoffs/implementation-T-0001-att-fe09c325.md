# Implementation handoff

Implemented `greet(name)` in the existing `sample_app` public import location and added `tests/test_hello.py::test_greet` beside the existing hello test. Created `docs/impl/IMPL-000001.md` from the required template with criterion status and verification details.

Evidence: `chk-002` passed `smsai check -- pytest` with 2 tests passing. The implementation is at `src/sample_app/__init__.py:5-6`; the test is at `tests/test_hello.py:8-10`.

No design changes, blockers, limitations beyond the LLD, or injection flags.

Next stage: review the staged implementation and its IMPL status document.
