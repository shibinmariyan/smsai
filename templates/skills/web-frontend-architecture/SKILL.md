---json
{
  "schema": 1,
  "name": "web-frontend-architecture",
  "description": "Use when choosing frontend structure: SPA, multi-page, micro-frontends, shared design systems, state and routing, server components and islands.",
  "version": "0.1.0",
  "owner": "smsai",
  "references": [],
  "triggers": {
    "keywords": [
      "micro-frontend",
      "spa",
      "module federation",
      "frontend architecture",
      "islands"
    ],
    "paths": []
  }
}
---
# web-frontend-architecture

## Decide
- SPA: rich interaction behind a login, little SEO need. Multi-page or server-rendered: content sites, SEO, simple interactions. Islands or server components: mostly static content with interactive parts.
- Micro-frontends (Module Federation, single-spa, Web Components, server composition) pay off only when several teams must deploy independently. For one team they add cost: duplicated dependencies, slower pages, inconsistent UX, harder debugging. Default to a modular single app.

## Rules
- If micro-frontends are chosen: define the contract between shell and parts (routing, events, shared state), share a design system and tokens, version shared libraries, and own cross-app concerns (auth, errors, analytics) once.
- Avoid shared global state between independently deployed parts; communicate through narrow events or URLs.
- Isolate styles (scoping, naming rules or shadow DOM) so parts cannot break each other.
- Keep bundle size budgets and measure loading performance.
- Routing ownership is explicit: the shell owns top-level routes.
- Decide where rendering happens (server, build time, client) per route and record it.

## References

None yet. Per-topic references are added in a later release; use the rules above and the project's own conventions.
