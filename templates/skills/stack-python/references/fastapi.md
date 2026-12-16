---json
{
  "schema": 1,
  "skill": "stack-python",
  "reference": "fastapi",
  "written_for": "FastAPI 0.128+ with Pydantic v2; reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 against https://fastapi.tiangolo.com/how-to/migrate-from-pydantic-v1-to-pydantic-v2/ (0.126.0 dropped Pydantic v1, 0.128.0 dropped pydantic.v1) and https://fastapi.tiangolo.com/advanced/lifespan/; latest release seen: 0.168.1 (2026-12-14)"
}
---
# FastAPI

- Keep routers thin: parse and validate, call a service function, return a response model. Business logic does not live in route functions.
- Declare request and response models with Pydantic (v2 syntax: `model_validate`, `model_dump`, `field_validator`). Set `response_model` so internal fields do not leak.
- Use dependency injection (`Depends`) for database sessions, the current user and settings; override dependencies in tests instead of patching.
- Choose `async def` only when the work awaits non-blocking I/O. A blocking call in `async def` stalls the event loop; use `def` (run in a threadpool) or an async driver.
- Raise `HTTPException` or register exception handlers for domain errors; return consistent error bodies and correct status codes (201 create, 204 no body, 409 conflict, 422 validation).
- Authentication: use the framework's security utilities with a vetted library; check authorization in a dependency on every protected route, not only at login.
- Settings: a Pydantic settings class reading the environment; never read env vars inside routes.
- Startup and cleanup use lifespan: `Depends(..., scope="lifespan")` dependencies, or `FastAPI(lifespan=...)`. `@app.on_event` is deprecated and skipped when a lifespan handler is passed.
- Pagination and filtering are explicit query parameters with bounds. Cap page sizes.
- CORS: list exact origins; do not combine wildcard origins with credentials.
- Background work that must survive a restart belongs in a job queue, not `BackgroundTasks`.

Common mistakes: returning ORM objects directly; shared mutable defaults in models; opening a session per call without closing; catching validation errors and hiding them.
