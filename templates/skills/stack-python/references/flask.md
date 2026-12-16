---json
{
  "schema": 1,
  "skill": "stack-python",
  "reference": "flask",
  "written_for": "Flask 3.x with Werkzeug 3; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "not checked: Flask 3.x is current (latest 3.1.3, https://flask.palletsprojects.com/en/stable/changes/) but the Werkzeug 3 requirement was not confirmed from source"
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
- Run behind a production server (Gunicorn or similar), never the development server.
- Tests: use the test client and an app created by the factory with test config; isolate the database per test.

Common mistakes: circular imports from blueprints; global app object; debug mode enabled outside development; heavy work inside request handlers instead of a worker.
