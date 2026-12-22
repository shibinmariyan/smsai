import { test } from "node:test";
import assert from "node:assert/strict";
import { TomlError, parseToml } from "./toml.ts";

// Cases modelled on the official toml-test suite's valid/ and invalid/ groups (written here, not downloaded).
const valid: Array<[string, string, unknown]> = [
  ["empty file", "", {}],
  ["comments and blank lines", "# c\n\n  # d\na = 1 # e\n", { a: 1 }],
  ["bare, quoted and dotted keys", `a-b_1 = 1\n"q k" = 2\n'l k' = 3\nx.y."z w" = 4\n3.14 = 5\n`,
    { "a-b_1": 1, "q k": 2, "l k": 3, x: { y: { "z w": 4 } }, 3: { 14: 5 } }],
  ["empty quoted key", `"" = 1`, { "": 1 }],
  ["booleans", "t = true\nf = false", { t: true, f: false }],
  ["integers", "a = 42\nb = +17\nc = -0\nd = 1_000\ne = 0", { a: 42, b: 17, c: 0, d: 1000, e: 0 }],
  ["hex, octal, binary", "h = 0xDEAD_beef\no = 0o755\nb = 0b1101_0110", { h: 0xdeadbeef, o: 0o755, b: 0b11010110 }],
  ["big integer keeps precision", "a = 9223372036854775807", { a: 9223372036854775807n }],
  ["floats", "a = 3.14\nb = -0.01\nc = 5e+22\nd = 6.626e-34\ne = 1_0.2_5\nf = 1E3", { a: 3.14, b: -0.01, c: 5e22, d: 6.626e-34, e: 10.25, f: 1000 }],
  ["inf and nan", "a = inf\nb = -inf\nc = +inf", { a: Infinity, b: -Infinity, c: Infinity }],
  ["basic string escapes", `a = "q\\"\\\\\\t\\n\\u00E9\\U0001F600"`, { a: 'q"\\\t\n\u00e9\u{1F600}' }],
  ["literal string", `a = 'C:\\x\\n "q"'`, { a: 'C:\\x\\n "q"' }],
  ["multi-line basic: first newline trimmed, line continuation", 'a = """\nRoses\n  are \\\n   red"""', { a: "Roses\n  are red" }],
  ["multi-line basic: quotes at end", 'a = """x"""""', { a: 'x""' }],
  ["multi-line literal", "a = '''\nx\\n\n  y'''", { a: "x\\n\n  y" }],
  ["multi-line with CRLF", 'a = """\r\nx\r\ny"""', { a: "x\ny" }],
  ["offset date-time", "a = 1979-05-27T07:32:00Z\nb = 1979-05-27 07:32:00.5-07:00", { a: "1979-05-27T07:32:00Z", b: "1979-05-27 07:32:00.5-07:00" }],
  ["local date-time, date, time", "a = 1979-05-27T07:32:00\nb = 1979-05-27\nc = 07:32:00.999", { a: "1979-05-27T07:32:00", b: "1979-05-27", c: "07:32:00.999" }],
  ["leap day", "a = 2024-02-29", { a: "2024-02-29" }],
  ["arrays: nested, mixed, trailing comma, comments, newlines", "a = [1, 'x', [true], {k = 1},\n  # c\n  2.5,\n]\nb = []", { a: [1, "x", [true], { k: 1 }, 2.5], b: [] }],
  ["inline tables", "a = {x = 1, y.z = 'q', e = {}}\nb = { }", { a: { x: 1, y: { z: "q" }, e: {} }, b: {} }],
  ["tables", "[a]\nx = 1\n[a.b]\ny = 2\n[ c . d ]\nz = 3", { a: { x: 1, b: { y: 2 } }, c: { d: { z: 3 } } }],
  ["super table defined after sub table", "[a.b]\nx = 1\n[a]\ny = 2", { a: { b: { x: 1 }, y: 2 } }],
  ["dotted key then sibling dotted key", "a.b = 1\na.c = 2", { a: { b: 1, c: 2 } }],
  ["array of tables", "[[p]]\nn = 'a'\n[[p]]\nn = 'b'\n[p.sub]\nk = 1\n[[p]]\nn = 'c'", { p: [{ n: "a", sub: undefined }, { n: "b", sub: { k: 1 } }, { n: "c" }].map((t) => JSON.parse(JSON.stringify(t))) }],
  ["array of tables with nested array of tables", "[[a]]\n[[a.b]]\nx = 1\n[[a.b]]\nx = 2", { a: [{ b: [{ x: 1 }, { x: 2 }] }] }],
  ["__proto__ is an ordinary key", '[__proto__]\nx = 1', JSON.parse('{"__proto__": {"x": 1}}')],
  ["a key may repeat in different tables", "[a]\nx = 1\n[b]\nx = 2", { a: { x: 1 }, b: { x: 2 } }],
  ["byte order mark", "\uFEFFa = 1", { a: 1 }],
  ["no trailing newline", "a = 1", { a: 1 }],
  ["unicode in strings and comments", 'a = "héllo ✓" # ✓', { a: "héllo ✓" }],
];

