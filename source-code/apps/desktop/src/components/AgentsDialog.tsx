import { useEffect, useState } from "react";
import { Bot, CircleAlert, CircleCheck, CircleSlash, LoaderCircle, Plus, RotateCcw, Square, X } from "lucide-react";
import type { Session, SubagentAccess, SubagentDetail, SubagentSummary } from "@uncensoredcode/protocol";
import { errorMessage } from "../api";
import type { UncensoredCodeClient } from "../api";
import type { ToastKind } from "../hooks/useUncensoredCode";
import { RunningSprite } from "./RunningSprite";
import type { AgentTone } from "./RunningSprite";
import { Badge, Modal, Spinner, cx } from "./ui";

export interface AgentsDialogProps {
  open: boolean;
  client: UncensoredCodeClient | null;
  session: Session | null;
  onClose: () => void;
  onStart: (input: { title?: string; task: string; access: SubagentAccess }) => Promise<boolean>;
  onCancel: (agentId: string) => Promise<boolean>;
  onRetry: (agentId: string) => Promise<boolean>;
  onToast: (kind: ToastKind, title: string, message?: string) => void;
}

function statusTone(status: SubagentSummary["status"]): "neutral" | "blue" | "green" | "amber" | "red" {
  if (status === "running" || status === "waiting") return "blue";
  if (status === "done") return "green";
  if (status === "failed") return "red";
  if (status === "queued") return "amber";
  return "neutral";
}

function StatusIcon({ status }: { status: SubagentSummary["status"] }) {
  if (status === "running") return <LoaderCircle size={15} className="spin" aria-hidden="true" />;
  if (status === "done") return <CircleCheck size={15} aria-hidden="true" />;
  if (status === "failed") return <CircleAlert size={15} aria-hidden="true" />;
  if (status === "cancelled") return <CircleSlash size={15} aria-hidden="true" />;
  return <Bot size={15} aria-hidden="true" />;
}

