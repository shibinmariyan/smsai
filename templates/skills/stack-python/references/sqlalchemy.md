---json
{
  "schema": 1,
  "skill": "stack-python",
  "reference": "sqlalchemy",
  "written_for": "SQLAlchemy 2.1 (2.0-style API, Python 3.11+), Alembic 1.20; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "checked 2026-12-16 against https://docs.sqlalchemy.org/en/21/changelog/migration_21.html (2.1.10 stable, Python 3.11+, [asyncio] extra), https://docs.sqlalchemy.org/en/21/orm/session_basics.html, https://docs.sqlalchemy.org/en/21/orm/queryguide/relationships.html, https://alembic.sqlalchemy.org/en/latest/autogenerate.html (Alembic 1.20.1); not confirmed: the lazy-load-in-async error claim and pool_pre_ping; latest release seen: SQLAlchemy 2.1.10; NOT verified: the async lazy-load error claim and the pool_pre_ping advice are unchanged and unchecked"
}
---
# SQLAlchemy

- Use 2.0 style: `DeclarativeBase`, `Mapped[...]`/`mapped_column`, and `select()` with `session.execute`/`scalars`. Do not introduce legacy `Query` code into 2.0-style projects.
- One session per unit of work (request or job); commit or roll back explicitly; close it. Never share a session between threads or async tasks. Use `async_sessionmaker` with async drivers when the app is async (install `sqlalchemy[asyncio]`; 2.1 no longer pulls in `greenlet` by default).
- Avoid N+1 queries: choose loader strategies deliberately (`selectinload` for collections, `joinedload` for single parents). Lazy loading in async code raises errors; load what you need up front.
- Use bound parameters; if you must use `text()`, pass parameters.
- In 2.1 every execution autoflushes, including `text()` statements.
- Constraints, indexes and nullability belong in the model and in the migration; do not rely on application checks alone.
- Alembic: autogenerate then review the script; each revision reversible where possible; never edit an applied revision; keep data migrations separate from schema changes. See the database-change skill.
- Set naming conventions for constraints so migrations are stable.
- Pool settings and timeouts come from configuration; use `pool_pre_ping` for long-lived connections.
- Do not run DDL or migrations from agent sessions.

Common mistakes: expiring objects after commit then reading them; mixing sync and async engines; `session.query` in new code; unbounded `.all()` on large tables.
