# LLD handoff

Produced `docs/lld/LLD-000001.md` for task T-0001.

The design extends `src/index.js` with the named `greet(name)` export and extends `test/index.test.js` with a unit test for the required `hello <name>` result. Existing module and test conventions are preserved. No application code or tests were changed in this stage.

Evidence used: `src/index.js:1`, `test/index.test.js:1-7`, and the task request `T-0001`.

Open item: `[ASSUMPTION A-001]` allows JavaScript interpolation for non-string inputs because the request does not define validation or coercion policy.