export function AgentsDialog({ open, client, session, onClose, onStart, onCancel, onRetry, onToast }: AgentsDialogProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SubagentDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [task, setTask] = useState("");
  const [access, setAccess] = useState<SubagentAccess>("research");
  const [busy, setBusy] = useState(false);
  const agents = session?.subagents ?? [];
  const selected = agents.find((agent) => agent.id === selectedId) ?? null;
  const planMode = session?.mode === "plan";
  const tone: AgentTone = planMode ? "amber" : "blue";
  const sessionBusy = session?.status === "running" || session?.status === "waiting";
  const anyRunning = agents.some((agent) => agent.status === "running" || agent.status === "waiting");
  const effectiveAccess: SubagentAccess = planMode ? "research" : access;

  useEffect(() => {
    if (!open) {
      setSelectedId(null);
      setDetail(null);
      setCreating(false);
      setTitle("");
      setTask("");
      setAccess("research");
      setDetailError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !client || !session || !selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const fresh = await client.getSubagent(session.id, selectedId);
        if (!cancelled) {
          setDetail(fresh);
          setDetailError(null);
        }
      } catch (error) {
        if (!cancelled) setDetailError(errorMessage(error));
      }
    };
    void load();
    const status = agents.find((agent) => agent.id === selectedId)?.status;
    if (status !== "running" && status !== "waiting") return () => {
      cancelled = true;
    };
    const timer = window.setInterval(() => void load(), 750);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [agents, client, open, selectedId, session]);

  const submit = async () => {
    const text = task.trim();
    if (!text || busy) return;
    setBusy(true);
    const ok = await onStart({ ...(title.trim() ? { title: title.trim() } : {}), task: text, access: effectiveAccess });
    setBusy(false);
    if (ok) {
      setCreating(false);
      setTitle("");
      setTask("");
      setAccess("research");
    }
  };

  const runAction = async (action: () => Promise<boolean>) => {
    if (busy) return;
    setBusy(true);
    const ok = await action();
    setBusy(false);
    if (ok) onToast("info", "Subagent updated", "The agent list will refresh as it runs.");
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Subagents"
      subtitle="Self-contained agents with their own transcript. They return only their final report to the parent."
      size="xl"
      className="agents-modal"
      footer={
        <>
          <span className="skills-foot-note">
            {sessionBusy ? "A run is active — wait for it to finish before starting a new subagent." : "Research is read-only (files and the public web). Workspace agents use the session's normal tool permissions."}
          </span>
          <button type="button" className={cx("btn", creating && "btn-secondary")} onClick={() => setCreating((value) => !value)} disabled={!session || sessionBusy}>
            <Plus size={14} /> {creating ? "Cancel new agent" : "New subagent"}
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      {!session ? (
        <div className="skill-empty">
          <Bot size={22} aria-hidden="true" />
          <strong>Open a session to use subagents.</strong>
        </div>
      ) : (
        <>
          {anyRunning && (
            <div className="agents-running-banner">
              <RunningSprite active tone={tone} />
            </div>
          )}
          {creating && (
            <div className="agent-create">
              <div className="skill-create-grid">
                <label className="field">
                  <span className="field-label">Title (optional)</span>
                  <input className="input" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Trace the auth flow" autoFocus />
                </label>
                <label className="field">
                  <span className="field-label">Access</span>
                  <select className="select" value={effectiveAccess} onChange={(event) => setAccess(event.target.value as SubagentAccess)} disabled={planMode}>
                    <option value="research">Research — read-only (read, glob, grep, web_search, web_fetch)</option>
                    <option value="workspace">Workspace — edits under normal approvals</option>
                    <option value="verify">Verify — read-only checks with bash (no file edits)</option>
                  </select>
                </label>
              </div>
              <label className="field">
                <span className="field-label">Task</span>
                <textarea
                  className="textarea"
                  rows={4}
                  value={task}
                  onChange={(event) => setTask(event.target.value)}
                  placeholder="Give the subagent everything it needs. It cannot see this conversation."
                />
              </label>
              {planMode && <div className="field-hint">Plan mode only allows read-only research subagents.</div>}
              <div className="skill-create-actions">
                <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={busy || !task.trim()}>
                  {busy && <Spinner size={14} />}
                  Start subagent
                </button>
              </div>
            </div>
          )}

          {agents.length === 0 && !creating ? (
            <div className="skill-empty">
              <Bot size={22} aria-hidden="true" />
              <strong>No subagents yet.</strong>
              <span>Ask the main agent to delegate work, or start one yourself. Each subagent gets its own context and appears here with its live status and transcript.</span>
            </div>
          ) : (
            <div className="agents-layout">
              <div className="agent-list" aria-label="Subagents">
                {agents.map((agent) => {
                  const active = agent.id === selectedId;
                  const running = agent.status === "running" || agent.status === "waiting";
                  const retryable = agent.status === "failed" || agent.status === "cancelled";
                  return (
                    <div key={agent.id} className={cx("agent-row", active && "is-selected")}>
                      <button type="button" className="agent-row-main" onClick={() => setSelectedId(agent.id)}>
                        <span className={cx("agent-row-icon", `is-${agent.status}`)}>
                          {agent.status === "running" ? <RunningSprite active compact tone={tone} /> : <StatusIcon status={agent.status} />}
                        </span>
                        <span className="agent-row-body">
                          <span className="agent-row-title-line">
                            <span className="agent-row-title">{agent.title}</span>
                            <Badge tone={agent.access === "workspace" ? "amber" : "blue"}>{agent.access}</Badge>
                            <Badge tone={statusTone(agent.status)}>{agent.activity ?? agent.status}</Badge>
                          </span>
                          <span className="agent-row-task">{agent.summary ?? agent.error ?? agent.task}</span>
                        </span>
                      </button>
                      <div className="agent-row-actions">
                        {running && (
                          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void runAction(() => onCancel(agent.id))}>
                            <Square size={11} fill="currentColor" /> Stop
                          </button>
                        )}
                        {retryable && (
                          <button type="button" className="btn btn-secondary btn-sm" disabled={busy || sessionBusy} onClick={() => void runAction(() => onRetry(agent.id))}>
                            <RotateCcw size={12} /> Retry
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {selected && (
                <aside className="agent-detail" aria-label={`${selected.title} transcript`}>
                  <div className="agent-detail-head">
                    <div>
                      <div className="agent-detail-title">{selected.title}</div>
                      <div className="agent-detail-task">{selected.task}</div>
                    </div>
                    <button type="button" className="btn btn-ghost btn-icon" onClick={() => setSelectedId(null)} aria-label="Close subagent transcript">
                      <X size={15} />
                    </button>
                  </div>
                  {detailError ? (
                    <div className="agent-detail-error" role="alert">
                      {detailError}
                    </div>
                  ) : !detail ? (
                    <div className="agent-detail-empty">
                      <Spinner size={15} /> Loading transcript…
                    </div>
                  ) : detail.messages.length === 0 ? (
                    <div className="agent-detail-empty">
                      {detail.status === "running" ? "Waiting for the first response…" : "No recorded messages."}
                    </div>
                  ) : (
                    <div className="agent-transcript">
                      {detail.messages.map((message) => {
                        const state = message.interrupted === "cancelled" ? "Stopped" : message.interrupted === "error" ? "Incomplete" : "";
                        return (
                          <div
                            key={message.id}
                            className={cx(
                              "agent-transcript-row",
                              `is-${message.role}`,
                              message.isError && "is-error",
                              message.interrupted === "cancelled" && "is-stopped",
                            )}
                          >
                            <div className="agent-transcript-role">
                              {message.role === "assistant" ? "Agent" : `Tool${message.toolName ? ` · ${message.toolName}` : ""}`}
                              {state ? ` · ${state}` : ""}
                            </div>
                            <div className="agent-transcript-content">
                              {message.content ||
                                (message.toolCalls?.length
                                  ? `Calling ${message.toolCalls.map((call) => call.name).join(", ")}…`
                                  : state
                                    ? "Stopped before a response was written."
                                    : "")}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {selected.error && <div className="agent-detail-error">{selected.error}</div>}
                </aside>
              )}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

export default AgentsDialog;
