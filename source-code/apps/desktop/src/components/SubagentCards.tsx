import { useState } from "react";
import { Bot, ChevronDown, CircleAlert, CircleCheck, CircleSlash, LoaderCircle, Square } from "lucide-react";
import { isSubagentActive } from "@uncensoredcode/protocol";
import type { SubagentSummary } from "@uncensoredcode/protocol";
import { stripMarkdownPreview } from "../lib/format";
import { RunningSprite } from "./RunningSprite";
import type { AgentTone } from "./RunningSprite";
import { cx } from "./ui";

export interface SubagentGroupProps {
  subagents: SubagentSummary[];
  tone?: AgentTone;
  onOpenAgents: () => void;
  onCancel: (agentId: string) => void;
}

function AgentIcon({ status }: { status: SubagentSummary["status"] }) {
  if (status === "running") return <LoaderCircle size={14} className="spin" aria-hidden="true" />;
  if (status === "done") return <CircleCheck size={14} aria-hidden="true" />;
  if (status === "failed") return <CircleAlert size={14} aria-hidden="true" />;
  if (status === "cancelled") return <CircleSlash size={14} aria-hidden="true" />;
  return <Bot size={14} aria-hidden="true" />;
}

function groupCounts(subagents: SubagentSummary[]): string {
  const active = subagents.filter(isSubagentActive).length;
  const done = subagents.filter((agent) => agent.status === "done").length;
  const failed = subagents.filter((agent) => agent.status === "failed").length;
  const cancelled = subagents.filter((agent) => agent.status === "cancelled").length;
  const parts: string[] = [];
  if (active > 0) parts.push(`${active} active`);
  if (done > 0) parts.push(`${done} done`);
  if (failed > 0) parts.push(`${failed} failed`);
  if (cancelled > 0) parts.push(`${cancelled} stopped`);
  return parts.join(" · ") || `${subagents.length} total`;
}

function agentRecency(agent: SubagentSummary): number {
  const stamp = Date.parse(agent.finishedAt ?? agent.startedAt ?? agent.createdAt);
  return Number.isFinite(stamp) ? stamp : Number.NEGATIVE_INFINITY;
}

function latestFinished(agents: SubagentSummary[]): SubagentSummary | undefined {
  let latest: SubagentSummary | undefined;
  let latestStamp = Number.NEGATIVE_INFINITY;
  for (const agent of agents) {
    const value = agentRecency(agent);
    if (!latest || value >= latestStamp) {
      latest = agent;
      latestStamp = value;
    }
  }
  return latest;
}

export function SubagentGroup({ subagents, tone = "blue", onOpenAgents, onCancel }: SubagentGroupProps) {
  const [expanded, setExpanded] = useState(false);
  if (subagents.length === 0) return null;
  const active = subagents.filter(isSubagentActive);
  const open = active.length > 0 || expanded;
  const finished = subagents.filter((agent) => !isSubagentActive(agent));
  const visibleCount = 12;
  const latest = latestFinished(finished) ?? subagents[subagents.length - 1];
  const latestText = latest ? [latest.summary, latest.error, latest.activity, latest.task].map((text) => text?.trim() ?? "").find(Boolean) ?? "" : "";
  const latestSummary = stripMarkdownPreview(latestText);
  const ordered = [...active, ...finished.slice().sort((left, right) => agentRecency(right) - agentRecency(left))];
  const shownAgents = open ? ordered.slice(0, visibleCount) : [];
  const hiddenAgents = open ? ordered.length - shownAgents.length : 0;
  return (
    <section className="subagent-cards" aria-label="Subagents">
      <div className="subagent-cards-head">
        <div>
          <button
            type="button"
            className="subagent-group-toggle"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={open}
            disabled={active.length > 0}
          >
            <span className="subagent-cards-title">Subagents</span>
            <span className="subagent-cards-count">{groupCounts(subagents)}</span>
            {active.length === 0 && <ChevronDown size={14} className={cx("tool-chevron", expanded && "is-open")} aria-hidden="true" />}
          </button>
        </div>
        <button type="button" className="subagent-cards-open" onClick={onOpenAgents}>
          Open agents
        </button>
      </div>
      {!open && latest && (
        <div className="subagent-group-summary">
          <span className="subagent-group-latest">{latest.title}</span>
          <span>{latestSummary}</span>
        </div>
      )}
      {open && (
        <div className="subagent-cards-list">
          {shownAgents.map((agent) => (
            <div key={agent.id} className={cx("subagent-card", `is-${agent.status}`)}>
              <span className="subagent-card-icon">
                {agent.status === "running" ? <RunningSprite active compact tone={tone} /> : <AgentIcon status={agent.status} />}
              </span>
              <div className="subagent-card-body">
                <div className="subagent-card-title-row">
                  <span className="subagent-card-title">{agent.title}</span>
                  <span className={cx("subagent-access", agent.access === "workspace" && "is-write")}>{agent.access}</span>
                  <span className="subagent-card-status">{agent.status}</span>
                </div>
                <div className="subagent-card-detail">
                  {stripMarkdownPreview(agent.activity ?? agent.summary ?? agent.error ?? agent.task)}
                </div>
              </div>
              {agent.status === "running" && (
                <button type="button" className="subagent-card-stop" onClick={() => onCancel(agent.id)} aria-label={`Cancel ${agent.title}`}>
                  <Square size={11} fill="currentColor" aria-hidden="true" /> Stop
                </button>
              )}
            </div>
          ))}
          {hiddenAgents > 0 && <div className="subagent-group-summary">+{hiddenAgents} more in the Agents panel</div>}
        </div>
      )}
    </section>
  );
}

export default SubagentGroup;
