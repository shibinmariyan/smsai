// Refusals of run start that depend on the user's side of the setup (R24, R17). The checks read files in the command layer
// (`src/commands/prerun.ts`); the catalog messages live here so the catalog test sees them.
import { msg } from "./messages.ts";
import { refuse, type Problem, type Refusal } from "./types.ts";

export const hostNotEnforced = (problems: Problem[]): Refusal =>
  refuse(msg("run.refused.host-not-enforced", { count: problems.length, first: (problems[0]?.message ?? "").slice(0, 200) }), problems);

export const orgPolicyLowers = (layer: string, problems: Problem[]): Refusal =>
  refuse(msg("run.refused.org-policy", { layer, count: problems.length, first: (problems[0]?.message ?? "").slice(0, 200) }), problems);

export const productionEnv = (problems: Problem[]): Refusal =>
  refuse(msg("run.refused.production-env", { count: problems.length, first: problems.map((p) => p.message).join(", ").slice(0, 200) }), problems);

export const templateSecret = (problems: Problem[]): Refusal =>
  refuse(msg("run.refused.template-secret", { count: problems.length, first: (problems[0]?.message ?? "").slice(0, 200) }), problems);
