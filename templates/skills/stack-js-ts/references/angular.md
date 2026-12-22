---json
{
  "schema": 1,
  "skill": "stack-js-ts",
  "reference": "angular",
  "written_for": "Angular 21 (LTS) and 22 (active); reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 against https://angular.dev/reference/releases, https://angular.dev/guide/components/advanced-configuration, https://angular.dev/guide/templates/control-flow; latest release seen: 22.3.3"
}
---
# Angular

- Follow the project's style: standalone components or NgModules; do not convert without a design decision.
- Keep components thin and presentational where possible; services hold logic and state; inject with `inject()` or constructors as the project does.
- `OnPush` is the default change detection since v22; on v21 set `ChangeDetectionStrategy.OnPush` on new components. Prefer signals or `async` pipe over manual subscriptions. Unsubscribe from long-lived observables (`takeUntilDestroyed`, `async` pipe).
- Typed reactive forms; validate on the server too. Avoid template-driven forms for complex cases.
- HTTP through `HttpClient` with interceptors for auth and errors; do not scatter URLs; type responses and validate at the boundary.
- Routing: lazy-load feature routes; use functional guards and resolvers; protect routes and the API, since client guards are not security.
- Templates: use the built-in control flow (`@if`, `@for` with `track`) with a unique `track` expression. Do not bypass sanitisation (`bypassSecurityTrust*`) without review.
- Strict TypeScript and template type checking stay on.
- Tests: `TestBed` with minimal imports; test components through the DOM; mock HTTP with the testing controller.

Common mistakes: nested subscriptions; leaking subscriptions; heavy logic in templates; default change detection everywhere; two-way binding hiding data flow.
