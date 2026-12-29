import { useEffect, useMemo, useState } from "react";
import { Brain, Check, ChevronDown, CircleAlert, Square } from "lucide-react";
import { summarizeActivity } from "@uncensoredcode/protocol";
import { estimateTokensFromText } from "../lib/context";
import { formatTokens, shortPath, truncate } from "../lib/format";
import { extractToolView } from "../lib/toolView";
import { ToolCard } from "./ToolCard";
import { Spinner, cx } from "./ui";

export interface ActivityTool {
  id: string;
  name: string;
  arguments: string;
  result?: string;
  isError?: boolean;
  status: "running" | "done" | "error" | "cancelled";
  summary?: string;
}

type ActivityGroup = "files" | "commands" | "reads" | "other";

function groupOf(name: string): ActivityGroup {
  if (name === "edit" || name === "write") return "files";
  if (name === "bash") return "commands";
  if (name === "read" || name === "glob" || name === "grep" || name === "web_search" || name === "web_fetch") return "reads";
  return "other";
}

function currentAction(tool: ActivityTool): string {
  const view = extractToolView(tool.name, tool.arguments, tool.result);
  const group = groupOf(tool.name);
  if (group === "files") {
    const file = view.path ? shortPath(view.path, 36) : tool.summary || "file";
    return tool.name === "write" ? `Writing ${file}` : `Editing ${file}`;
  }
  if (group === "commands") {
    const command = (view.command || tool.summary || "command").replace(/\s+/g, " ");
    return `Waiting for command — ${truncate(command, 46)}`;
  }
  if (group === "reads") {
    if (tool.name === "read") return `Reading ${view.path ? shortPath(view.path, 36) : "a file"}`;
    if (tool.name === "web_search") return `Searching the web for ${truncate(view.pattern || "information", 32)}`;
    if (tool.name === "web_fetch") {
      let target = view.url || tool.summary || "a web page";
      try {
        const parsed = new URL(view.url || "");
        target = `${parsed.hostname}${parsed.pathname === "/" ? "" : parsed.pathname}`;
      } catch {
        // Use the raw target when it is not a complete URL.
      }
      return `Reading ${truncate(target, 36)}`;
    }
    return `Searching ${truncate(view.pattern || tool.summary || "the workspace", 36)}`;
  }
  return tool.summary || `Using ${tool.name}`;
}

function ReasoningDetails({ text, live }: { text: string; live?: boolean }) {
  const [open, setOpen] = useState(false);

  return (
    <div className={cx("activity-reasoning", open && "is-open")}>
      <button type="button" className="activity-reasoning-toggle" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <Brain size={13} aria-hidden="true" />
        <span>{live ? "Reasoning while working" : "Reasoning"}</span>
        {live && <span className="reasoning-live-dot" aria-hidden="true" />}
        <span className="activity-reasoning-size">{formatTokens(estimateTokensFromText(text))} tokens</span>
        <ChevronDown size={13} className={cx("tool-chevron", open && "is-open")} aria-hidden="true" />
      </button>
      {open && (
        <div className="activity-reasoning-body" tabIndex={0}>
          {text}
        </div>
      )}
    </div>
  );
}

export interface ActivitySummaryProps {
  tools: ActivityTool[];
  live?: boolean;
  liveLabel?: string;
  reasoning?: string;
  showReasoning?: boolean;
  defaultExpanded?: boolean;
  revealAll?: boolean;
}

