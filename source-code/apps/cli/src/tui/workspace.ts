import { readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export function displayWorkspacePath(workspace: string): string {
  const home = os.homedir();
  if (!home) return workspace;
  const normalizedHome = home.replace(/[\\/]+$/, "");
  if (workspace === normalizedHome) return "~";
  if (
    workspace.toLowerCase().startsWith(`${normalizedHome.toLowerCase()}\\`) ||
    workspace.toLowerCase().startsWith(`${normalizedHome.toLowerCase()}/`)
  ) {
    return `~${workspace.slice(normalizedHome.length)}`;
  }
  return workspace;
}

function parseHeadContent(raw: string): string | undefined {
  const text = raw.trim();
  if (!text) return undefined;
  const refMatch = text.match(/^ref:\s*refs\/heads\/(.+)$/);
  if (refMatch) return refMatch[1].trim();
  const anyRef = text.match(/^ref:\s*refs\/(?:remotes|tags)\/(.+)$/);
  if (anyRef) return anyRef[1].trim();
  if (/^[0-9a-f]{7,40}$/i.test(text)) return text.slice(0, 7);
  return undefined;
}

/**
 * Lightweight, subprocess-free git branch lookup by reading `.git/HEAD`
 * (walking parent directories and following worktree `.git` files).
 */
export function readGitBranch(cwd: string): string | undefined {
  if (!cwd) return undefined;
  let dir = path.resolve(cwd);
  for (let depth = 0; depth < 32; depth++) {
    const dotGit = path.join(dir, ".git");
    try {
      const stat = statSync(dotGit);
      let gitDir = dotGit;
      if (stat.isFile()) {
        const pointer = readFileSync(dotGit, "utf8").trim();
        const match = pointer.match(/^gitdir:\s*(.+)$/i);
        if (!match) return undefined;
        gitDir = path.resolve(dir, match[1].trim());
      }
      const headPath = path.join(gitDir, "HEAD");
      return parseHeadContent(readFileSync(headPath, "utf8"));
    } catch {
      const parent = path.dirname(dir);
      if (parent === dir) return undefined;
      dir = parent;
    }
  }
  return undefined;
}
