import { useEffect, useState } from "react";
import { Check, ChevronDown, ShieldAlert, X, Zap } from "lucide-react";
import type { ApprovalDecision, ApprovalRequest } from "@uncensoredcode/protocol";
import type { ApprovalState } from "../hooks/useUncensoredCode";
import { formatTime, prettyJson, truncate } from "../lib/format";
import { Mascot } from "./Mascot";
import { toolIcon } from "./ToolCard";
import { cx, Spinner } from "./ui";

export interface ApprovalCardProps {
  approval: ApprovalRequest;
  state: ApprovalState;
  busy?: boolean;
  modelLabel?: string;
  workspace?: string;
  onDecision: (approvalId: string, decision: ApprovalDecision) => void;
  onFullAccess?: (approvalId: string) => void;
}

const DECISION_LABEL: Record<ApprovalDecision, string> = {
  allow_once: "Allowed once",
  allow_session: "Allowed for this session",
  deny: "Denied",
};

export function ApprovalCard({ approval, state, busy, modelLabel, workspace, onDecision, onFullAccess }: ApprovalCardProps) {
  const [showArgs, setShowArgs] = useState(false);
  const [chosen, setChosen] = useState<ApprovalDecision | null>(null);
  const pretty = prettyJson(approval.arguments);
  const preview = truncate(pretty.replace(/\s+/g, " "), 150);
  const submitting = Boolean(state.submitting || busy);
  const ToolIcon = toolIcon(approval.toolName);
  const outside = approval.kind === "outside_workspace";
  const outsidePaths = approval.outsidePaths && approval.outsidePaths.length > 0 ? approval.outsidePaths : [];
  const outsideFolder = approval.outsideDirectory || outsidePaths[0] || "";
  const model = modelLabel?.trim() || "The model";

  useEffect(() => {
    if (!state.submitting) setChosen(null);
  }, [state.submitting]);

  if (state.resolved && state.decision) {
    return (
      <div className={cx("approval-resolved", state.decision === "deny" && "is-denied", outside && "is-outside")} role="status">
        <span className="approval-resolved-icon">{state.decision === "deny" ? <X size={13} /> : <Check size={13} />}</span>
        <span className="approval-resolved-text">
          {outside && state.decision !== "deny" ? "Allowed folder for this session" : DECISION_LABEL[state.decision]} · <code>{approval.toolName}</code>
        </span>
        {approval.summary && <span className="approval-resolved-summary">{truncate(approval.summary, 80)}</span>}
      </div>
    );
  }

  const decide = (decision: ApprovalDecision) => {
    if (submitting) return;
    setChosen(decision);
    onDecision(approval.id, decision);
  };

  if (outside) {
    return (
      <section className="approval-card is-outside" aria-label="Outside folder access">
        <div className="approval-top">
          <div className="approval-mascot">
            <Mascot state="waiting" size={54} grain={0.5} decorative />
          </div>
          <div className="approval-copy">
            <div className="approval-kicker approval-kicker-outside">
              <ShieldAlert size={13} aria-hidden="true" /> Outside folder
            </div>
            <div className="approval-title">
              <span className="approval-model">{model}</span> wants to access a folder outside the workspace
            </div>
            {approval.summary && <div className="approval-summary">{approval.summary}</div>}
          </div>
          <span className="approval-time">{formatTime(approval.createdAt)}</span>
        </div>

        <div className="approval-outside">
          <div className="approval-outside-row">
            <span className="approval-outside-label">Workspace</span>
            <code className="approval-outside-path" title={workspace}>
              {workspace || "Session folder"}
            </code>
          </div>
          <div className="approval-outside-row">
            <span className="approval-outside-label">Folder</span>
            <code className="approval-outside-path" title={outsideFolder}>
              {outsideFolder || "outside the workspace"}
            </code>
          </div>
          {outsidePaths.length > 0 && outsidePaths[0] !== outsideFolder && (
            <div className="approval-outside-row">
              <span className="approval-outside-label">Target</span>
              <code className="approval-outside-path" title={outsidePaths.join("\n")}>
                {outsidePaths.join(", ")}
              </code>
            </div>
          )}
        </div>

        <div className="approval-args">
          <button type="button" className="approval-args-toggle" onClick={() => setShowArgs((value) => !value)} aria-expanded={showArgs}>
            <span className="approval-args-label">Arguments</span>
            {!showArgs && <code className="approval-args-preview">{preview}</code>}
            <ChevronDown size={14} className={cx("tool-chevron", showArgs && "is-open")} aria-hidden="true" />
          </button>
          {showArgs && <pre className="approval-pre">{pretty}</pre>}
        </div>

        <div className="approval-actions">
          <button type="button" className="btn btn-primary" onClick={() => decide("allow_session")} disabled={submitting}>
            {submitting && chosen === "allow_session" ? <Spinner size={14} /> : <Check size={15} aria-hidden="true" />}
            Allow folder
          </button>
          <button type="button" className="btn btn-danger-ghost" onClick={() => decide("deny")} disabled={submitting}>
            {submitting && chosen === "deny" ? <Spinner size={14} /> : <X size={15} aria-hidden="true" />}
            Deny
          </button>
          <span className="approval-hint">Allow gives this session full access to everything inside this folder. Revoke it in Access. Full Access skips this prompt.</span>
        </div>
      </section>
    );
  }

  return (
    <section className="approval-card" aria-label="Permission needed">
      <div className="approval-top">
        <div className="approval-mascot">
          <Mascot state="waiting" size={54} grain={0.5} decorative />
        </div>
        <div className="approval-copy">
          <div className="approval-kicker">
            <ShieldAlert size={13} aria-hidden="true" /> Permission needed
          </div>
          <div className="approval-title">
            UncensoredCode wants to use <span className="approval-tool"><ToolIcon size={14} aria-hidden="true" /> {approval.toolName}</span>
          </div>
          {approval.summary && <div className="approval-summary">{approval.summary}</div>}
        </div>
        <span className="approval-time">{formatTime(approval.createdAt)}</span>
      </div>

      <div className="approval-args">
        <button type="button" className="approval-args-toggle" onClick={() => setShowArgs((value) => !value)} aria-expanded={showArgs}>
          <span className="approval-args-label">Arguments</span>
          {!showArgs && <code className="approval-args-preview">{preview}</code>}
          <ChevronDown size={14} className={cx("tool-chevron", showArgs && "is-open")} aria-hidden="true" />
        </button>
        {showArgs && <pre className="approval-pre">{pretty}</pre>}
      </div>

      <div className="approval-actions">
        <button type="button" className="btn btn-primary" onClick={() => decide("allow_once")} disabled={submitting}>
          {submitting && chosen === "allow_once" ? <Spinner size={14} /> : <Check size={15} aria-hidden="true" />}
          Allow once
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => decide("allow_session")} disabled={submitting} title={`Allow ${approval.toolName} without asking for the rest of this session`}>
          {submitting && chosen === "allow_session" && <Spinner size={14} />}
          Allow {approval.toolName} for this session
        </button>
        <button type="button" className="btn btn-danger-ghost" onClick={() => decide("deny")} disabled={submitting}>
          {submitting && chosen === "deny" ? <Spinner size={14} /> : <X size={15} aria-hidden="true" />}
          Deny
        </button>
        {onFullAccess && (
          <button type="button" className="approval-full" onClick={() => onFullAccess(approval.id)} disabled={submitting} title="Let UncensoredCode run commands, edits, and writes in this session without asking">
            <Zap size={13} aria-hidden="true" />
            Full Access for this session
          </button>
        )}
        <span className="approval-hint">UncensoredCode is paused until you decide. /permissions changes access.</span>
      </div>
    </section>
  );
}

export default ApprovalCard;
