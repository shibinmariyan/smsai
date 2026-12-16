---json
{
  "schema": 1,
  "skill": "stack-js-ts",
  "reference": "node-express",
  "written_for": "Node 20/22 LTS, Express 4 and 5; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "written_for Node 20/22 LTS: Node 20 is end-of-life per https://nodejs.org/en/about/previous-releases (v22, v24, v26 listed as LTS); Express 5 is the current major (v5.3.0) per https://github.com/expressjs/express/releases"
}
---
# Node and Express

- Structure: routes parse and validate, services hold logic, data access is separate. Keep the app creation separate from `listen` so tests can import it.
- Validate every body, query and parameter with a schema library the project uses; reject unknown fields where the contract is strict.
- Central error middleware (four arguments) returns consistent errors and never leaks stack traces in production. In Express 4, async handler errors must be passed to `next` (wrap handlers); Express 5 forwards rejected promises.
- Security basics: `helmet` or equivalent headers, explicit CORS origins, rate limiting on auth and expensive routes, body size limits, no wildcard CORS with credentials.
- Do not trust `req.ip` or forwarded headers unless `trust proxy` is configured for your actual proxy.
- Configuration from the environment, validated at startup; fail fast if missing.
- Graceful shutdown: stop accepting, finish in-flight requests, close connections.
- Use structured logging with request ids; do not log secrets, tokens or personal data.
- Never block the event loop: move CPU-heavy work to workers or a queue; use streams for large payloads.
- Uploads: limit size and type, store outside the web root, generate names yourself.

Common mistakes: missing `await` in handlers; error middleware registered before routes; sending two responses; unbounded `.find()` queries.
