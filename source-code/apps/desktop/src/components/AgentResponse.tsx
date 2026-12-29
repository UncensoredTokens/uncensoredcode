import type { ReactNode } from "react";
import type { MessageInterruption } from "@uncensoredcode/protocol";
import { Markdown } from "./Markdown";
import { cx } from "./ui";

export function AgentResponse({
  content,
  streaming,
  interrupted,
  model,
  actions,
}: {
  content: string;
  streaming?: boolean;
  interrupted?: MessageInterruption;
  model?: string;
  actions?: ReactNode;
}) {
  const label = interrupted === "cancelled" ? "Stopped" : interrupted === "error" ? "Incomplete" : undefined;
  const hasContent = content.trim().length > 0;
  const showMeta = Boolean(label || streaming || model);
  return (
    <div className={cx("agent-response", streaming && "is-streaming", interrupted && `is-${interrupted}`)}>
      {showMeta && (
        <div className="agent-response-head">
          {model && <span className="agent-response-model">{model}</span>}
          {label && <span className="agent-response-state">{label}</span>}
          {streaming && !label && <span className="agent-response-state is-live">Writing</span>}
        </div>
      )}
      {hasContent ? (
        <Markdown content={content} streaming={streaming} />
      ) : interrupted ? (
        <p className="agent-response-empty">
          {interrupted === "cancelled" ? "Stopped before a response was written." : "The stream ended before a response was written."}
        </p>
      ) : null}
      {actions && hasContent ? <div className="agent-response-actions">{actions}</div> : null}
    </div>
  );
}

export default AgentResponse;
