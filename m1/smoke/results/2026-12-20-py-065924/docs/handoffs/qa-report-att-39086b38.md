---json
{
  "id": "QA-000001",
  "kind": "qa-report",
  "task": "T-0001",
  "owner": "QA Engineer",
  "lld": "LLD-000001",
  "impl": "IMPL-000001",
  "attempt": "att-39086b38",
  "round": 1,
  "verdict": "pass",
  "covers": ["AC-1", "AC-2", "AC-3"]
}
---
# QA-000001: QA report, round 1, task T-0001

## Verdict

PASS for AC-1, AC-2 and AC-3. No finding is open.

## Commands run by this stage

- `smsai check -- pytest`: check run `chk-003`, passed. Output: `collected 2 items`, `tests/test_greet.py .`, `tests/test_hello.py .`, `2 passed`. Run by the QA Engineer on the current staged tree, not the developer's run (`chk-001`).
- Lint and type check: not run by this stage. The task brief named only the project pytest command. Their status is unknown to this stage and is not reported as passed.

## Criteria

| Criterion | Result | Evidence |
|---|---|---|
| AC-1: `greet('world')` returns `'hello world'` | met | `src/sample_app/__init__.py:5-6` defines `greet` as `'hello ' + name`; `tests/test_greet.py:4-6` asserts `greet('world') == 'hello world'`; passes in `chk-003`. |
| AC-2: the unit test for `greet` lives in `tests/test_greet.py` | met | File exists at `tests/test_greet.py`, contains `test_greet` at line 5, with `# covers: AC-1` at line 4. Collected by pytest in `chk-003`. |
| AC-3: `pytest` passes on the whole project | met | `chk-003`: 2 passed, both `tests/test_greet.py` and `tests/test_hello.py`, pytest 9.2.0, Python 3.13.18. |

## Other checks

- `hello()` is unchanged: `src/sample_app/__init__.py:1-2` returns `'hello'`, as the LLD requires.
- `tests/test_hello.py` is not in the changed paths and still passes in `chk-003`.
- The test has a real assertion (`assert greet('world') == 'hello world'`), not a placeholder.
- Traceability: the test is tied to AC-1 by the `covers: AC-1` comment above it.

## Findings

None.

## Clearance

Issued for the criteria above, on the staged tree that `chk-003` ran against. Items the runner or other roles own and this stage did not check:

- Tree hash: not supplied to this stage (unknown). The runner binds the clearance to the staged tree at commit.
- Security Reviewer pass on the same tree: not checked by this stage; the runner's commit gate requires it.
- Traceability gate: not run by this stage; the runner runs it.
- Full suite: `chk-003` ran the whole project test suite (`testpaths: tests`), so it is the full suite for this tree.
- Lint and type check: not in the project facts as seen by this stage; not reported as passed.
- Failures already present on the base commit: none observed in `chk-003`.
- Out-of-scope bugs or settings to add: none raised by this stage.
