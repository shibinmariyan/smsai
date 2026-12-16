---json
{
  "schema": 1,
  "skill": "stack-js-ts",
  "reference": "testing",
  "written_for": "Vitest 2/3, Jest 29, node:test; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "written_for Vitest 2/3 and Jest 29 not current: latest Vitest is v5.1.2 (https://github.com/vitest-dev/vitest/releases) and latest Jest is v30.5.2 (https://github.com/jestjs/jest/releases); Jest 29 and Vitest 2/3 are not on the current release pages"
}
---
# JS/TS testing

- Use the runner already in the project (Vitest, Jest or `node:test`); do not add another. Run tests only through the confirmed check command.
- Name tests after the criterion they prove; keep one behaviour per test.
- Arrange, act, assert. Assert outcomes and rendered output, not implementation details or call counts, unless the call is the behaviour.
- Mock only at boundaries (network, time, filesystem, third-party services). Use fake timers for time; reset mocks and restore globals between tests.
- No real network or shared state in unit tests. Isolate data per test.
- Always await async assertions (`await expect(...).rejects...`); a missing `await` makes a test pass vacuously.
- UI tests: query by role and label (Testing Library), interact like a user, avoid querying by class or internal ids; wait for async UI with the library's utilities, not fixed sleeps.
- Test error paths and boundaries, not only the happy path.
- Snapshots only for small, stable output; review snapshot diffs rather than updating blindly.
- End-to-end tests use the project's driver, with stable selectors and per-test data.
- A flaky test is a bug: fix or report; do not retry until green or skip.
