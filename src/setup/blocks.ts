// Marked blocks: `<!-- smsai:begin ID -->` ... `<!-- smsai:end ID -->` (or `# ...` in files that take hash comments).
import type { BlockStyle } from "./types.ts";

const open = (id: string, s: BlockStyle): string => (s === "html" ? `<!-- smsai:begin ${id} -->` : `# smsai:begin ${id}`);
const close = (id: string, s: BlockStyle): string => (s === "html" ? `<!-- smsai:end ${id} -->` : `# smsai:end ${id}`);

/** The exact text inserted, ending with a newline. */
export function blockText(id: string, style: BlockStyle, content: string): string {
  return `${open(id, style)}\n${content.replace(/\n+$/, "")}\n${close(id, style)}\n`;
}

export function findBlock(text: string, id: string, style: BlockStyle): { start: number; end: number; text: string } | null {
  const o = open(id, style);
  const start = text.indexOf(o);
  if (start < 0) return null;
  const c = close(id, style);
  const ci = text.indexOf(c, start);
  if (ci < 0) return null;
  let end = ci + c.length;
  if (text[end] === "\n") end++;
  return { start, end, text: text.slice(start, end) };
}

export function insertBlock(text: string, block: string): { text: string; leadingNewline: boolean } {
  const lead = text.length > 0 && !text.endsWith("\n");
  return { text: text + (lead ? "\n" : "") + block, leadingNewline: lead };
}

export function removeBlock(text: string, id: string, style: BlockStyle, leadingNewline: boolean): string {
  const b = findBlock(text, id, style);
  if (!b) return text;
  let start = b.start;
  if (leadingNewline && start > 0 && text[start - 1] === "\n") start--;
  return text.slice(0, start) + text.slice(b.end);
}
