// Open questions register `docs/open-questions.md` (plan section 3). Written only by the runner: the questions are the
// JSON front matter, the body is a table generated from them. Callers hold the runner's lock (read-modify-write).
import { existsSync, readFileSync } from "node:fs";
import { serializeDocument, parseDocument } from "../docs/frontmatter.ts";
import { writeFileAtomic } from "../core/json-file.ts";

export const QUESTION_PRIORITIES = ["blocker", "high", "normal"] as const;
export const QUESTION_STATUSES = ["open", "answered", "waived", "closed"] as const;
export type QuestionPriority = (typeof QUESTION_PRIORITIES)[number];
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

export interface Question {
  id: string;
  text: string;
  priority: QuestionPriority;
  /** Stage names or document ids that wait for the answer. */
  blocks: string[];
  status: QuestionStatus;
  raisedBy?: string;
  answer?: string;
  /** Set when waived: the stated assumption that replaces the answer. */
  assumption?: string;
}

export const QUESTIONS_FILE = "open-questions.md";

export function readQuestions(file: string): Question[] {
  if (!existsSync(file)) return [];
  const qs = parseDocument(readFileSync(file, "utf8"), file).meta.questions;
  return Array.isArray(qs) ? (qs as Question[]) : [];
}

const cell = (s: string): string => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

function write(file: string, qs: Question[]): void {
  const rows = qs.map(
    (q) => `| ${q.id} | ${q.priority} | ${q.status} | ${cell(q.blocks.join(", "))} | ${cell(q.text)} | ${cell(q.answer ?? (q.assumption ? `[Assumption] ${q.assumption}` : ""))} |`,
  );
  const body = [
    "<!-- Written by the runner (`smsai question`). Do not edit by hand. -->",
    "",
    "# Open questions",
    "",
    "| Id | Priority | Status | Blocks | Question | Answer or assumption |",
    "|---|---|---|---|---|---|",
    ...rows,
    "",
  ].join("\n");
  writeFileAtomic(file, serializeDocument({ questions: qs, schema: 1 }, body));
}

export interface NewQuestion {
  text: string;
  priority: QuestionPriority;
  blocks?: string[];
  raisedBy?: string;
}

export function addQuestion(file: string, q: NewQuestion): Question {
  if (!QUESTION_PRIORITIES.includes(q.priority)) throw new Error(`priority must be one of ${QUESTION_PRIORITIES.join(", ")}`);
  if (!q.text.trim()) throw new Error("a question needs text");
  const qs = readQuestions(file);
  const max = qs.reduce((m, x) => Math.max(m, Number(/^Q-(\d+)$/.exec(x.id)?.[1] ?? 0)), 0);
  const item: Question = { id: `Q-${String(max + 1).padStart(3, "0")}`, text: q.text, priority: q.priority, blocks: q.blocks ?? [], status: "open" };
  if (q.raisedBy) item.raisedBy = q.raisedBy;
  write(file, [...qs, item]);
  return item;
}

function update(file: string, id: string, fn: (q: Question) => Question, from: QuestionStatus[] = ["open"]): Question {
  const qs = readQuestions(file);
  const i = qs.findIndex((q) => q.id === id);
  if (i < 0) throw new Error(`no question ${id} in ${file}`);
  const cur = qs[i]!;
  if (!from.includes(cur.status)) throw new Error(`${id} is ${cur.status}; expected ${from.join(" or ")}`);
  const next = fn(cur);
  qs[i] = next;
  write(file, qs);
  return next;
}

export function answerQuestion(file: string, id: string, answer: string): Question {
  if (!answer.trim()) throw new Error("an answer needs text");
  return update(file, id, (q) => ({ ...q, status: "answered", answer }));
}

/** Waive a question: it stops blocking and becomes the stated assumption. */
export function waiveQuestion(file: string, id: string, assumption: string): Question {
  if (!assumption.trim()) throw new Error("waiving a question needs the assumption that replaces the answer");
  return update(file, id, (q) => ({ ...q, status: "waived", assumption }));
}

/** Close a question that no longer applies (answered ones stay answered). */
export function closeQuestion(file: string, id: string): Question {
  return update(file, id, (q) => ({ ...q, status: "closed" }), ["open", "answered"]);
}

/** Open blocker questions that block this stage or document. Empty means not blocked. */
export function isBlocked(file: string, stageOrDoc: string): Question[] {
  return readQuestions(file).filter((q) => q.status === "open" && q.priority === "blocker" && q.blocks.includes(stageOrDoc));
}