export function ActivitySummary({
  tools,
  live = false,
  liveLabel,
  reasoning,
  showReasoning = false,
  defaultExpanded = false,
  revealAll = false,
}: ActivitySummaryProps) {
  const [expanded, setExpanded] = useState(defaultExpanded || revealAll);
  const [failedOnly, setFailedOnly] = useState(false);
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    setExpanded(defaultExpanded || revealAll);
  }, [defaultExpanded, revealAll]);

  useEffect(() => {
    if (!live) return;
    setSeconds(0);
    const timer = window.setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [live]);

  const stats = useMemo(() => summarizeActivity(tools), [tools]);
  const failedTools = useMemo(() => tools.filter((tool) => tool.status === "error" || tool.isError), [tools]);
  const cancelledTools = useMemo(() => tools.filter((tool) => tool.status === "cancelled" && !tool.isError), [tools]);
  const visibleTools = failedOnly ? failedTools : tools;

  useEffect(() => {
    if (failedOnly && stats.failed === 0) setFailedOnly(false);
  }, [failedOnly, stats.failed]);

  const running = tools.find((tool) => tool.status === "running");
  const hasReasoning = Boolean(reasoning && showReasoning);
  if (tools.length === 0 && !hasReasoning && !live) return null;

  const liveText = running ? currentAction(running) : liveLabel || (tools.length > 0 ? "Finishing up…" : "Thinking…");
  const canExpand = tools.length > 0 || hasReasoning;
  const elapsed = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const countText = stats.parts.join(" · ");

  const toggleExpanded = () => {
    if (failedOnly) setFailedOnly(false);
    setExpanded((value) => !value);
  };
  const toggleFailedOnly = () => {
    setFailedOnly((value) => !value);
    setExpanded(true);
  };

  return (
    <div className={cx("activity", live && "is-live", expanded && "is-open")}>
      <div className="activity-head">
        <button
          type="button"
          className="activity-toggle"
          onClick={toggleExpanded}
          aria-expanded={expanded}
          disabled={!canExpand}
          title={canExpand ? (expanded ? "Hide work details" : "Show work log") : undefined}
        >
          <span className={cx("activity-icon", stats.failed > 0 && !live && "is-error", cancelledTools.length > 0 && stats.failed === 0 && !live && "is-cancelled")}>
            {live ? (
              running ? (
                <Spinner size={13} />
              ) : (
                <span className="thinking-dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
              )
            ) : stats.failed > 0 ? (
              <CircleAlert size={14} aria-hidden="true" />
            ) : cancelledTools.length > 0 ? (
              <Square size={12} fill="currentColor" aria-hidden="true" />
            ) : (
              <Check size={14} aria-hidden="true" />
            )}
          </span>
          <span className="activity-title-block">
            {live ? (
              <>
                <span className="activity-live-row">
                  <span className="activity-live-label">{liveText}</span>
                  <span className="activity-elapsed" aria-label={`Elapsed ${seconds} seconds`}>{elapsed}</span>
                </span>
                {tools.length > 0 && (
                  <span className="activity-live-counts">
                    {countText}
                    {stats.failed > 0 ? ` · ${stats.failed} failed` : ""}
                    {cancelledTools.length > 0 ? ` · ${cancelledTools.length} stopped` : ""}
                  </span>
                )}
              </>
            ) : (
              <span className="activity-counts">
                {countText}
                {cancelledTools.length > 0 ? ` · ${cancelledTools.length} stopped` : ""}
              </span>
            )}
          </span>
          {canExpand && <ChevronDown size={14} className={cx("tool-chevron", expanded && "is-open")} aria-hidden="true" />}
        </button>
        {!live && stats.failed > 0 && (
          <button
            type="button"
            className={cx("activity-failed-btn", failedOnly && "is-active")}
            onClick={toggleFailedOnly}
            aria-pressed={failedOnly}
            title={failedOnly ? "Show all work" : "Show only failed tools"}
          >
            {failedOnly ? "Show all" : `${stats.failed} failed`}
          </button>
        )}
      </div>

      {expanded && canExpand && (
        <div className="activity-panel">
          {failedOnly && (
            <div className="activity-filter-note">
              Showing {failedTools.length} failed {failedTools.length === 1 ? "tool" : "tools"}
            </div>
          )}
          {hasReasoning && reasoning && <ReasoningDetails text={reasoning} live={live} />}
          {visibleTools.length > 0 && (
            <div className="activity-log" role="list" aria-label="Work log">
              {visibleTools.map((tool) => (
                <div role="listitem" key={tool.id}>
                  <ToolCard
                    name={tool.name}
                    rawArgs={tool.arguments}
                    rawResult={tool.result}
                    isError={tool.isError}
                    status={tool.status}
                    summaryOverride={tool.summary}
                    defaultExpanded={revealAll && (tool.name === "edit" || tool.name === "write")}
                    live={live && tool.status === "running"}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default ActivitySummary;
