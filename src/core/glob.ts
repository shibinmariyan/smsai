// Minimal globs for policy checks. Paths: `**` any depth, `*` and `?` within one segment.
// Commands: `*` matches anything, including spaces.

function escape(ch: string): string {
  return /[\\^$.*+?()[\]{}|/]/.test(ch) ? `\\${ch}` : ch;
}

export function pathGlobToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]!;
    if (ch === "*" && glob[i + 1] === "*") {
      i++;
      if (glob[i + 1] === "/") {
        i++;
        re += "(?:.*/)?";
      } else {
        re += ".*";
      }
    } else if (ch === "*") {
      re += "[^/]*";
    } else if (ch === "?") {
      re += "[^/]";
    } else {
      re += escape(ch);
    }
  }
  return new RegExp(`^${re}$`);
}

export function commandGlobToRegExp(glob: string): RegExp {
  return new RegExp(`^${[...glob].map((ch) => (ch === "*" ? ".*" : escape(ch))).join("")}$`);
}

export function normalizeCommand(cmd: string): string {
  return cmd.trim().replace(/\s+/g, " ");
}
