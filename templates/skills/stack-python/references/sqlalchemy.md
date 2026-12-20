---json
{
  "schema": 1,
  "skill": "stack-python",
  "reference": "sqlalchemy",
  "written_for": "SQLAlchemy 2.1 (2.0-style API, Python 3.11+), Alembic 1.20; reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 against https://docs.sqlalchemy.org/en/21/changelog/migration_21.html (2.1.10 stable, Python 3.11+, [asyncio] extra), session_basics, queryguide/relationships and https://alembic.sqlalchemy.org/en/latest/autogenerate.html (Alembic 1.20.1); 2026-12-20 against https://docs.sqlalchemy.org/en/21/orm/extensions/asyncio.html (Preventing Implicit IO: lazy loads fail under asyncio; selectinload, lazy=raise, AsyncAttrs.awaitable_attrs) and https://docs.sqlalchemy.org/en/21/core/pooling.html (Disconnect Handling - Pessimistic: pool_pre_ping tests at checkout, recycles stale connections, not mid-transaction drops); docs release 2.1.10"
}
---
# SQLAlchemy

- Use 2.0 style: `DeclarativeBase`, `Mapped[...]`/`mapped_column`, and `select()` with `session.execute`/`scalars`. Do not introduce legacy `Query` code into 2.0-style projects.
- One session per unit of work (request or job); commit or roll back explicitly; close it. Never share a session between threads or async tasks. Use `async_sessionmaker` with async drivers when the app is async (install `sqlalchemy[asyncio]`; 2.1 no longer pulls in `greenlet` by default).
- Avoid N+1 queries: choose loader strategies deliberately (`selectinload` for collections, `joinedload` for single parents). Under asyncio no implicit IO is allowed, so a lazy load fails: load up front (`selectinload` for collections), declare `lazy="raise"`, or await `obj.awaitable_attrs.<name>` (`AsyncAttrs`).
- Use bound parameters; if you must use `text()`, pass parameters.
- In 2.1 every execution autoflushes, including `text()` statements.
- Constraints, indexes and nullability belong in the model and in the migration; do not rely on application checks alone.
- Alembic: autogenerate then review the script; each revision reversible where possible; never edit an applied revision; keep data migrations separate from schema changes. See the database-change skill.
- Set naming conventions for constraints so migrations are stable.
- Pool settings and timeouts come from configuration; set `pool_pre_ping=True` so each checkout tests the connection and recycles a stale one (a small checkout cost; it does not cover a connection dropped mid-transaction).
- Do not run DDL or migrations from agent sessions.

Common mistakes: expiring objects after commit then reading them; mixing sync and async engines; `session.query` in new code; unbounded `.all()` on large tables.
