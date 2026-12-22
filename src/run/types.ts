// Shared result shapes. Every operation returns data plus ONE catalog message, so nothing the runner
// prints is left for the model to interpret (plan section 2, message catalog; R2).
import type { RunnerMessage } from "./messages.ts";

export interface Problem {
  code: string;
  message: string;
  /** Field path, file or id the problem is about. */
  at?: string;
}

export type Refusal = { ok: false; message: RunnerMessage; problems: Problem[] };
export type Ok<T extends object = object> = { ok: true; message: RunnerMessage } & T;
export type Result<T extends object = object> = Ok<T> | Refusal;

export function refuse(message: RunnerMessage, problems: Problem[] = []): Refusal {
  return { ok: false, message, problems };
}
