import { TextAttributes } from "@opentui/core";
import type { SubagentSummary } from "@uncensoredcode/protocol";
import { stripMarkdownPreview, truncate } from "../../format.ts";
import { spinnerFrame } from "../mascot.ts";
import { reducedMotion, theme } from "../theme.ts";

export function subagentStatusColor(status: SubagentSummary["status"]): string | undefined {
  if (status === "running") return theme.goldBright;
  if (status === "waiting") return theme.amber;
  if (status === "queued") return theme.textDim;
  if (status === "done") return theme.leaf;
  if (status === "failed") return theme.red;
  return theme.textFaint;
}

export function subagentStatusMark(status: SubagentSummary["status"]): string {
  if (status === "running") return "●";
  if (status === "waiting") return "!";
  if (status === "queued") return "○";
  if (status === "done") return "✓";
  if (status === "failed") return "✕";
  return "⊘";
}

export interface SubagentStripProps {
  subagents: SubagentSummary[];
  width: number;
  tick: number;
}

export function SubagentStrip({ subagents, width, tick }: SubagentStripProps) {
  if (subagents.length === 0) return null;
  const active = subagents.filter((item) => item.status === "running" || item.status === "queued" || item.status === "waiting");
  const recent = subagents.filter((item) => item.status !== "running" && item.status !== "queued" && item.status !== "waiting").slice(-2);
  const visible = [...active, ...recent].slice(-3);
  const hidden = subagents.length - visible.length;
  return (
    <box style={{ marginX: 1, paddingLeft: 1, border: ["left"], borderColor: theme.border, flexDirection: "column", flexShrink: 0 }}>
      <text fg={theme.textDim} wrapMode="none">
        <span fg={theme.text} attributes={TextAttributes.BOLD}>
          subagents
        </span>
        {`  ${active.length} active · ${subagents.length} total${hidden > 0 ? ` · ${hidden} more in /agents` : ""}`}
      </text>
      {visible.map((agent) => {
        const detail = stripMarkdownPreview(agent.activity ?? agent.summary ?? agent.error ?? agent.task);
        const mark = agent.status === "running" ? spinnerFrame(tick, reducedMotion()) : subagentStatusMark(agent.status);
        return (
          <text key={agent.id} wrapMode="none">
            <span fg={subagentStatusColor(agent.status)}>
              {mark} {agent.status.padEnd(8)}
            </span>
            <span fg={theme.text}> {truncate(agent.title, 26).padEnd(26)} </span>
            <span fg={agent.access === "workspace" ? theme.amber : theme.textDim}>{agent.access === "workspace" ? "write" : "read"}</span>
            <span fg={theme.textDim}>{`  ${truncate(detail, Math.max(14, width - 56))}`}</span>
          </text>
        );
      })}
    </box>
  );
}
