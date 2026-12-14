// Load a whole team definition (stages, tiers, agents) and prove it consistent (R4, R49).
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkAllTierGraphs, checkTeamConsistency } from "./graph.ts";
import { ConfigError } from "./schema.ts";
import { loadAgents, loadStages, loadTiers, type AgentsFile, type StagesFile, type TiersFile } from "./team.ts";

/** Project-relative locations of SMSAI's config files. */
export const CONFIG_PATHS = {
  smsai: ".smsai/smsai.json",
  stages: ".smsai/stages.json",
  tiers: ".smsai/tiers.json",
  agents: ".smsai/agents.json",
} as const;

/** The default definitions shipped in `templates/config/` (same file names, no `.smsai/` prefix). */
export const DEFAULT_CONFIG_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "templates", "config");

export interface TeamConfig { stages: StagesFile; tiers: TiersFile; agents: AgentsFile }

/** Load the three files from `dir` (files named stages.json, tiers.json, agents.json); throws one ConfigError, naming the file. */
export function loadTeamConfig(dir: string = DEFAULT_CONFIG_DIR): TeamConfig {
  const stagesFile = join(dir, "stages.json");
  const tiersFile = join(dir, "tiers.json");
  const agentsFile = join(dir, "agents.json");
  const stages = loadStages(stagesFile);
  const tiers = loadTiers(tiersFile);
  const agents = loadAgents(agentsFile);
  const team = checkTeamConsistency(stages, agents);
  if (team.stages.length > 0) throw new ConfigError(stagesFile, team.stages);
  if (team.agents.length > 0) throw new ConfigError(agentsFile, team.agents);
  const graph = checkAllTierGraphs(tiers, stages);
  if (graph.length > 0) throw new ConfigError(tiersFile, graph);
  return { stages, tiers, agents };
}
