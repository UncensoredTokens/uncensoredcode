import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  CircleHelp,
  ExternalLink,
  MessagesSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  Trash2,
  WifiOff,
  X,
} from "lucide-react";
import type { SessionSummary, SessionStatus } from "@uncensoredcode/protocol";
import { relativeTime } from "../lib/format";
import { groupSessionsByState } from "../lib/sessions";
import { Mascot } from "./Mascot";
import type { MascotState } from "./Mascot";
import { RunningSprite } from "./RunningSprite";
import type { AgentTone } from "./RunningSprite";
import { ConfirmDialog, IconButton, Spinner, cx } from "./ui";

export interface SidebarProps {
  open: boolean;
  collapsed: boolean;
  narrow: boolean;
  sessions: SessionSummary[];
  selectedId: string | null;
  loading: boolean;
  mascotState: MascotState;
  tone?: AgentTone;
  running?: boolean;
  sse: string;
  searchFocusNonce?: number;
  onSelect: (id: string) => void;
  onNewChat: () => void;
  onOpenHelp: () => void;
  onDelete: (id: string) => Promise<void>;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onClose: () => void;
  onToggleCollapse?: () => void;
  onExpand?: () => void;
}

export function Sidebar({
  open,
  collapsed,
  narrow,
  sessions,
  selectedId,
  loading,
  mascotState,
  tone = "blue",
  running = false,
  sse,
  searchFocusNonce = 0,
  onSelect,
  onNewChat,
  onOpenHelp,
  onDelete,
  onOpenSearch,
  onOpenSettings,
  onClose,
  onToggleCollapse,
  onExpand,
}: SidebarProps) {
  const [deleteTarget, setDeleteTarget] = useState<SessionSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const searchRef = useRef<HTMLInputElement>(null);

  const groups = useMemo(() => groupSessionsByState(sessions), [sessions]);
  const toggleGroup = (id: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
  const modKey = isMac ? "⌘" : "Ctrl ";
  const daemonWarn = sse === "reconnecting" || sse === "connecting";

  useEffect(() => {
    if (!searchFocusNonce) return;
    const timer = window.setTimeout(() => {
      searchRef.current?.focus();
      searchRef.current?.select();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [searchFocusNonce, collapsed, open]);

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await onDelete(deleteTarget.id);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <aside className={cx("sidebar", open && "is-open", collapsed && "is-collapsed")} aria-label="Workspace navigation">
      <div className="sidebar-head">
        <div className="brand">
          <button
            type="button"
            className="brand-mascot"
            onClick={collapsed ? onExpand : undefined}
            title={collapsed ? "Expand sidebar" : "UncensoredCode"}
            aria-label={collapsed ? "Expand sidebar" : "UncensoredCode"}
            tabIndex={collapsed ? 0 : -1}
          >
            <Mascot state={mascotState} size="sm" grain={0.4} tone={tone} decorative />
          </button>
          <span className="brand-text">
            <span className="brand-name">
              UncensoredCode<span className="brand-dot">.</span>
            </span>
            {running && <RunningSprite active tone={tone} className="sidebar-sprite" />}
          </span>
        </div>
        <div className="sidebar-head-actions">
          {onToggleCollapse && !narrow && (
            <IconButton label="Collapse sidebar" onClick={onToggleCollapse}>
              <PanelLeftClose size={17} />
            </IconButton>
          )}
          {narrow && (
            <IconButton label="Close sidebar" onClick={onClose}>
              <X size={18} />
            </IconButton>
          )}
        </div>
      </div>

      <div className="sidebar-actions">
        <button type="button" className="new-session-btn" onClick={onNewChat} title={`New session (${modKey}N)`}>
          <span className="new-session-icon">
            <Plus size={16} strokeWidth={2.4} aria-hidden="true" />
          </span>
          <span className="new-session-label">New session</span>
          <kbd className="new-session-kbd">{modKey}N</kbd>
        </button>

        <button type="button" className="sidebar-help-btn" onClick={onOpenHelp} title="Open the full guide (F1)" aria-label="Open help guide">
          <CircleHelp size={16} aria-hidden="true" />
          <span className="sidebar-help-label">Help</span>
          <kbd className="sidebar-help-kbd">F1</kbd>
        </button>

        {collapsed ? (
          <button
            type="button"
            className="sidebar-search sidebar-rail-btn"
            onClick={onOpenSearch}
            title={`Search sessions and commands (${modKey}K)`}
            aria-label="Search sessions and commands"
          >
            <Search size={16} aria-hidden="true" />
          </button>
        ) : (
          <div className="sidebar-search">
            <Search size={14} aria-hidden="true" />
            <input
              ref={searchRef}
              type="text"
              className="sidebar-search-input"
              value=""
              readOnly
              onFocus={onOpenSearch}
              onClick={onOpenSearch}
              placeholder="Search…"
              aria-label="Search sessions and commands"
              spellCheck={false}
              autoComplete="off"
            />
            <kbd className="sidebar-search-kbd">{modKey}K</kbd>
          </div>
        )}
      </div>

      <div className="session-list" aria-label="Sessions">
        <div className="session-list-head">
          <span className="session-list-title">SESSIONS</span>
          <span className="session-list-count">{sessions.length}</span>
        </div>
        {loading && sessions.length === 0 && (
          <div className="session-list-state">
            <Spinner size={14} /> Loading sessions…
          </div>
        )}
        {!loading && sessions.length === 0 && (
          <div className="session-list-empty">
            <span className="session-list-empty-icon">
              <MessagesSquare size={16} aria-hidden="true" />
            </span>
            <div className="session-list-empty-title">No sessions yet</div>
            <div className="session-list-empty-text">Your conversations appear here, with anything that needs you first.</div>
          </div>
        )}
        {groups.map((group) => {
          const collapsed = collapsedGroups.has(group.id);
          return (
          <section key={group.id} className={cx("session-group", `is-${group.kind}`)}>
            <button
              type="button"
              className="session-group-label"
              onClick={() => toggleGroup(group.id)}
              aria-expanded={!collapsed}
              title={collapsed ? `Show ${group.label}` : `Hide ${group.label}`}
            >
              <ChevronDown size={12} className={cx("session-group-chevron", collapsed && "is-collapsed")} aria-hidden="true" />
              <span>{group.label}</span>
              <span className="session-group-count">{group.sessions.length}</span>
            </button>
            {!collapsed && group.sessions.map((session) => {
              const active = session.id === selectedId;
              const status: SessionStatus = session.status;
              const runningAgent = session.subagents?.find((agent) => agent.status === "running");
              const subline =
                status === "running"
                  ? runningAgent?.activity || (session.mode === "plan" ? "Planning…" : "Working…")
                  : status === "waiting"
                    ? "Waiting for your approval"
                    : status === "error"
                      ? session.lastError || "Run failed"
                      : relativeTime(session.updatedAt);
              return (
                <div key={session.id} className={cx("session-item", active && "is-active", status === "running" && "is-running", status === "waiting" && "is-waiting")}>
                  <button type="button" className="session-main" onClick={() => onSelect(session.id)} title={session.title}>
                    <span className={cx("session-status-dot", `status-${status}`)} aria-label={status} />
                    <span className="session-item-body">
                      <span className="session-title">{session.title || "Untitled session"}</span>
                      <span className={cx("session-time", (status === "running" || status === "waiting" || status === "error") && "is-state")}>
                        {subline}
                      </span>
                    </span>
                    {status === "waiting" && (
                      <span className="session-waiting" title="Needs your attention">
                        <ShieldAlert size={13} aria-hidden="true" />
                      </span>
                    )}
                    {status === "running" && <span className="session-running-bars" aria-hidden="true"><i /><i /><i /></span>}
                  </button>
                  <button
                    type="button"
                    className="session-delete"
                    aria-label={`Delete session ${session.title}`}
                    title="Delete session"
                    onClick={(event) => {
                      event.stopPropagation();
                      setDeleteTarget(session);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              );
            })}
          </section>
          );
        })}
      </div>

      <div className="sidebar-foot">
        {daemonWarn && (
          <div className="daemon-reconnect" role="status">
            <WifiOff size={13} aria-hidden="true" />
            <span>Reconnecting…</span>
          </div>
        )}
        <div className="sidebar-foot-actions">
          <button type="button" className="sidebar-settings-btn" onClick={onOpenSettings} title="Settings" aria-label="Settings">
            <Settings size={15} aria-hidden="true" />
            <span>Settings</span>
          </button>
          {collapsed && onExpand && (
            <button type="button" className="sidebar-rail-expand" onClick={onExpand} title="Expand sidebar" aria-label="Expand sidebar">
              <PanelLeftOpen size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        <a
          className="sidebar-made"
          href="https://uncensoredtokens.com"
          target="_blank"
          rel="noreferrer"
          title="Made by UncensoredTokens"
          aria-label="Made by UncensoredTokens — opens uncensoredtokens.com"
        >
          <span className="sidebar-made-mark" aria-hidden="true">UT</span>
          <span className="sidebar-made-text">
            Made by <strong>UncensoredTokens</strong>
          </span>
          <ExternalLink size={12} className="sidebar-made-icon" aria-hidden="true" />
        </a>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete this session?"
        message={
          <span>
            <strong>{deleteTarget?.title || "Untitled session"}</strong> and its messages, plan, compactions and checkpoints will be
            removed from the daemon. This cannot be undone.
          </span>
        }
        confirmLabel="Delete session"
        danger
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </aside>
  );
}

export default Sidebar;
