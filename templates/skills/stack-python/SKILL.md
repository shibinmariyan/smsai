---json
{
  "schema": 1,
  "name": "stack-python",
  "description": "Use when working in a Python project (pyproject.toml, requirements*.txt, *.py): conventions, common mistakes and references for FastAPI, Django, Flask, SQLAlchemy and testing.",
  "version": "0.1.0",
  "owner": "smsai",
  "detected_by": [
    "pyproject.toml",
    "requirements*.txt"
  ],
  "references": [
    "fastapi",
    "django",
    "flask",
    "sqlalchemy",
    "testing"
  ],
  "triggers": {
    "keywords": [
      "python",
      "pytest",
      "pip",
      "pyproject"
    ],
    "paths": [
      "**/pyproject.toml",
      "**/requirements*.txt",
      "**/*.py"
    ]
  }
}
---
# stack-python

## Overview
Conventions for Python projects. The project's own config and existing code override anything here; read them first.

## Inputs
- Facts: Python version, package manager, framework, test and lint commands.
- Target: server, CLI, library or worker.

## Procedure
1. Use the Python version and package manager in the facts (pip, uv, Poetry, PDM). Do not change them. Add dependencies only if the approved design names them.
2. Follow the project's formatter and linter configuration (for example Ruff, Black, flake8, mypy or pyright if configured). Run them through the confirmed check commands.
3. Type-annotate public functions and data shapes if the project already uses annotations; match its style.
4. Keep I/O at the edges; keep business logic in plain functions that tests can call without a framework.
5. Use `pathlib`, context managers and `logging` (not `print`). Raise specific exceptions; never use a bare `except` or silently pass.
6. Read configuration from environment or the project's settings module; never hard-code secrets.
7. Open the framework reference for the code you are touching, and `testing.md` for any test work.

## Common mistakes
- Mutable default arguments; shared mutable module state.
- Blocking calls inside `async` code; forgetting `await`.
- Catching `Exception` and continuing; losing the original cause (use `raise ... from`).
- Building SQL or shell commands from strings; unsafe `pickle`, `yaml.load`, `eval`.
- Importing at module level in ways that create cycles or side effects.
- Adding a dependency without a lock file update or version bound.
- Naive datetimes; compare and store timezone-aware values.

## Postconditions
- Lint, type check and tests pass through confirmed check commands.
- No new dependency outside the approved design.

## Forbidden actions
- Changing the Python version, package manager or lint rules without approval.
- Disabling a lint or type rule or a test to pass.

## Needed from the user
- Approval for a new dependency or a version change.

## References

| File | Open when |
|---|---|
| `references/fastapi.md` | Building or changing FastAPI routes, dependencies, schemas or middleware |
| `references/django.md` | Building or changing Django models, views, forms, admin, settings or migrations |
| `references/flask.md` | Building or changing Flask apps, blueprints, extensions or configuration |
| `references/sqlalchemy.md` | Writing or changing SQLAlchemy models, sessions, queries or Alembic migrations |
| `references/testing.md` | Writing or running Python tests with pytest or unittest |
