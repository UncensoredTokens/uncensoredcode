import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronDown,
  CircleX,
  ClipboardList,
  FilePen,
  FilePlus,
  FileText,
  FolderSearch,
  Globe,
  ListChecks,
  Search,
  Square,
  Terminal,
  Wrench,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { collapseDiff, diffStats, lineDiff } from "../lib/diff";
import type { DiffRow } from "../lib/diff";
import { extractToolView } from "../lib/toolView";
import { cx, Spinner } from "./ui";

const TOOL_ICONS: Record<string, LucideIcon> = {
  read: FileText,
  write: FilePlus,
  edit: FilePen,
  glob: FolderSearch,
  grep: Search,
  bash: Terminal,
  web_search: Globe,
  web_fetch: BookOpen,
  submit_plan: ClipboardList,
  update_task: ListChecks,
};

export function toolIcon(name: string): LucideIcon {
  return TOOL_ICONS[name] ?? Wrench;
}

const MAX_COLLAPSED_ROWS = 16;
const MAX_BLOCK_CHARS = 5000;

function limitText(text: string, max = MAX_BLOCK_CHARS, tail = false): { text: string; clipped: boolean } {
  if (text.length <= max) return { text, clipped: false };
  return { text: tail ? text.slice(-max) : text.slice(0, max), clipped: true };
}

export interface ToolCardProps {
  name: string;
  rawArgs: string;
  rawResult?: string;
  isError?: boolean;
  status: "running" | "done" | "error" | "cancelled";
  summaryOverride?: string;
  defaultExpanded?: boolean;
  live?: boolean;
}

function DiffRows({
  rows,
  showAll,
  onShowAll,
}: {
  rows: DiffRow[];
  showAll: boolean;
  onShowAll: () => void;
}) {
  const visible = showAll ? rows : rows.slice(0, MAX_COLLAPSED_ROWS);
  const hidden = rows.length - visible.length;
  return (
    <div className="diff" role="group" aria-label="Code changes">
      {visible.map((row, index) =>
        row.kind === "gap" ? (
          <div key={index} className="diff-row diff-gap">
            <span className="diff-sign">⋯</span>
            <span className="diff-text">
              {row.count} unchanged {row.count === 1 ? "line" : "lines"}
            </span>
          </div>
        ) : (
          <div key={index} className={cx("diff-row", `diff-${row.kind}`)}>
            <span className="diff-sign">{row.kind === "add" ? "+" : row.kind === "del" ? "-" : " "}</span>
            <span className="diff-text">{row.text || " "}</span>
          </div>
        ),
      )}
      {hidden > 0 && (
        <button type="button" className="diff-more" onClick={onShowAll}>
          Show {hidden} more {hidden === 1 ? "line" : "lines"}
        </button>
      )}
    </div>
  );
}

export function ToolCard({ name, rawArgs, rawResult, isError, status, summaryOverride, defaultExpanded = false, live }: ToolCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [showAll, setShowAll] = useState(false);
  const outputRef = useRef<HTMLPreElement>(null);
  const view = useMemo(() => extractToolView(name, rawArgs, rawResult), [name, rawArgs, rawResult]);
  const Icon = toolIcon(view.name);

  useEffect(() => {
    setExpanded(defaultExpanded);
  }, [defaultExpanded]);

  const diffLines = useMemo(() => {
    if (view.isEdit) return lineDiff(view.oldText ?? "", view.newText ?? "");
    if (view.isWrite && view.content !== undefined) return lineDiff("", view.content);
    return null;
  }, [view]);

  const stats = diffLines ? diffStats(diffLines) : null;
  const rows = useMemo(() => (diffLines ? collapseDiff(diffLines, 2) : []), [diffLines]);
  const state: "running" | "done" | "error" | "cancelled" =
    status === "running" ? "running" : status === "cancelled" ? "cancelled" : status === "error" || isError ? "error" : "done";
  const showDiff = Boolean(diffLines && rows.length > 0);
  const streamingOutput = state === "running" || Boolean(live);
  const outputText = (view.resultText || "").trim() || view.prettyResult;
  const argsBlock = limitText(view.prettyArgs);
  const resultBlock = outputText ? limitText(outputText, MAX_BLOCK_CHARS, streamingOutput) : null;

  useEffect(() => {
    const element = outputRef.current;
    if (!element || !streamingOutput) return;
    element.scrollTop = element.scrollHeight;
  }, [streamingOutput, outputText, expanded]);

  return (
    <div className={cx("tool-card", `is-${state}`, expanded && "is-open", live && "is-live")}>
      <button
        type="button"
        className="tool-head"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        title={expanded ? "Hide details" : "Show details"}
      >
        <span className="tool-icon">
          <Icon size={14} aria-hidden="true" />
        </span>
        <span className="tool-name">{view.name}</span>
        <span className="tool-summary" title={view.summary}>
          {summaryOverride ?? view.summary}
        </span>
        {stats && (stats.added > 0 || stats.removed > 0) && (
          <span className="tool-stats" aria-label={`${stats.added} added, ${stats.removed} removed`}>
            {stats.added > 0 && <span className="diff-add-count">+{stats.added}</span>}
            {stats.removed > 0 && <span className="diff-del-count">-{stats.removed}</span>}
          </span>
        )}
        <span className="tool-status">
          {state === "running" ? (
            <Spinner size={14} />
          ) : state === "cancelled" ? (
            <Square size={12} fill="currentColor" />
          ) : state === "error" ? (
            <CircleX size={15} />
          ) : (
            <Check size={15} />
          )}
        </span>
        <ChevronDown size={15} className={cx("tool-chevron", expanded && "is-open")} aria-hidden="true" />
      </button>

      {expanded && showDiff && (
        <div className="tool-diff-wrap">
          <DiffRows rows={rows} showAll={showAll} onShowAll={() => setShowAll(true)} />
        </div>
      )}

      {expanded && (
        <div className="tool-details">
          <div className="tool-detail-block">
            <div className="tool-detail-label">Arguments</div>
            <pre className="tool-pre">{argsBlock.text}</pre>
            {argsBlock.clipped && <div className="tool-clipped">Arguments truncated for display</div>}
          </div>
          <div className="tool-detail-block">
            <div className="tool-detail-label">
              {state === "error" ? "Error output" : state === "cancelled" ? "Cancellation" : state === "running" ? "Live output" : "Output"}
            </div>
            {resultBlock ? (
              <>
                <pre ref={outputRef} className={cx("tool-pre", state === "error" && "is-error")}>
                  {resultBlock.text}
                </pre>
                {resultBlock.clipped && (
                  <div className="tool-clipped">{streamingOutput ? "Showing latest output" : "Output truncated for display"}</div>
                )}
              </>
            ) : state === "running" ? (
              <div className="tool-waiting">
                <Spinner size={12} /> Waiting for result…
              </div>
            ) : (
              <div className="tool-waiting">No output</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default ToolCard;
