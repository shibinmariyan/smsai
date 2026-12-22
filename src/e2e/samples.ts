// Sample projects for the end-to-end tests: small, generic, and created as fixture data (no real project names).

/** A JS project whose scripts run the node:test runner. */
export const JS_SAMPLE: Record<string, string> = {
  "package.json": JSON.stringify({
    name: "sample-js-app",
    version: "1.0.0",
    type: "module",
    scripts: {
      test: "node --test test/*.test.js",
      lint: "node --check src/index.js",
    },
  }, null, 2) + "\n",
  ".gitignore": "node_modules/\n",
  "src/index.js": "export const hello = () => 'hello';\n",
  "test/index.test.js": [
    "import { test } from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { hello } from '../src/index.js';",
    "",
    "test('hello', () => {",
    "  assert.equal(hello(), 'hello');",
    "});",
    "",
  ].join("\n"),
};

export const JS_CHANGE = {
  path: "src/index.js",
  after: "export const hello = () => 'hello';\nexport const greet = (name) => `hello ${name}`;\n",
  testPath: "test/greet.test.js",
  test: [
    "import { test } from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { greet } from '../src/index.js';",
    "",
    "test('greet names the person', () => {",
    "  assert.equal(greet('Ada'), 'hello Ada');",
    "});",
    "",
  ].join("\n"),
};

/** A Python project with a pytest-style test; `pytest` is the command `init --scan` detects from `[tool.pytest.ini_options]`. */
export const PY_SAMPLE: Record<string, string> = {
  "pyproject.toml": [
    "[project]",
    'name = "sample-app"',
    'version = "1.0.0"',
    'requires-python = ">=3.9"',
    "",
    "[tool.pytest.ini_options]",
    'testpaths = ["tests"]',
    'pythonpath = ["src"]',
    "",
  ].join("\n"),
  ".gitignore": "__pycache__/\n.pytest_cache/\n*.pyc\n",
  "src/sample_app/__init__.py": "def hello():\n    return 'hello'\n",
  "tests/test_hello.py": "from sample_app import hello\n\n\ndef test_hello():\n    assert hello() == 'hello'\n",
};

export const PY_CHANGE = {
  path: "src/sample_app/__init__.py",
  after: "def hello():\n    return 'hello'\n\n\ndef greet(name):\n    return f'hello {name}'\n",
  testPath: "tests/test_greet.py",
  test: "from sample_app import greet\n\n\ndef test_greet_names_the_person():\n    assert greet('Ada') == 'hello Ada'\n",
};

/** The same change with its test citing the criterion it covers (`covers:` comment, plan section 3), for the standard tier. */
export const JS_COVERED_CHANGE = {
  ...JS_CHANGE,
  test: JS_CHANGE.test.replace("test('greet names the person'", "// covers: BR-GREET-001.AC1\ntest('greet names the person'"),
};
