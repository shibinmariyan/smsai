---json
{
  "schema": 1,
  "name": "database-change",
  "description": "Use when adding or changing a schema, migration, query or data access: safe migrations, rollback and review.",
  "version": "0.1.0",
  "owner": "smsai",
  "triggers": {
    "keywords": [
      "migration",
      "schema",
      "index",
      "rollback"
    ],
    "paths": [
      "**/migrations/**",
      "**/*.sql",
      "**/alembic/**"
    ]
  }
}
---
# database-change

## Overview
A database change is safe when it can be applied, verified and undone without data loss, and when running code works before and after it.

## Inputs
- The TDD or LLD data design, the migration tool and conventions in the project facts, and any user-approved read results.

## Procedure
1. Use the project's migration tool; one reversible step per migration, with its down or rollback path, or a stated reason why it cannot be undone.
2. Prefer expand then contract for breaking changes: add the new shape, migrate data, switch code, remove the old shape in a later release.
3. State lock and duration risk for large tables (index builds, column rewrites, defaults); choose online-safe forms where the database offers them.
4. Check the data design: keys, constraints, nullability, indexes for the queries that will run, types and character sets.
5. Review queries for injection safety (parameters only), N+1 patterns and missing indexes.
6. Write migrations so they are idempotent where the tool allows and never depend on application code that may change.
7. Never write to a database from an agent session. Apply migrations through the project's own process, run by the user. To look at data, request a user-approved read.
8. The DB Engineer reviews; developers implement from the approved design. List each migration file and its rollback in the handoff.

## Postconditions
- Each migration has a rollback or a documented reason, and a verification query or test.
- Risky operations are named with their expected impact.

## Forbidden actions
- Running a migration or writing to any database.
- Putting data, credentials or connection strings in files.
- Editing an already-applied migration.

## Needed from the user
- Approval to run migrations; a user-approved read when data inspection is needed.
