// Reads which criteria each test cites, without a model (plan section 3 "How tests cite criteria"): `covers: BR-PAY-001.AC2`
// in a comment directly above the test, or the id in the test name. Recognises JS/TS (`test(`, `it(`), Python
// (`def test_`), Go (`func Test`) and Java/Kotlin (`@Test` then the method). Other frameworks: pass their own TestInfo.

export interface TestInfo {
  file: string;
  name: string;
  /** 1-based line of the declaration. */
  line: number;
  /** Ids the test cites, normalised to `BR-AREA-nnn` or `BR-AREA-nnn.ACn`. */
  covers: string[];
}

export const REQ_ID_SOURCE = "BR-[A-Z][A-Z0-9]*-\\d{3,}(?:\\.AC\\d+)?";
const COMMENT = /^\s*(?:\/\/|#|\/\*|\*)/;
const ANNOTATION = /^\s*(?:@\w|\[\w+(?:\(.*\))?\]\s*$)/;
const NAME_ID = /(?<![A-Z0-9])BR[-_]([A-Z][A-Z0-9]*)[-_](\d{3,})(?:[-_.]?AC(\d+))?/g;

function idsInText(text: string): string[] {
  return [...text.matchAll(new RegExp(REQ_ID_SOURCE, "g"))].map((m) => m[0]);
}

function idsInName(name: string): string[] {
  return [...name.matchAll(NAME_ID)].map((m) => `BR-${m[1]}-${m[2]}${m[3] ? `.AC${m[3]}` : ""}`);
}

function declaredName(lines: string[], i: number): string | null {
  const line = lines[i]!;
  let m = /^\s*(?:test|it)(?:\.(?:skip|only|todo|concurrent|each))*\s*\(\s*(['"`])(.*?)\1/.exec(line);
  if (m) return m[2]!;
  m = /^\s*(?:async\s+)?def\s+(test\w*)\s*\(/.exec(line);
  if (m) return m[1]!;
  m = /^func\s+(Test\w*)\s*\(/.exec(line);
  if (m) return m[1]!;
  m = /^\s*(?:(?:public|private|protected|internal|static|override|open|suspend)\s+)*(?:void|fun)\s+(\w+)\s*\(/.exec(line);
  if (m && [1, 2, 3].some((k) => i - k >= 0 && /^\s*@Test\b/.test(lines[i - k]!))) return m[1]!;
  return null;
}

export function scanTestSource(file: string, text: string): TestInfo[] {
  const lines = text.split(/\r?\n/);
  const out: TestInfo[] = [];
  lines.forEach((_, i) => {
    const name = declaredName(lines, i);
    if (name === null) return;
    // Walk up over annotations, then take the contiguous comment block directly above.
    let k = i - 1;
    while (k >= 0 && ANNOTATION.test(lines[k]!)) k--;
    const covers = new Set<string>(idsInName(name));
    while (k >= 0 && COMMENT.test(lines[k]!)) {
      const m = /covers:\s*(.*)$/.exec(lines[k]!);
      if (m) idsInText(m[1]!).forEach((id) => covers.add(id));
      k--;
    }
    out.push({ file, name, line: i + 1, covers: [...covers].sort() });
  });
  return out;
}

export function scanTestFiles(files: { path: string; text: string }[]): TestInfo[] {
  return files.flatMap((f) => scanTestSource(f.path, f.text));
}
