// A small read-only TOML 1.0 reader (plan section 6). No dependency, never writes TOML.
// Returns plain JS values: tables are objects, arrays are arrays, integers are numbers
// (bigint when beyond 2^53), and date-times are returned as their source text.
// Errors carry the file, line and column.
import { lineColumnAt } from "../core/json-file.ts";

export type TomlValue = string | number | bigint | boolean | TomlValue[] | TomlTable;
export interface TomlTable {
  [key: string]: TomlValue;
}

export class TomlError extends Error {
  readonly path: string;
  readonly line: number;
  readonly column: number;
  constructor(path: string, line: number, column: number, detail: string) {
    super(`${path}:${line}:${column}: ${detail}`);
    this.name = "TomlError";
    this.path = path;
    this.line = line;
    this.column = column;
  }
}

const BARE_KEY = /[A-Za-z0-9_-]/;
const DATETIME = /(\d{4})-(\d\d)-(\d\d)(?:[Tt ](\d\d):(\d\d):(\d\d)(?:\.\d+)?(?:[Zz]|[+-](\d\d):(\d\d))?)?/y;
const LOCAL_TIME = /(\d\d):(\d\d):(\d\d)(?:\.\d+)?/y;
const DEC_INT = /^[+-]?(?:0|[1-9](?:_?\d)*)$/;
const FLOAT = /^[+-]?(?:0|[1-9](?:_?\d)*)(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?$/;
const ESCAPES: Record<string, string> = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\" };

class Parser {
  private i = 0;
  private readonly explicit = new WeakSet<object>(); // defined by a [header]
  private readonly implicit = new WeakSet<object>(); // created on the way to a header
  private readonly dotted = new WeakSet<object>(); // created by a dotted key
  private readonly sealed = new WeakSet<object>(); // inline tables
  private readonly aots = new WeakSet<object>(); // arrays made by [[headers]]

  private readonly src: string;
  private readonly file: string;

  constructor(src: string, file: string) {
    this.src = src;
    this.file = file;
  }

  private fail(detail: string, at = this.i): never {
    const { line, column } = lineColumnAt(this.src, at);
    throw new TomlError(this.file, line, column, detail);
  }

  private peek(n = 0): string {
    return this.src[this.i + n] ?? "";
  }

  private skipWs(): void {
    while (this.peek() === " " || this.peek() === "\t") this.i++;
  }

  private atNewline(): boolean {
    return this.peek() === "\n" || (this.peek() === "\r" && this.peek(1) === "\n");
  }

  private skipComment(): void {
    if (this.peek() !== "#") return;
    while (this.i < this.src.length && !this.atNewline()) {
      const c = this.src.charCodeAt(this.i);
      if (c === 0x7f || (c < 0x20 && c !== 0x09)) this.fail("control character in comment");
      this.i++;
    }
  }

  /** Whitespace, comments and newlines (between values in arrays, and between lines). */
  private skipBlank(): void {
    for (;;) {
      this.skipWs();
      this.skipComment();
      if (this.atNewline()) this.i += this.peek() === "\r" ? 2 : 1;
      else return;
    }
  }

  private endOfLine(): void {
    this.skipWs();
    this.skipComment();
    if (this.i >= this.src.length) return;
    if (!this.atNewline()) this.fail(`unexpected ${JSON.stringify(this.peek())}, expected end of line`);
    this.i += this.peek() === "\r" ? 2 : 1;
  }

  parse(): TomlTable {
    if (this.src.charCodeAt(0) === 0xfeff) this.i = 1;
    const root: TomlTable = Object.create(null);
    let current = root;
    for (;;) {
      this.skipBlank();
      if (this.i >= this.src.length) return root;
      if (this.peek() === "[") current = this.header(root);
      else {
        this.keyValue(current);
        this.endOfLine();
      }
    }
  }

  private header(root: TomlTable): TomlTable {
    const start = this.i;
    const array = this.peek(1) === "[";
    this.i += array ? 2 : 1;
    this.skipWs();
    const parts = this.key();
    this.skipWs();
    if (!this.src.startsWith(array ? "]]" : "]", this.i)) this.fail("expected closing bracket of table header");
    this.i += array ? 2 : 1;
    this.endOfLine();
    let cur: TomlTable = root;
    for (const part of parts.slice(0, -1)) {
      const next = Object.hasOwn(cur, part) ? cur[part] : undefined;
      if (next === undefined) {
        const t: TomlTable = Object.create(null);
        this.implicit.add(t);
        cur[part] = t;
        cur = t;
      } else if (Array.isArray(next) && this.aots.has(next)) {
        cur = next.at(-1) as TomlTable;
      } else if (isTable(next) && !this.sealed.has(next)) {
        cur = next;
      } else this.fail(`key "${part}" is not a table`, start);
    }
    const last = parts.at(-1)!;
    const existing = Object.hasOwn(cur, last) ? cur[last] : undefined;
    if (array) {
      if (existing === undefined) {
        const a: TomlValue[] = [];
        this.aots.add(a);
        cur[last] = a;
        return this.pushTable(a);
      }
      if (Array.isArray(existing) && this.aots.has(existing)) return this.pushTable(existing);
      this.fail(`"${last}" is already defined and is not an array of tables`, start);
    }
    if (existing === undefined) {
      const t: TomlTable = Object.create(null);
      this.explicit.add(t);
      cur[last] = t;
      return t;
    }
    if (isTable(existing) && this.implicit.has(existing) && !this.explicit.has(existing)) {
      this.explicit.add(existing);
      return existing;
    }
    return this.fail(`table "${parts.join(".")}" is already defined`, start);
  }

  private pushTable(a: TomlValue[]): TomlTable {
    const t: TomlTable = Object.create(null);
    this.explicit.add(t);
    a.push(t);
    return t;
  }

  private keyValue(table: TomlTable): void {
    const start = this.i;
    const parts = this.key();
    this.skipWs();
    if (this.peek() !== "=") this.fail("expected '=' after key");
    this.i++;
    this.skipWs();
    const value = this.value();
    this.assign(table, parts, value, start);
  }

  private assign(table: TomlTable, parts: string[], value: TomlValue, at: number): void {
    let cur = table;
    for (const part of parts.slice(0, -1)) {
      const next = Object.hasOwn(cur, part) ? cur[part] : undefined;
      if (next === undefined) {
        const t: TomlTable = Object.create(null);
        this.dotted.add(t);
        cur[part] = t;
        cur = t;
      } else if (isTable(next) && this.dotted.has(next) && !this.sealed.has(next)) {
        cur = next;
      } else this.fail(`key "${part}" is already defined`, at);
    }
    const last = parts.at(-1)!;
    if (Object.hasOwn(cur, last)) this.fail(`duplicate key "${parts.join(".")}"`, at);
    cur[last] = value;
  }

  private key(): string[] {
    const parts: string[] = [];
    for (;;) {
      this.skipWs();
      const c = this.peek();
      if (c === '"') parts.push(this.basicString());
      else if (c === "'") parts.push(this.literalString());
      else {
        const s = this.i;
        while (BARE_KEY.test(this.peek())) this.i++;
        if (this.i === s) this.fail(c === "" ? "expected a key, found end of file" : `expected a key, found ${JSON.stringify(c)}`);
        parts.push(this.src.slice(s, this.i));
      }
      this.skipWs();
      if (this.peek() === ".") this.i++;
      else return parts;
    }
  }

  private value(): TomlValue {
    const c = this.peek();
    if (c === '"') return this.src.startsWith('"""', this.i) ? this.multiBasic() : this.basicString();
    if (c === "'") return this.src.startsWith("'''", this.i) ? this.multiLiteral() : this.literalString();
    if (c === "[") return this.array();
    if (c === "{") return this.inlineTable();
    if (c === "") this.fail("expected a value, found end of file");
    if (this.src.startsWith("true", this.i) && !BARE_KEY.test(this.peek(4))) return (this.i += 4), true;
    if (this.src.startsWith("false", this.i) && !BARE_KEY.test(this.peek(5))) return (this.i += 5), false;
    return this.scalar();
  }

  private array(): TomlValue[] {
    this.i++;
    const out: TomlValue[] = [];
    for (;;) {
      this.skipBlank();
      if (this.peek() === "]") return this.i++, out;
      out.push(this.value());
      this.skipBlank();
      if (this.peek() === ",") this.i++;
      else if (this.peek() !== "]") this.fail("expected ',' or ']' in array");
    }
  }

  private inlineTable(): TomlTable {
    this.i++;
    const t: TomlTable = Object.create(null);
    this.skipWs();
    if (this.peek() === "}") return this.i++, this.sealed.add(t), t;
    for (;;) {
      this.keyValue(t);
      this.skipWs();
      if (this.peek() === ",") {
        this.i++;
        this.skipWs();
        if (this.peek() === "}") this.fail("trailing comma in inline table");
      } else if (this.peek() === "}") {
        this.i++;
        this.sealed.add(t);
        return t;
      } else this.fail("expected ',' or '}' in inline table");
    }
  }

  private checkChar(c: number, allowNewline: boolean): void {
    if (c === 0x7f || (c < 0x20 && c !== 0x09 && !(allowNewline && (c === 0x0a || c === 0x0d)))) {
      this.fail("control character in string");
    }
  }

  private escape(multiline: boolean): string {
    const at = this.i;
    this.i++; // backslash
    const c = this.peek();
    if (c in ESCAPES) return this.i++, ESCAPES[c]!;
    if (c === "u" || c === "U") {
      const n = c === "u" ? 4 : 8;
      const hex = this.src.slice(this.i + 1, this.i + 1 + n);
      if (hex.length !== n || !/^[0-9a-fA-F]+$/.test(hex)) this.fail(`invalid \\${c} escape`, at);
      const cp = parseInt(hex, 16);
      if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) this.fail("escape is not a Unicode scalar value", at);
      this.i += 1 + n;
      return String.fromCodePoint(cp);
    }
    if (multiline && (c === " " || c === "\t" || c === "\n" || c === "\r")) {
      // line-ending backslash: drop whitespace and newlines up to the next token
      let j = this.i;
      while (this.src[j] === " " || this.src[j] === "\t") j++;
      if (this.src[j] === "\r" && this.src[j + 1] === "\n") j++;
      if (this.src[j] !== "\n") this.fail("invalid escape sequence", at);
      while (/[ \t\r\n]/.test(this.src[j] ?? "")) j++;
      this.i = j;
      return "";
    }
    return this.fail(`invalid escape sequence \\${c}`, at);
  }

  private basicString(): string {
    this.i++;
    let out = "";
    for (;;) {
      const c = this.peek();
      if (c === "") this.fail("unterminated string");
      if (c === '"') return this.i++, out;
      if (c === "\n" || c === "\r") this.fail("newline in single-line string");
      if (c === "\\") out += this.escape(false);
      else {
        this.checkChar(c.charCodeAt(0), false);
        out += c;
        this.i++;
      }
    }
  }

  private literalString(): string {
    this.i++;
    const s = this.i;
    for (;;) {
      const c = this.peek();
      if (c === "") this.fail("unterminated string");
      if (c === "'") break;
      if (c === "\n" || c === "\r") this.fail("newline in single-line string");
      this.checkChar(c.charCodeAt(0), false);
      this.i++;
    }
    return this.src.slice(s, this.i++);
  }

  private multiStart(): void {
    this.i += 3;
    if (this.peek() === "\n") this.i++;
    else if (this.peek() === "\r" && this.peek(1) === "\n") this.i += 2;
  }

  private multiBasic(): string {
    this.multiStart();
    let out = "";
    for (;;) {
      const c = this.peek();
      if (c === "") this.fail("unterminated multi-line string");
      if (c === '"') {
        let n = 0;
        while (this.peek(n) === '"') n++;
        if (n >= 3) {
          if (n > 5) this.fail("too many quotes at end of multi-line string", this.i + 5);
          this.i += n;
          return out + '"'.repeat(n - 3);
        }
        out += '"'.repeat(n);
        this.i += n;
      } else if (c === "\\") out += this.escape(true);
      else if (c === "\r") {
        if (this.peek(1) !== "\n") this.fail("bare carriage return in string");
        out += "\n";
        this.i += 2;
      } else {
        this.checkChar(c.charCodeAt(0), true);
        out += c;
        this.i++;
      }
    }
  }

  private multiLiteral(): string {
    this.multiStart();
    let out = "";
    for (;;) {
      const c = this.peek();
      if (c === "") this.fail("unterminated multi-line string");
      if (c === "'") {
        let n = 0;
        while (this.peek(n) === "'") n++;
        if (n >= 3) {
          if (n > 5) this.fail("too many quotes at end of multi-line string", this.i + 5);
          this.i += n;
          return out + "'".repeat(n - 3);
        }
        out += "'".repeat(n);
        this.i += n;
      } else if (c === "\r") {
        if (this.peek(1) !== "\n") this.fail("bare carriage return in string");
        out += "\n";
        this.i += 2;
      } else {
        this.checkChar(c.charCodeAt(0), true);
        out += c;
        this.i++;
      }
    }
  }

  private scalar(): TomlValue {
    const start = this.i;
    // Dates and times first: a space may separate date and time.
    if (/\d/.test(this.peek())) {
      DATETIME.lastIndex = start;
      const dt = DATETIME.exec(this.src);
      if (dt && this.src[start + 4] === "-") {
        this.checkDate(dt, start);
        this.i = start + dt[0].length;
        return dt[0];
      }
      LOCAL_TIME.lastIndex = start;
      const tm = LOCAL_TIME.exec(this.src);
      if (tm && this.src[start + 2] === ":") {
        if (+tm[1]! > 23 || +tm[2]! > 59 || +tm[3]! > 60) this.fail("invalid time", start);
        this.i = start + tm[0].length;
        return tm[0];
      }
    }
    while (this.i < this.src.length && !/[\s,\]}#]/.test(this.peek())) this.i++;
    const tok = this.src.slice(start, this.i);
    if (tok === "") this.fail(`unexpected ${JSON.stringify(this.peek())}, expected a value`);
    if (/^[+-]?inf$/.test(tok)) return tok.startsWith("-") ? -Infinity : Infinity;
    if (/^[+-]?nan$/.test(tok)) return NaN;
    if (DEC_INT.test(tok)) return this.int(tok.replaceAll("_", ""), start);
    const radix = /^0([xob])([0-9a-fA-F](?:_?[0-9a-fA-F])*)$/.exec(tok);
    if (radix) {
      const digits = radix[2]!.replaceAll("_", "");
      const ok = { x: /^[0-9a-fA-F]+$/, o: /^[0-7]+$/, b: /^[01]+$/ }[radix[1] as "x" | "o" | "b"];
      if (!ok.test(digits)) this.fail(`invalid digits in number ${tok}`, start);
      return this.int(`0${radix[1]}${digits}`, start);
    }
    if (FLOAT.test(tok) && /[.eE]/.test(tok)) return Number(tok.replaceAll("_", ""));
    return this.fail(`invalid value ${JSON.stringify(tok)}`, start);
  }

  private int(text: string, at: number): number | bigint {
    const big = BigInt(text);
    if (big > 9223372036854775807n || big < -9223372036854775808n) this.fail("integer out of 64-bit range", at);
    return big >= BigInt(Number.MIN_SAFE_INTEGER) && big <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(big) : big;
  }

  private checkDate(m: RegExpExecArray, at: number): void {
    const [y, mo, d] = [+m[1]!, +m[2]!, +m[3]!];
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
    if (mo < 1 || mo > 12 || d < 1 || d > days!) this.fail("invalid date", at);
    if (m[4] !== undefined && (+m[4] > 23 || +m[5]! > 59 || +m[6]! > 60)) this.fail("invalid time", at);
    if (m[7] !== undefined && (+m[7] > 23 || +m[8]! > 59)) this.fail("invalid time offset", at);
  }
}

function isTable(v: unknown): v is TomlTable {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** Decode bytes as UTF-8, refusing invalid sequences (TOML files must be valid UTF-8; a lenient decode would hide them). */
export function decodeUtf8Strict(bytes: Uint8Array, file = "<toml>"): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new TomlError(file, 1, 1, "not valid UTF-8");
  }
}

/** Parse a TOML file's raw bytes: strict UTF-8, then parseToml. */
export function parseTomlBytes(bytes: Uint8Array, file = "<toml>"): TomlTable {
  return parseToml(decodeUtf8Strict(bytes, file), file);
}

/** Parse TOML text. `file` is only used in error messages. Throws TomlError with line and column. */
export function parseToml(text: string, file = "<toml>"): TomlTable {
  // The parser skips one byte-order mark at the very start; any other is an error it reports.
  return plain(new Parser(text, file).parse()) as TomlTable;
}

/** Internal tables have no prototype (so a key named __proto__ is safe); hand back plain objects. */
function plain(v: TomlValue): TomlValue {
  if (Array.isArray(v)) return v.map(plain);
  if (isTable(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}
