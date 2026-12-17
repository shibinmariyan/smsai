// `smsai upgrade` (plan section 7, "Versioning and upgrades"; R10; ask-list command, the user's decision).
// Without `--hash` it shows the view (version change, migrated files, host-file diff, pack policy changes marked tightening or
// loosening, items that stop loading, the run in progress) and writes nothing. With `--hash <view hash>` it applies that view.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { claudeCodeAdapter } from "../hosts/claude-code/adapter.ts";
import { applyUpgrade, planUpgrade, renderView } from "../upgrade/plan.ts";
import type { Registry } from "../upgrade/schemas.ts";
import { FULL_HASH, packageVersion, parse, projectDirOf, UsageError, type Handler, type Io } from "./common.ts";

export function runUpgrade(args: string[], io: Io, installed: string, registry?: Registry): number {
  const { values } = parse(args, { hash: { type: "string" } });
  const project = projectDirOf(values);
  if (!existsSync(join(project, ".smsai", "smsai.json"))) {
    io.err("error: this project is not set up (no .smsai/smsai.json); run smsai setup first");
    return 1;
  }
  const base = { projectDir: project, installed, adapters: [claudeCodeAdapter], ...(registry ? { registry } : {}) };
  if (values.hash === undefined) {
    const v = planUpgrade(base);
    if (values.json) io.out(JSON.stringify(v, null, 2));
    else {
      for (const line of renderView(v)) io.out(line);
      if (v.stops.length === 0 && v.kind !== "same") io.out(`to apply exactly this: smsai upgrade --hash ${v.hash}`);
      else if (v.kind === "same") io.out("nothing to upgrade");
    }
    return v.stops.length > 0 ? 1 : 0;
  }
  if (!FULL_HASH.test(values.hash)) throw new UsageError("--hash is the 64-character view hash that `smsai upgrade` prints");
  const r = applyUpgrade({ ...base, hash: values.hash });
  if (!r.ok) {
    io.err(`upgrade ${r.message}`);
    return 1;
  }
  if (values.json) io.out(JSON.stringify({ ok: true, from: r.view.recorded, to: r.view.installed, migrated: r.view.files, backedUp: r.backedUp }, null, 2));
  else {
    io.out(`upgraded: SMSAI ${r.view.recorded} to ${r.view.installed}; requires ${r.view.requires.to}`);
    for (const f of r.view.files) io.out(`  migrated ${f.file}: schema ${f.from} -> ${f.to}`);
    io.out(r.backedUp.length ? `  backups: .smsai/backup/${r.view.recorded}/ (${r.backedUp.length} file(s); remove them when you no longer need them)` : "  no backups were needed");
    io.out("  in committed mode this is one reviewable change: commit it so teammates get it");
    if (r.view.run?.effect === "stops") io.out(`  run ${r.view.run.id} stops at the next runner call: finish it on SMSAI ${r.view.run.started} or abort it`);
  }
  return 0;
}

export const upgrade: Handler = (args, io) => runUpgrade(args, io, packageVersion());