for (const [name, text, expected] of valid) {
  test(`toml valid: ${name}`, () => {
    const got = parseToml(text, "x.toml");
    // JSON round trip would lose bigint and NaN; compare structurally instead.
    assert.deepStrictEqual(got, expected);
  });
}

test("toml valid: nan", () => {
  assert.ok(Number.isNaN((parseToml("a = nan") as { a: number }).a));
});

test("toml valid: a pyproject-style file", () => {
  const t = parseToml(`[project]
name = "demo"
requires-python = ">=3.11"
dependencies = [
  "requests>=2",
  "pytest; extra == 'dev'",
]

[project.optional-dependencies]
dev = ["pytest"]

[tool.pytest.ini_options]
testpaths = ["tests"]
addopts = "-q"

[tool.ruff]
line-length = 100
`) as any;
  assert.equal(t.project.name, "demo");
  assert.deepEqual(t.tool.pytest.ini_options.testpaths, ["tests"]);
  assert.equal(t.tool.ruff["line-length"], 100);
});

const invalid: Array<[string, string, number, number | undefined]> = [
  ["key without value", "a =", 1, 4],
  ["missing equals", "a 1", 1, 3],
  ["value on the next line", "a =\n1", 1, 4],
  ["two pairs on one line", "a = 1 b = 2", 1, 7],
  ["duplicate key", "a = 1\na = 2", 2, 1],
  ["duplicate key, quoted and bare", 'a = 1\n"a" = 2', 2, 1],
  ["duplicate table", "[a]\n[a]", 2, undefined],
  ["table redefines a key", "a = 1\n[a]", 2, undefined],
  ["key redefines a table", "[a]\n[b]\n[a.b]\nx=1\n[a]", 5, undefined],
  ["dotted key extends a header-defined table", "[a.b]\n[a]\nb.c = 1", 3, undefined],
  ["inline table is closed", "a = {x = 1}\n[a.y]", 2, undefined],
  ["inline table cannot be extended by dotted key", "a = {x = 1}\na.y = 2", 2, 1],
  ["static array is not an array of tables", "a = [{x = 1}]\n[[a]]", 2, undefined],
  ["array of tables over a table", "[a]\n[[a]]", 2, undefined],
  ["table over an array of tables", "[[a]]\n[a]", 2, undefined],
  ["unterminated header", "[a", 1, undefined],
  ["empty header", "[]", 1, undefined],
  ["empty key part", "a..b = 1", 1, 3],
  ["unterminated string", 'a = "x', 1, undefined],
  ["newline in basic string", 'a = "x\ny"', 1, undefined],
  ["newline in literal string", "a = 'x\ny'", 1, undefined],
  ["bad escape", 'a = "\\q"', 1, 6],
  ["surrogate escape", 'a = "\\uD800"', 1, undefined],
  ["short unicode escape", 'a = "\\u12"', 1, undefined],
  ["control character in string", 'a = "x\u0001"', 1, undefined],
  ["unterminated multi-line string", 'a = """x', 1, undefined],
  ["six quotes closing a multi-line string", 'a = """x""""""', 1, undefined],
  ["bare carriage return", 'a = """x\ry"""', 1, undefined],
  ["unquoted string value", "a = hello", 1, 5],
  ["leading zero integer", "a = 01", 1, 5],
  ["underscore at the end", "a = 1_", 1, 5],
  ["double underscore", "a = 1__0", 1, 5],
  ["underscore after the point", "a = 1._5", 1, 5],
  ["float without leading digit", "a = .5", 1, 5],
  ["float without trailing digit", "a = 5.", 1, 5],
  ["plus on hex", "a = +0x1", 1, 5],
  ["bad octal digit", "a = 0o8", 1, 5],
  ["bad binary digit", "a = 0b2", 1, 5],
  ["integer too large", "a = 9223372036854775808", 1, 5],
  ["capital True", "a = True", 1, 5],
  ["invalid month", "a = 1979-13-01", 1, 5],
  ["february 30", "a = 1979-02-30", 1, 5],
  ["non-leap february 29", "a = 1900-02-29", 1, 5],
  ["hour 24", "a = 1979-05-27T24:00:00", 1, 5],
  ["trailing comma in inline table", "a = {x = 1,}", 1, undefined],
  ["newline in inline table", "a = {x = 1,\ny = 2}", 1, undefined],
  ["unclosed inline table", "a = {x = 1", 1, undefined],
  ["unclosed array", "a = [1, 2", 1, undefined],
  ["missing comma in array", "a = [1 2]", 1, 8],
  ["double comma in array", "a = [1,,2]", 1, undefined],
  ["text after a header", "[a] x", 1, 5],
  ["control character in a comment", "# a\u0001b", 1, undefined],
  ["bare carriage return as newline", "a = 1\rb = 2", 1, undefined],
];

for (const [name, text, line, column] of invalid) {
  test(`toml invalid: ${name}`, () => {
    assert.throws(() => parseToml(text, "bad.toml"), (e: unknown) => {
      assert.ok(e instanceof TomlError, `expected TomlError, got ${String(e)}`);
      assert.equal(e.path, "bad.toml");
      assert.equal(e.line, line);
      if (column !== undefined) assert.equal(e.column, column);
      assert.match(e.message, new RegExp(`^bad\\.toml:${line}:\\d+: `));
      return true;
    });
  });
}
