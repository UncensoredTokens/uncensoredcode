import { useEffect, useRef, useState } from "react";
import { BookOpen, ClipboardList, FileDiff, FolderOpen, Menu, PanelRight, PanelRightClose, Pencil } from "lucide-react";
import type { Session, SessionStatus } from "@uncensoredcode/protocol";
import type { MissionTab } from "./MissionPanel";
import type { ContextEstimate } from "../lib/context";
import { basename, formatTokens } from "../lib/format";
import { IconButton, cx } from "./ui";

const STATUS_META: Record<SessionStatus, { label: string; className: string } | null> = {
  idle: null,
  running: { label: "Working", className: "status-running" },
  waiting: { label: "Needs you", className: "status-waiting" },
  error: { label: "Error", className: "status-error" },
};

export interface TopBarProps {
  session: Session | null;
  title: string;
  workspace?: string;
  onChooseWorkspace: () => void;
  onRename: (title: string) => void;
  showSidebarToggle: boolean;
  onToggleSidebar: () => void;
  context: ContextEstimate;
  onOpenContext: () => void;
  showMission: boolean;
  missionOpen: boolean;
  onToggleMission: () => void;
  panelTab: MissionTab;
  onOpenPanel: (tab: MissionTab) => void;
  hasPlan: boolean;
  changesCount: number;
  sourcesCount: number;
}

export function TopBar({
  session,
  title,
  workspace,
  onChooseWorkspace,
  onRename,
  showSidebarToggle,
  onToggleSidebar,
  context,
  onOpenContext,
  showMission,
  missionOpen,
  onToggleMission,
  panelTab,
  onOpenPanel,
  hasPlan,
  changesCount,
  sourcesCount,
}: TopBarProps) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editingTitle) return;
    const timer = window.setTimeout(() => {
      titleRef.current?.focus();
      titleRef.current?.select();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [editingTitle]);

  useEffect(() => {
    setEditingTitle(false);
  }, [session?.id]);

  const status = session ? STATUS_META[session.status] : null;
  const percent = Math.round(context.percent * 100);

  const startTitleEdit = () => {
    if (!session) return;
    setTitleDraft(session.title);
    setEditingTitle(true);
  };

  const commitTitle = () => {
    if (!editingTitle) return;
    setEditingTitle(false);
    const next = titleDraft.trim();
    if (next && next !== session?.title) onRename(next);
  };

  return (
    <header className="topbar">
      <div className="topbar-left">
        {showSidebarToggle && (
          <IconButton label="Open sessions" className="topbar-menu" onClick={onToggleSidebar}>
            <Menu size={18} />
          </IconButton>
        )}
        <div className="topbar-titles">
          <div className="topbar-crumb">
            <button
              type="button"
              className={cx("workspace-chip", !workspace && "is-unset")}
              onClick={onChooseWorkspace}
              title={workspace ? `${workspace} — click to open another folder` : "Choose the project folder UncensoredCode should work in"}
            >
              <FolderOpen size={12} aria-hidden="true" />
              <span className="workspace-chip-label">{workspace ? basename(workspace) : "Choose folder"}</span>
            </button>
            {status && (
              <span className={cx("status-pill", status.className)}>
                <span className="status-pill-dot" aria-hidden="true" />
                <span className="status-pill-label">{status.label}</span>
              </span>
            )}
          </div>
          {editingTitle ? (
            <input
              ref={titleRef}
              className="title-input"
              value={titleDraft}
              onChange={(event) => setTitleDraft(event.target.value)}
              onBlur={commitTitle}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitTitle();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setEditingTitle(false);
                }
              }}
              maxLength={120}
              aria-label="Session title"
            />
          ) : (
            <button
              type="button"
              className={cx("title-button", session && "is-editable")}
              onClick={startTitleEdit}
              disabled={!session}
              title={session ? "Click to rename this session" : title}
            >
              <span className="title-text">{title}</span>
              {session && <Pencil size={12} className="title-pencil" aria-hidden="true" />}
            </button>
          )}
        </div>
      </div>

      <div className="topbar-right">
        {showMission && (
          <div className="topbar-workbench" role="group" aria-label="Session views">
            <button
              type="button"
              className={cx("topbar-view-btn", missionOpen && panelTab === "plan" && "is-active")}
              onClick={() => onOpenPanel("plan")}
              aria-pressed={missionOpen && panelTab === "plan"}
              title="Plan and task progress"
            >
              <ClipboardList size={14} aria-hidden="true" />
              <span>Plan</span>
              {hasPlan && <span className="topbar-view-dot" aria-hidden="true" />}
            </button>
            <button
              type="button"
              className={cx("topbar-view-btn", missionOpen && panelTab === "changes" && "is-active")}
              onClick={() => onOpenPanel("changes")}
              aria-pressed={missionOpen && panelTab === "changes"}
              title="Changed files and diffs"
            >
              <FileDiff size={14} aria-hidden="true" />
              <span>Changes</span>
              {changesCount > 0 && <span className="topbar-view-count">{changesCount}</span>}
            </button>
            <button
              type="button"
              className={cx("topbar-view-btn", missionOpen && panelTab === "sources" && "is-active")}
              onClick={() => onOpenPanel("sources")}
              aria-pressed={missionOpen && panelTab === "sources"}
              title="Web searches and sources"
            >
              <BookOpen size={14} aria-hidden="true" />
              <span>Sources</span>
              {sourcesCount > 0 && <span className="topbar-view-count">{sourcesCount}</span>}
            </button>
          </div>
        )}
        <button
          type="button"
          className={cx("topbar-context", percent >= 80 && "is-high", percent >= 92 && "is-critical")}
          onClick={onOpenContext}
          title={`Context: ${formatTokens(context.usedTokens)} of ${formatTokens(context.windowTokens)} tokens in the current window (${percent}% used${context.estimated ? ", estimated" : ""}). Open context details.`}
          aria-label={`Context usage ${percent}%`}
        >
          <span
            className="context-ring"
            style={{ background: `conic-gradient(currentColor ${percent * 3.6}deg, var(--border-strong) 0deg)` }}
            aria-hidden="true"
          />
          <span className="topbar-context-label">Context</span>
          <span className="topbar-context-value">{percent}%</span>
        </button>
        {showMission && (
          <button
            type="button"
            className={cx("topbar-mission-btn", missionOpen && "is-active")}
            onClick={onToggleMission}
            aria-pressed={missionOpen}
            title={missionOpen ? "Hide session panel" : "Show session panel"}
            aria-label={missionOpen ? "Hide session panel" : "Show session panel"}
          >
            {missionOpen ? <PanelRightClose size={16} /> : <PanelRight size={16} />}
            <span className="topbar-mission-label">Session</span>
          </button>
        )}
      </div>
    </header>
  );
}

export default TopBar;
