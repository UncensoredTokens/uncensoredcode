import type { SessionSummary } from "@uncensoredcode/protocol";

export interface SessionGroup {
  label: string;
  sessions: SessionSummary[];
}

export interface SessionStateGroup extends SessionGroup {
  id: string;
  kind: "attention" | "running" | "recent";
}

function workspaceLabel(workspace: string): string {
  const normalized = workspace.replace(/[\\/]+$/, "");
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || normalized || "Workspace";
}

/**
 * Organize sessions by what needs attention first: waiting sessions, running sessions,
 * then everything else by recency (split by project when more than one workspace is present).
 */
export function groupSessionsByState(sessions: SessionSummary[]): SessionStateGroup[] {
  const sorted = sortSessions(sessions);
  const attention = sorted.filter((session) => session.status === "waiting");
  const running = sorted.filter((session) => session.status === "running");
  const recent = sorted.filter((session) => session.status !== "waiting" && session.status !== "running");
  const groups: SessionStateGroup[] = [];
  if (attention.length) groups.push({ id: "attention", kind: "attention", label: "Needs you", sessions: attention });
  if (running.length) groups.push({ id: "running", kind: "running", label: "Running", sessions: running });
  if (recent.length) {
    const workspaces = [...new Set(recent.map((session) => session.workspace))];
    if (workspaces.length > 1) {
      const byWorkspace = new Map<string, SessionSummary[]>();
      for (const session of recent) {
        const list = byWorkspace.get(session.workspace) ?? [];
        list.push(session);
        byWorkspace.set(session.workspace, list);
      }
      for (const workspace of workspaces) {
        const items = byWorkspace.get(workspace) ?? [];
        if (items.length === 0) continue;
        groups.push({
          id: `recent:${workspace}`,
          kind: "recent",
          label: `Recent · ${workspaceLabel(workspace)}`,
          sessions: items,
        });
      }
    } else {
      groups.push({ id: "recent", kind: "recent", label: "Recent", sessions: recent });
    }
  }
  return groups;
}

export function sortSessions(sessions: SessionSummary[]): SessionSummary[] {
  return [...sessions].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export function upsertSummary(sessions: SessionSummary[], summary: SessionSummary): SessionSummary[] {
  const index = sessions.findIndex((item) => item.id === summary.id);
  if (index === -1) return sortSessions([summary, ...sessions]);
  const next = [...sessions];
  next[index] = { ...next[index], ...summary };
  return sortSessions(next);
}

export function groupSessions(sessions: SessionSummary[], query: string): SessionGroup[] {
  const needle = query.trim().toLowerCase();
  const filtered = sortSessions(sessions).filter((session) => {
    if (!needle) return true;
    return (
      session.title.toLowerCase().includes(needle) ||
      session.workspace.toLowerCase().includes(needle) ||
      session.modelId.toLowerCase().includes(needle)
    );
  });
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const today: SessionSummary[] = [];
  const earlier: SessionSummary[] = [];
  for (const session of filtered) {
    const stamp = new Date(session.updatedAt).getTime();
    if (stamp >= startOfToday.getTime()) today.push(session);
    else earlier.push(session);
  }
  const groups: SessionGroup[] = [];
  if (today.length) groups.push({ label: "Today", sessions: today });
  if (earlier.length) groups.push({ label: "Earlier", sessions: earlier });
  return groups;
}
