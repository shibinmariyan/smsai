---json
{
  "schema": 1,
  "skill": "stack-js-ts",
  "reference": "nestjs",
  "written_for": "NestJS 12; reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 and 2026-12-20 against https://docs.nestjs.com/migration-guide (12 is the latest major; running Nest 12 needs Node 20.19+ or 22.12+, 21.x not supported). NestJS publishes no version support policy (docs.nestjs.com/support and the repository SECURITY.md state none), so this reference claims NestJS 12 only and says nothing about fixes for older majors"
}
---
# NestJS

- One feature per module; export only what other modules need. Avoid circular module dependencies; fix with a shared module, not `forwardRef`, where possible.
- Controllers handle HTTP only; providers (services) hold logic; inject through constructors. Do not instantiate providers with `new`.
- Validate input with DTO classes plus a global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`). Never trust raw bodies.
- Use guards for authentication and authorization, interceptors for cross-cutting behaviour, filters for error mapping. Apply guards globally or per controller so no route is left open by accident.
- Configuration through `ConfigModule` with validation; no direct `process.env` in services.
- Provider scope: default singleton; request-scoped providers cost performance and spread to dependents, so use them only when required.
- Throw built-in HTTP exceptions or map domain errors in a filter.
- Tests: `Test.createTestingModule` with overridden providers; e2e tests with supertest against a test app instance.
- Nest 12 runs on Node 20.19+ or 22.12+; ESM is optional (`"type": "module"` needs `nodenext` and `.js` import extensions). `ConfigModule` `validationSchema` accepts Standard Schema libraries; Joi needs v18+.
- Lifecycle hooks (`onModuleInit`, `onApplicationShutdown`) own resource setup and teardown; enable shutdown hooks.

Common mistakes: business logic in controllers; missing `@Injectable()`; DTOs without validators; global state in singleton providers handling per-request data.
