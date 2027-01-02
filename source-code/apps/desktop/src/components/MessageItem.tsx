import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, Pencil, Undo2 } from "lucide-react";
import { messageImageDataUrl, type Message, type MessageImage } from "@uncensoredcode/protocol";
import { ActivitySummary } from "./ActivitySummary";
import type { ActivityTool } from "./ActivitySummary";
import { AgentResponse } from "./AgentResponse";
import { ThinkingBlock } from "./ThinkingBlock";
import { ToolCard } from "./ToolCard";
import { formatRunStats, runStatsDetail } from "../lib/format";
import { displayModelName } from "../lib/modelName";
import { Spinner, cx } from "./ui";

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    void 0;
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function UserMessage({
  message,
  canModify,
  onEdit,
  onRetract,
}: {
  message: Message;
  canModify: boolean;
  onEdit: (messageId: string, text: string) => Promise<boolean>;
  onRetract: (messageId: string) => Promise<boolean>;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [preview, setPreview] = useState<MessageImage | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);
  const editRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenu(null);
        setEditing(false);
        setError("");
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setMenu(null);
      setEditing(false);
      setError("");
    };
    const onResize = () => {
      setMenu(null);
      setEditing(false);
      setError("");
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onResize);
    };
  }, [menu]);

  useEffect(() => {
    if (!preview) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPreview(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [preview]);

  useEffect(() => {
    if (!menu || !editing) return;
    const timer = window.setTimeout(() => {
      editRef.current?.focus();
      editRef.current?.setSelectionRange(editRef.current.value.length, editRef.current.value.length);
    }, 30);
    return () => window.clearTimeout(timer);
  }, [menu, editing]);

  const openMenu = (x: number, y: number) => {
    const width = 340;
    const height = 210;
    setMenu({
      x: Math.max(10, Math.min(x, window.innerWidth - width - 10)),
      y: Math.max(10, Math.min(y, window.innerHeight - height - 10)),
    });
  };

  const closeMenu = () => {
    if (busy) return;
    setMenu(null);
    setEditing(false);
    setError("");
  };

  const submitEdit = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    setError("");
    const ok = await onEdit(message.id, text);
    setBusy(false);
    if (ok) {
      setMenu(null);
      setEditing(false);
      return;
    }
    setError("Couldn't update this message. Try again.");
  };

  const retract = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    const ok = await onRetract(message.id);
    setBusy(false);
    if (ok) {
      setMenu(null);
      return;
    }
    setError("Couldn't retract this message. Try again.");
  };

  return (
    <article className="msg msg-user">
      <div
        className="user-bubble"
        onContextMenu={(event) => {
          event.preventDefault();
          setDraft(message.content);
          setEditing(false);
          setError("");
          openMenu(event.clientX, event.clientY);
        }}
      >
        {message.images && message.images.length > 0 && (
          <div className="user-images" aria-label="Attached images">
            {message.images.map((image) => (
              <button
                key={image.id}
                type="button"
                className="user-image"
                onClick={(event) => {
                  event.stopPropagation();
                  setPreview(image);
                }}
                aria-label={`View ${image.name}`}
              >
                <img src={messageImageDataUrl(image)} alt={image.name} />
              </button>
            ))}
          </div>
        )}
        {message.content.trim().length > 0 && <div className="user-text">{message.content}</div>}
      </div>

      {preview &&
        createPortal(
          <div className="image-lightbox" role="dialog" aria-modal="true" aria-label={preview.name} onClick={() => setPreview(null)}>
            <img src={messageImageDataUrl(preview)} alt={preview.name} />
          </div>,
          document.body,
        )}

      {menu &&
        createPortal(
          <div
            ref={menuRef}
            className={cx("message-menu", editing && "is-editing")}
            style={{ left: menu.x, top: menu.y }}
            role="menu"
            aria-label="Message actions"
            onContextMenu={(event) => event.preventDefault()}
          >
            {!editing ? (
              <>
                <div className="message-menu-head">Your message</div>
                <button
                  type="button"
                  role="menuitem"
                  className="message-menu-item"
                  disabled={!canModify || busy}
                  onClick={() => {
                    setDraft(message.content);
                    setError("");
                    setEditing(true);
                  }}
                >
                  <Pencil size={15} aria-hidden="true" />
                  <span>
                    <strong>Edit message</strong>
                    <small>Change it and run again</small>
                  </span>
                </button>
                <button type="button" role="menuitem" className="message-menu-item" disabled={!canModify || busy} onClick={() => void retract()}>
                  {busy ? <Spinner size={15} /> : <Undo2 size={15} aria-hidden="true" />}
                  <span>
                    <strong>Retract message</strong>
                    <small>Back to the composer to edit</small>
                  </span>
                </button>
                {!canModify && <div className="message-menu-note">Wait for the current run to finish.</div>}
                {error && (
                  <div className="message-menu-error" role="alert">
                    {error}
                  </div>
                )}
                <div className="message-menu-foot">Workspace files are not reverted.</div>
              </>
            ) : (
              <>
                <div className="message-menu-head">Edit message</div>
                <textarea
                  ref={editRef}
                  className="message-menu-input"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      closeMenu();
                    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                      event.preventDefault();
                      void submitEdit();
                    }
                  }}
                  rows={4}
                  aria-label="Edit message text"
                  spellCheck
                />
                {error && (
                  <div className="message-menu-error" role="alert">
                    {error}
                  </div>
                )}
                <div className="message-menu-buttons">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={closeMenu} disabled={busy}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => void submitEdit()} disabled={busy || !draft.trim()}>
                    {busy && <Spinner size={13} />}
                    Save &amp; resend
                  </button>
                </div>
                <div className="message-menu-foot">Messages after this one will be replaced.</div>
              </>
            )}
          </div>,
          document.body,
        )}
    </article>
  );
}

