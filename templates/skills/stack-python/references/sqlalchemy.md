---json
{
  "schema": 1,
  "skill": "stack-python",
  "reference": "sqlalchemy",
  "written_for": "SQLAlchemy 2.0 style (typed `Mapped`, `select()`), Alembic; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "not checked: 2.0.x line is active (https://docs.sqlalchemy.org/en/20/changelog/changelog_20.html) but the 2.0-style guidance and Alembic claims were not checked against the migration docs"
}
---
# SQLAlchemy

- Use 2.0 style: `DeclarativeBase`, `Mapped[...]`/`mapped_column`, and `select()` with `session.execute`/`scalars`. Do not introduce legacy `Query` code into 2.0-style projects.
- One session per unit of work (request or job); commit or roll back explicitly; close it. Never share a session between threads or async tasks. Use `async_sessionmaker` with async drivers when the app is async.
- Avoid N+1 queries: choose loader strategies deliberately (`selectinload` for collections, `joinedload` for single parents). Lazy loading in async code raises errors; load what you need up front.
- Use bound parameters; if you must use `text()`, pass parameters.
- Constraints, indexes and nullability belong in the model and in the migration; do not rely on application checks alone.
- Alembic: autogenerate then review the script; each revision reversible where possible; never edit an applied revision; keep data migrations separate from schema changes. See the database-change skill.
- Set naming conventions for constraints so migrations are stable.
- Pool settings and timeouts come from configuration; use `pool_pre_ping` for long-lived connections.
- Do not run DDL or migrations from agent sessions.

Common mistakes: expiring objects after commit then reading them; mixing sync and async engines; `session.query` in new code; unbounded `.all()` on large tables.
