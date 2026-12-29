import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { CornerDownLeft, FolderOpen, Keyboard, Search, ShieldCheck, X } from "lucide-react";
import type { SessionSummary, UncensoredCodeCommandSpec } from "@uncensoredcode/protocol";
import { isTopEscapeLayer, popEscapeLayer, pushEscapeLayer } from "../lib/escapeStack";
import { basename, relativeTime } from "../lib/format";
import { GUI_COMMANDS, commandCategory, commandUsage, groupCommands, matchCommandTokens } from "../lib/commands";
import { CommandIcon } from "./CommandIcon";
import { cx } from "./ui";

export type PaletteMode = "commands" | "help";

const SHORTCUTS: Array<{ keys: string[]; label: string }> = [
  { keys: ["⌘K", "Ctrl K"], label: "Open the command palette" },
  { keys: ["⌘N", "Ctrl N"], label: "Start a new session" },
  { keys: ["Enter"], label: "Send a message or run a slash command" },
  { keys: ["Shift", "Enter"], label: "Add a new line in the composer" },
  { keys: ["↑", "↓"], label: "Move through palette results and prompt history" },
  { keys: ["Tab"], label: "Complete the highlighted slash command" },
  { keys: ["Esc"], label: "Dismiss the palette, menus, or overlays" },
];

export interface CommandPaletteProps {
  open: boolean;
  mode: PaletteMode;
  sessions: SessionSummary[];
  onClose: () => void;
  onChooseCommand: (spec: UncensoredCodeCommandSpec) => void;
  onChooseSession: (id: string) => void;
  onOpenHelp: () => void;
}