export function OrphanToolMessage({
  message,
  toolsExpanded,
  revealAll,
  stoppedCollapsed,
}: {
  message: Message;
  toolsExpanded: boolean;
  revealAll?: boolean;
  stoppedCollapsed?: boolean;
}) {
  const result = message.content ?? "";
  return (
    <article className="msg msg-tool">
      <div className="msg-main">
        <ToolCard
          name={message.toolName ?? "tool"}
          rawArgs="{}"
          rawResult={result}
          isError={message.isError}
          status={message.interrupted === "cancelled" ? "cancelled" : message.isError ? "error" : "done"}
          defaultExpanded={stoppedCollapsed ? false : toolsExpanded || Boolean(revealAll)}
        />
      </div>
    </article>
  );
}

export function AssistantMessage({
  message,
  toolResults,
  sessionRunning,
  modelLabel,
  thinkingExpanded,
  onToggleThinking,
  toolsExpanded,
  revealAll,
  stoppedCollapsed,
}: {
  message: Message;
  toolResults: Map<string, Message>;
  sessionRunning?: boolean;
  modelLabel?: string;
  thinkingExpanded: boolean;
  onToggleThinking: () => void;
  toolsExpanded: boolean;
  revealAll?: boolean;
  stoppedCollapsed?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const content = message.content ?? "";
  const reasoning = message.reasoning?.trim() ?? "";
  const thinkingModel = displayModelName(message.model, modelLabel);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const tools: ActivityTool[] = (message.toolCalls ?? []).map((call) => {
    const result = toolResults.get(call.id);
    return {
      id: call.id,
      name: call.name,
      arguments: call.arguments,
      result: result?.content,
      isError: result?.isError,
      status: result ? (result.interrupted === "cancelled" ? "cancelled" : result.isError ? "error" : "done") : sessionRunning ? "running" : "cancelled",
    };
  });

  const handleCopy = () => {
    void copyText(content).then((ok) => {
      if (!ok) return;
      setCopied(true);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <article className="msg msg-assistant">
      <div className="msg-main">
        {reasoning ? (
          <ThinkingBlock
            text={reasoning}
            model={thinkingModel}
            active={false}
            expanded={thinkingExpanded}
            onToggle={onToggleThinking}
          />
        ) : null}
        <ActivitySummary
          tools={tools}
          defaultExpanded={stoppedCollapsed ? false : (toolsExpanded && tools.length > 0) || Boolean(revealAll)}
          revealAll={stoppedCollapsed ? false : revealAll}
        />
        {(content.trim().length > 0 || message.interrupted) && (
          <AgentResponse
            content={content}
            interrupted={message.interrupted}
            model={message.model}
            actions={
              <button type="button" className={cx("msg-copy", copied && "is-copied")} onClick={handleCopy} aria-label="Copy message">
                {copied ? <Check size={12} /> : <Copy size={12} />}
                <span>{copied ? "Copied" : "Copy"}</span>
              </button>
            }
          />
        )}
        {message.runStats ? (
          <div className="run-stats" title={runStatsDetail(message.runStats)}>
            <span>{formatRunStats(message.runStats)}</span>
          </div>
        ) : null}
      </div>
    </article>
  );
}
