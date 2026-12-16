---json
{
  "schema": 1,
  "skill": "stack-python",
  "reference": "flask",
  "written_for": "Flask 3.1 with Werkzeug 3.1+; reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 against https://flask.palletsprojects.com/en/stable/changes/ (3.1.0 requires Werkzeug >= 3.1, drops Python 3.8; FLASK_ENV and before_first_request removed in 2.3); latest release seen: 3.1.3 (2026-02-18)"
}
---
# Flask

- Use an application factory (`create_app`) and blueprints; no work at import time that needs configuration.
- Configuration comes from a config object and the environment; `SECRET_KEY` and other secrets are never in code.
- Keep views thin; move logic to plain functions or services. Keep extension objects (database, login) in one module and bind them in the factory.
- Validate all input (request parsing library or schema validation); never trust `request.args`, `request.form` or JSON.
- Use `current_app` and `g` only inside request or app context; do not store per-request state in globals.
- Return consistent JSON errors with `errorhandler`; set correct status codes.
- Sessions and cookies: set `Secure`, `HttpOnly` and `SameSite`; enable CSRF protection for form posts.
- Templates autoescape; do not mark user content `|safe`.
- `FLASK_ENV`, `app.env` and `before_first_request` are removed; run setup in the factory and enable debug with `--debug`.
- Run behind a production server (Gunicorn or similar), never the development server.
- Tests: use the test client and an app created by the factory with test config; isolate the database per test.

Common mistakes: circular imports from blueprints; global app object; debug mode enabled outside development; heavy work inside request handlers instead of a worker.