export function CommandPalette({ open, mode, sessions, onClose, onChooseCommand, onChooseSession, onOpenHelp }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<symbol>(Symbol("palette"));
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    const layer = layerRef.current;
    pushEscapeLayer(layer);
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && isTopEscapeLayer(layer)) {
        event.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      popEscapeLayer(layer);
      window.clearTimeout(timer);
    };
  }, [open, mode]);

  const needle = query.trim().toLowerCase();

  const matchedCommands = useMemo(() => GUI_COMMANDS.filter((spec) => matchCommandTokens(spec, query)), [query]);
  const groups = useMemo(() => groupCommands(matchedCommands), [matchedCommands]);
  const flatCommands = useMemo(() => groups.flatMap((group) => group.commands), [groups]);

  const matchedSessions = useMemo(() => {
    if (mode !== "commands") return [];
    if (!needle) return sessions.slice(0, 6);
    return sessions
      .filter((session) => {
        const haystack = `${session.title} ${session.workspace} ${session.modelId}`.toLowerCase();
        return haystack.includes(needle);
      })
      .slice(0, 8);
  }, [mode, needle, sessions]);

  const total = flatCommands.length + matchedSessions.length;
  const safeIndex = total === 0 ? 0 : Math.min(activeIndex, total - 1);
  const sessionsFirst = mode === "commands" && !needle && matchedSessions.length > 0;

  useEffect(() => {
    setActiveIndex(0);
  }, [query, mode]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const node = listRef.current.querySelector<HTMLElement>(`[data-index="${safeIndex}"]`);
    node?.scrollIntoView({ block: "nearest" });
  }, [safeIndex, open]);

  if (!open) return null;

  const choose = (index: number) => {
    if (sessionsFirst) {
      if (index < matchedSessions.length) {
        onChooseSession(matchedSessions[index].id);
        return;
      }
      const spec = flatCommands[index - matchedSessions.length];
      if (spec) onChooseCommand(spec);
      return;
    }
    if (index < flatCommands.length) {
      onChooseCommand(flatCommands[index]);
      return;
    }
    const session = matchedSessions[index - flatCommands.length];
    if (session) onChooseSession(session.id);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (total > 0) setActiveIndex((safeIndex + 1) % total);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (total > 0) setActiveIndex((safeIndex - 1 + total) % total);
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      if (total > 0) setActiveIndex((safeIndex + (event.shiftKey ? -1 + total : 1)) % total);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (total > 0) choose(safeIndex);
    }
  };

  let cursor = 0;
  const showSessions = mode === "commands" && matchedSessions.length > 0;
  const helpMode = mode === "help";

  const renderSessionsSection = () => {
    if (!showSessions) return null;
    return (
      <section className="palette-section">
        <div className="palette-section-head">
          <span className="palette-section-label">Conversations</span>
          <span className="palette-section-desc">{needle ? "Matching sessions" : "Recently updated sessions"}</span>
        </div>
        {matchedSessions.map((session) => {
          const index = cursor++;
          const active = index === safeIndex;
          return (
            <button
              key={session.id}
              type="button"
              data-index={index}
              className={cx("palette-row", active && "is-active")}
              onMouseMove={() => setActiveIndex(index)}
              onClick={() => choose(index)}
            >
              <span className="palette-row-icon">
                <FolderOpen size={15} aria-hidden="true" />
              </span>
              <span className="palette-row-main">
                <span className="palette-row-title">
                  <span className="palette-row-name palette-row-session">{session.title || "Untitled session"}</span>
                  <span className="palette-row-args">{session.mode}</span>
                </span>
                <span className="palette-row-summary">
                  {basename(session.workspace) || session.workspace}
                  {session.modelId ? ` · ${session.modelId}` : ""}
                </span>
              </span>
              <span className="palette-row-meta">{relativeTime(session.updatedAt)}</span>
              {active && <CornerDownLeft size={14} className="palette-row-enter" aria-hidden="true" />}
            </button>
          );
        })}
      </section>
    );
  };

  return (
    <div
      className="palette-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={cx("palette", helpMode && "is-help")} role="dialog" aria-modal="true" aria-label={helpMode ? "Command reference" : "Command palette"}>
        <div className="palette-search">
          <Search size={17} aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={helpMode ? "Search commands, arguments, and aliases…" : "Search commands and sessions…"}
            aria-label={helpMode ? "Search command reference" : "Search commands and sessions"}
            spellCheck={false}
            autoComplete="off"
          />
          <button type="button" className="palette-esc" onClick={onClose} aria-label="Close palette">
            <X size={14} aria-hidden="true" />
            <span>Esc</span>
          </button>
        </div>

        <div className="palette-body" ref={listRef}>
          {helpMode && !needle && (
            <div className="palette-help-hero">
              <div className="palette-kicker">
                <ShieldCheck size={13} aria-hidden="true" /> Command reference
              </div>
              <h2>Everything UncensoredCode can do, one slash away.</h2>
              <p>
                Run commands from the composer with <code>/</code>, or press <kbd>⌘K</kbd> anywhere to open the palette. Every entry below is
                wired to the live daemon.
              </p>
            </div>
          )}

          {sessionsFirst && renderSessionsSection()}

          {groups.map((group) => (
            <section key={group.category.id} className="palette-section">
              <div className="palette-section-head">
                <span className="palette-section-label">{group.category.label}</span>
                {helpMode && <span className="palette-section-desc">{group.category.description}</span>}
              </div>
              {group.commands.map((spec) => {
                const index = cursor++;
                const active = index === safeIndex;
                return (
                  <button
                    key={spec.name}
                    type="button"
                    data-index={index}
                    className={cx("palette-row", active && "is-active")}
                    onMouseMove={() => setActiveIndex(index)}
                    onClick={() => choose(index)}
                  >
                    <span className="palette-row-icon">
                      <CommandIcon name={spec.name} size={15} />
                    </span>
                    <span className="palette-row-main">
                      <span className="palette-row-title">
                        <span className="palette-row-name">/{spec.name}</span>
                        {spec.args && <span className="palette-row-args">{spec.args}</span>}
                        {spec.aliases.length > 0 && (
                          <span className="palette-row-aliases">
                            {spec.aliases.map((alias) => (
                              <span key={alias}>/{alias}</span>
                            ))}
                          </span>
                        )}
                      </span>
                      <span className="palette-row-summary">{spec.summary}</span>
                    </span>
                    <span className="palette-row-meta">{commandCategory(spec.category).label}</span>
                    {active && <CornerDownLeft size={14} className="palette-row-enter" aria-hidden="true" />}
                  </button>
                );
              })}
            </section>
          ))}

          {!sessionsFirst && renderSessionsSection()}

          {total === 0 && (
            <div className="palette-empty">
              <div className="palette-empty-title">No matches for “{query.trim()}”</div>
              <div className="palette-empty-text">Try a command name like “connect”, “plan”, or “compact”, or a session title.</div>
            </div>
          )}

          {helpMode && !needle && (
            <section className="palette-section palette-shortcuts">
              <div className="palette-section-head">
                <span className="palette-section-label">
                  <Keyboard size={13} aria-hidden="true" /> Keyboard shortcuts
                </span>
              </div>
              <div className="palette-shortcut-grid">
                {SHORTCUTS.map((item) => (
                  <div key={item.label} className="palette-shortcut">
                    <span className="palette-shortcut-keys">
                      {item.keys.map((key) => (
                        <kbd key={key}>{key}</kbd>
                      ))}
                    </span>
                    <span className="palette-shortcut-label">{item.label}</span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        <div className="palette-foot">
          <span className="palette-foot-hint">
            <kbd>↑</kbd>
            <kbd>↓</kbd> navigate
          </span>
          <span className="palette-foot-hint">
            <kbd>Enter</kbd> {helpMode ? "run" : "select"}
          </span>
          <span className="palette-foot-hint">
            <kbd>Esc</kbd> close
          </span>
          <span className="palette-foot-spacer" />
          {helpMode ? (
            <span className="palette-foot-note">{GUI_COMMANDS.length} commands · {commandUsage(GUI_COMMANDS[0])} starts provider setup</span>
          ) : (
            <button type="button" className="palette-foot-link" onClick={onOpenHelp}>
              Command reference
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default CommandPalette;
