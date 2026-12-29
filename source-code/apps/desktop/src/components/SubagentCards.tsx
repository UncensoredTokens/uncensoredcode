import { Bot, CircleAlert, CircleCheck, CircleSlash, LoaderCircle, Square } from "lucide-react";
import type { SubagentSummary } from "@uncensoredcode/protocol";
import { stripMarkdownPreview } from "../lib/format";
import { RunningSprite } from "./RunningSprite";
import type { AgentTone } from "./RunningSprite";
import { cx } from "./ui";

export interface SubagentCardsProps {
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

export function SubagentCards({ subagents, tone = "blue", onOpenAgents, onCancel }: SubagentCardsProps) {
  if (subagents.length === 0) return null;
  const active = subagents.filter((agent) => agent.status === "running" || agent.status === "queued" || agent.status === "waiting");
  const visible = [...active, ...subagents.filter((agent) => !active.includes(agent)).slice(-3)];
  const hidden = subagents.length - visible.length;
  return (
    <section className="subagent-cards" aria-label="Subagents">
      <div className="subagent-cards-head">
        <div>
          <span className="subagent-cards-title">Subagents</span>
          <span className="subagent-cards-count">
            {active.length} active · {subagents.length} total
          </span>
        </div>
        <button type="button" className="subagent-cards-open" onClick={onOpenAgents}>
          Open agents
        </button>
      </div>
      {hidden > 0 && <div className="subagent-cards-more">+{hidden} earlier in the Agents panel</div>}
      <div className="subagent-cards-list">
        {visible.map((agent) => (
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
      </div>
    </section>
  );
}

export default SubagentCards;
