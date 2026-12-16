---json
{
  "schema": 1,
  "skill": "stack-js-ts",
  "reference": "node-express",
  "written_for": "Node 22/24/26 LTS, Express 5 (Express 4 in maintenance until December 2027); reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 against https://nodejs.org/en/about/previous-releases (v22, v24, v26 LTS; v20 EOL 2026-03-24), https://expressjs.com/en/support/, https://expressjs.com/en/guide/migrating-5.html; latest release seen: Node v26.15.0"
}
---
# Node and Express

- Structure: routes parse and validate, services hold logic, data access is separate. Keep the app creation separate from `listen` so tests can import it.
- Validate every body, query and parameter with a schema library the project uses; reject unknown fields where the contract is strict.
- Central error middleware (four arguments) returns consistent errors and never leaks stack traces in production. Express 5 (needs Node 18+) forwards rejected promises to error middleware; in Express 4 pass async errors to `next` (wrap handlers).
- Express 5: `req.body` is `undefined` unless a parser ran; wildcards must be named (`/*splat`); `express.static` ignores dotfiles by default.
- Security basics: `helmet` or equivalent headers, explicit CORS origins, rate limiting on auth and expensive routes, body size limits, no wildcard CORS with credentials.
- Do not trust `req.ip` or forwarded headers unless `trust proxy` is configured for your actual proxy.
- Configuration from the environment, validated at startup; fail fast if missing.
- Graceful shutdown: stop accepting, finish in-flight requests, close connections.
- Use structured logging with request ids; do not log secrets, tokens or personal data.
- Never block the event loop: move CPU-heavy work to workers or a queue; use streams for large payloads.
- Uploads: limit size and type, store outside the web root, generate names yourself.

Common mistakes: missing `await` in handlers; error middleware registered before routes; sending two responses; unbounded `.find()` queries.
