import { useMemo, useState } from "react";
import { Check, ChevronDown, Columns2, FileDiff, FilePlus2, FileX2, RefreshCw, RotateCcw, RotateCw, Rows3 } from "lucide-react";
import type { SessionChangeFile, SessionChanges } from "@uncensoredcode/protocol";
import { parseUnifiedPatch, toSplitRows } from "../lib/diffView";
import type { DiffHunk } from "../lib/diffView";
import { cx, IconButton, Spinner } from "./ui";

const STATUS_LABEL: Record<SessionChangeFile["status"], string> = {
  added: "Added",
  modified: "Modified",
  deleted: "Deleted",
};

function StatusIcon({ status }: { status: SessionChangeFile["status"] }) {
  if (status === "added") return <FilePlus2 size={14} aria-hidden="true" />;
  if (status === "deleted") return <FileX2 size={14} aria-hidden="true" />;
  return <FileDiff size={14} aria-hidden="true" />;
}

function HunkView({ hunk, split }: { hunk: DiffHunk; split: boolean }) {
  if (!split) {
    return (
      <div className="changes-hunk">
        <div className="changes-hunk-head">{hunk.header}</div>
        {hunk.rows.map((row, index) => (
          <div key={index} className={cx("change-line", `is-${row.kind}`)}>
            <span className="change-no">{row.kind === "add" ? "" : (row.oldNo ?? "")}</span>
            <span className="change-no">{row.kind === "del" ? "" : (row.newNo ?? "")}</span>
            <span className="change-sign">{row.kind === "add" ? "+" : row.kind === "del" ? "-" : row.kind === "meta" ? "" : " "}</span>
            <span className="change-text">{row.text || " "}</span>
          </div>
        ))}
      </div>
    );
  }
  const rows = toSplitRows(hunk);
  return (
    <div className="changes-hunk">
      <div className="changes-hunk-head">{hunk.header}</div>
      {rows.map((row, index) => (
        <div key={index} className="change-split-row">
          <div className={cx("change-split-cell", row.left?.kind === "del" && "is-del", row.left?.kind === "empty" && "is-empty")}>
            <span className="change-no">{row.left?.no ?? ""}</span>
            <span className="change-sign">{row.left?.kind === "del" ? "-" : row.left?.kind === "context" ? " " : ""}</span>
            <span className="change-text">{row.left?.text || " "}</span>
          </div>
          <div className={cx("change-split-cell", row.right?.kind === "add" && "is-add", row.right?.kind === "empty" && "is-empty")}>
            <span className="change-no">{row.right?.no ?? ""}</span>
            <span className="change-sign">{row.right?.kind === "add" ? "+" : row.right?.kind === "context" ? " " : ""}</span>
            <span className="change-text">{row.right?.text || " "}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

function FileDiffBlock({ file }: { file: SessionChangeFile }) {
  const [view, setView] = useState<"unified" | "split">("unified");
  const hunks = useMemo(() => parseUnifiedPatch(file.patch), [file.patch]);
  return (
    <div className="change-file-detail">
      <div className="change-view-bar">
        <span className="change-view-note">{file.binary ? "Binary file — no text diff to show." : `${hunks.length} ${hunks.length === 1 ? "hunk" : "hunks"}`}</span>
        {!file.binary && hunks.length > 0 && (
          <div className="change-view-toggle" role="group" aria-label="Diff layout">
            <button type="button" className={cx("change-view-btn", view === "unified" && "is-active")} onClick={() => setView("unified")} aria-pressed={view === "unified"}>
              <Rows3 size={12} aria-hidden="true" /> Unified
            </button>
            <button type="button" className={cx("change-view-btn", view === "split" && "is-active")} onClick={() => setView("split")} aria-pressed={view === "split"}>
              <Columns2 size={12} aria-hidden="true" /> Split
            </button>
          </div>
        )}
      </div>
      {file.binary
        ? null
        : hunks.length === 0
          ? <div className="change-no-diff">No text differences.</div>
          : (
            <div className="changes-diff-scroll" tabIndex={0}>
              {hunks.map((hunk, index) => (
                <HunkView key={index} hunk={hunk} split={view === "split"} />
              ))}
            </div>
          )}
    </div>
  );
}

export interface ChangesPanelProps {
  changes: SessionChanges | null;
  loading: boolean;
  error: string | null;
  scope: "session" | "run";
  onScope: (scope: "session" | "run") => void;
  onRefresh: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  hasSession: boolean;
  busy: boolean;
}

export function ChangesPanel({ changes, loading, error, scope, onScope, onRefresh, onUndo, onRedo, canUndo, canRedo, hasSession, busy }: ChangesPanelProps) {
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const files = changes?.files ?? [];

  const toggle = (path: string) => {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  if (!hasSession) {
    return (
      <div className="panel-empty-state">
        <FileDiff size={28} aria-hidden="true" />
        <h3>No session yet</h3>
        <p>Once UncensoredCode starts working in a session, every changed file and its diff will be listed here.</p>
      </div>
    );
  }

  return (
    <div className="changes-panel">
      <div className="changes-toolbar">
        <div className="changes-scope" role="group" aria-label="Change range">
          <button type="button" className={cx("changes-scope-btn", scope === "session" && "is-active")} onClick={() => onScope("session")} aria-pressed={scope === "session"}>
            Session
          </button>
          <button type="button" className={cx("changes-scope-btn", scope === "run" && "is-active")} onClick={() => onScope("run")} aria-pressed={scope === "run"}>
            This run
          </button>
        </div>
        <div className="changes-actions">
          <IconButton label="Refresh changes" onClick={onRefresh} disabled={loading}>
            <RefreshCw size={14} className={loading ? "is-spinning" : undefined} />
          </IconButton>
          <IconButton label="Undo last run" onClick={onUndo} disabled={!canUndo || busy || loading}>
            <RotateCcw size={14} />
          </IconButton>
          <IconButton label="Redo" onClick={onRedo} disabled={!canRedo || busy || loading}>
            <RotateCw size={14} />
          </IconButton>
        </div>
      </div>

      {error && <div className="changes-message is-error">{error}</div>}

      {loading && !changes ? (
        <div className="panel-loading"><Spinner size={14} /> Reading changes…</div>
      ) : files.length === 0 ? (
        <div className="panel-empty-state panel-empty-compact">
          <span className="panel-empty-icon"><Check size={20} aria-hidden="true" /></span>
          <h3>{scope === "run" ? "No file changes in this run" : "No file changes yet"}</h3>
          <p>{scope === "run" ? "This run only produced replies, commands, or research. Switch to Session to see earlier edits." : "Edits and new files made in this session will appear here, with a reviewable diff."}</p>
        </div>
      ) : (
        <>
          <div className="changes-summary">
            <span>{files.length} {files.length === 1 ? "file" : "files"} changed</span>
            {changes?.truncated && <span className="changes-truncated">showing the first {files.length}</span>}
          </div>
          <div className="changes-list">
            {files.map((file) => {
              const expanded = open.has(file.path);
              return (
                <div key={file.path} className={cx("change-file", expanded && "is-open")}>
                  <button type="button" className="change-file-head" onClick={() => toggle(file.path)} aria-expanded={expanded}>
                    <ChevronDown size={13} className={cx("tool-chevron", expanded && "is-open")} aria-hidden="true" />
                    <span className={cx("change-status", `is-${file.status}`)} title={STATUS_LABEL[file.status]}>
                      <StatusIcon status={file.status} />
                    </span>
                    <span className="change-path" title={file.path}>{file.path}</span>
                    {file.additions > 0 && <span className="change-stat change-add">+{file.additions}</span>}
                    {file.deletions > 0 && <span className="change-stat change-del">-{file.deletions}</span>}
                  </button>
                  {expanded && <FileDiffBlock file={file} />}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
