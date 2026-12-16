---json
{
  "schema": 1,
  "skill": "stack-js-ts",
  "reference": "angular",
  "written_for": "Angular 17-19 (standalone components, signals, new control flow); reviewed each SMSAI release",
  "verified": false,
  "verified_note": "written_for Angular 17-19 is out of support: https://angular.dev/reference/releases lists v2 to v20 as end-of-life; active is Angular 22, LTS is Angular 21"
}
---
# Angular

- Follow the project's style: standalone components (default in current versions) or NgModules; do not convert without a design decision.
- Keep components thin and presentational where possible; services hold logic and state; inject with `inject()` or constructors as the project does.
- Use `OnPush` change detection for new components; prefer signals or `async` pipe over manual subscriptions. Unsubscribe from long-lived observables (`takeUntilDestroyed`, `async` pipe).
- Typed reactive forms; validate on the server too. Avoid template-driven forms for complex cases.
- HTTP through `HttpClient` with interceptors for auth and errors; do not scatter URLs; type responses and validate at the boundary.
- Routing: lazy-load feature routes; use functional guards and resolvers; protect routes and the API, since client guards are not security.
- Templates: use the built-in control flow (`@if`, `@for` with `track`) in versions that support it; `trackBy` otherwise. Do not bypass sanitisation (`bypassSecurityTrust*`) without review.
- Strict TypeScript and template type checking stay on.
- Tests: `TestBed` with minimal imports; test components through the DOM; mock HTTP with the testing controller.

Common mistakes: nested subscriptions; leaking subscriptions; heavy logic in templates; default change detection everywhere; two-way binding hiding data flow.
