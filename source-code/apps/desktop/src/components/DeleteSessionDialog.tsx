import { useEffect, useMemo, useRef, useState } from "react";
import { FolderOpen, Search, Trash2 } from "lucide-react";
import type { SessionSummary } from "@uncensoredcode/protocol";
import { basename, relativeTime } from "../lib/format";
import { ConfirmDialog, Modal, cx } from "./ui";

export interface DeleteSessionDialogProps {
  open: boolean;
  sessions: SessionSummary[];
  currentSessionId: string | null;
  initialQuery?: string;
  onClose: () => void;
  onDelete: (id: string) => Promise<void>;
}

export function DeleteSessionDialog({ open, sessions, currentSessionId, initialQuery, onClose, onDelete }: DeleteSessionDialogProps) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [pending, setPending] = useState<SessionSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery ?? "");
    setSelected(0);
    setPending(null);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [open, initialQuery]);

  const recent = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return [...sessions]
      .filter((session) => !needle || `${session.title} ${session.workspace} ${session.modelId} ${session.id}`.toLowerCase().includes(needle))
      .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
  }, [sessions, query]);

  const safeIndex = recent.length === 0 ? 0 : Math.min(selected, recent.length - 1);

  useEffect(() => {
    setSelected(0);
  }, [query]);

  const confirmDelete = async () => {
    if (!pending) return;
    setDeleting(true);
    try {
      await onDelete(pending.id);
      setPending(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="Delete a conversation"
        subtitle="Pick a recent conversation. Press Del to remove it."
        size="xl"
        className="session-delete-modal"
        footer={
          <>
            <span className="session-delete-hint">↑↓ choose · Del delete · Esc close</span>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Close
            </button>
          </>
        }
      >
        <div className="session-delete-search">
          <Search size={14} aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                if (recent.length > 0) setSelected((safeIndex + 1) % recent.length);
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                if (recent.length > 0) setSelected((safeIndex - 1 + recent.length) % recent.length);
              } else if (event.key === "Delete" || event.key === "Backspace") {
                if (recent.length === 0 || query.trim().length > 0) return;
                event.preventDefault();
                setPending(recent[safeIndex]);
              } else if (event.key === "Enter" && event.shiftKey && recent.length > 0) {
                event.preventDefault();
                setPending(recent[safeIndex]);
              }
            }}
            placeholder="Search conversations…"
            aria-label="Search conversations"
            spellCheck={false}
          />
          <span className="session-delete-count">{recent.length}</span>
        </div>

        <div className="session-delete-list" role="listbox" aria-label="Recent conversations">
          {recent.length === 0 && (
            <div className="session-delete-empty">{sessions.length === 0 ? "No conversations yet." : "No conversations match your search."}</div>
          )}
          {recent.map((session, index) => {
            const active = index === safeIndex;
            const current = session.id === currentSessionId;
            return (
              <div
                key={session.id}
                role="option"
                aria-selected={active}
                className={cx("session-delete-row", active && "is-selected")}
                onMouseEnter={() => setSelected(index)}
                onClick={() => setSelected(index)}
              >
                <span className={cx("session-status-dot", `status-${session.status}`)} aria-hidden="true" />
                <span className="session-delete-body">
                  <span className="session-delete-title">
                    {session.title || "Untitled session"}
                    {current && <span className="session-delete-current">Current</span>}
                  </span>
                  <span className="session-delete-meta">
                    <FolderOpen size={11} aria-hidden="true" /> {basename(session.workspace)} · {session.mode} · {relativeTime(session.updatedAt)}
                  </span>
                </span>
                <kbd className="session-delete-kbd">Del</kbd>
                <button
                  type="button"
                  className="session-delete-action"
                  aria-label={`Delete conversation ${session.title || "Untitled session"}`}
                  title="Delete conversation (Del)"
                  onClick={(event) => {
                    event.stopPropagation();
                    setSelected(index);
                    setPending(session);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(pending)}
        title="Delete this conversation?"
        message={
          <span>
            <strong>{pending?.title || "Untitled session"}</strong> and its messages, plan, compactions and checkpoints will be removed. This cannot be undone.
          </span>
        }
        confirmLabel="Delete conversation"
        danger
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPending(null)}
      />
    </>
  );
}

export default DeleteSessionDialog;
