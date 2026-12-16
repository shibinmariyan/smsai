---json
{
  "schema": 1,
  "skill": "stack-js-ts",
  "reference": "nestjs",
  "written_for": "NestJS 10/11; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "written_for NestJS 10/11: https://github.com/nestjs/nest/releases lists v12.7.2 as latest and v11.2.14 as recent; v10 is not listed as current"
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
- Lifecycle hooks (`onModuleInit`, `onApplicationShutdown`) own resource setup and teardown; enable shutdown hooks.

Common mistakes: business logic in controllers; missing `@Injectable()`; DTOs without validators; global state in singleton providers handling per-request data.
