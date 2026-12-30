import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, RefObject } from "react";
import { ArrowUp, ClipboardList, Command, CornerDownLeft, Hammer, Plug, ShieldCheck, Square, Users, Zap } from "lucide-react";
import type { Mode, ModelInfo, ModelListResult, PlanUsageSummary, ProviderSummary, SessionAccess, ThinkingLevel, ThinkingSupport } from "@uncensoredcode/protocol";
import {
  GUI_COMMANDS,
  commandCategory,
  findGuiCommand,
  groupCommands,
  insertTextFor,
  matchCommandsForQuery,
  parseGuiCommand,
} from "../lib/commands";
import type { UncensoredCodeCommandSpec } from "../lib/commands";
import { CommandIcon } from "./CommandIcon";
import { ModelPicker } from "./ModelPicker";
import { PlanUsageBadge } from "./PlanUsageBadge";
import { ThinkingPicker } from "./ThinkingPicker";
import { Segmented, Spinner, cx } from "./ui";
import type { SegmentedOption } from "./ui";

const MODE_OPTIONS: SegmentedOption<Mode>[] = [
  { value: "build", label: "Build", icon: <Hammer size={13} aria-hidden="true" />, title: "Build: edit files with approvals" },
  { value: "plan", label: "Plan", icon: <ClipboardList size={13} aria-hidden="true" />, title: "Plan: research and propose a plan first" },
  { value: "swarm", label: "Swarm", icon: <Users size={13} aria-hidden="true" />, title: "Swarm: parallel workers on isolated branches" },
];

export interface ComposerProps {
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: (text: string) => Promise<boolean>;
  onCommand: (spec: UncensoredCodeCommandSpec, args: string) => Promise<boolean>;
  onStop: () => void;
  running: boolean;
  waiting: boolean;
  sending: boolean;
  compacting: boolean;
  hasProviders: boolean;
  workspaceReady?: boolean;
  canQueue: boolean;
  providers: ProviderSummary[];
  usage: PlanUsageSummary[];
  modelInfo: Record<string, ModelListResult>;
  selectedProviderId?: string | null;
  selectedModelId?: string | null;
  onSelectModel: (providerId: string, modelId: string) => void;
  onSelectLockedModel?: (providerId: string, model: ModelInfo) => void;
  thinkingLevel: ThinkingLevel;
  onThinkingChange: (level: ThinkingLevel) => void;
  thinkingSupport: ThinkingSupport;
  thinkingChecking?: boolean;
  onManageProviders: () => void;
  modelPickerRequest: { nonce: number; query: string };
  onAddProvider: () => void;
  access: SessionAccess;
  onOpenAccess: () => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}

export function Composer({
  mode,
  onModeChange,
  draft,
  onDraftChange,
  onSend,
  onCommand,
  onStop,
  running,
  waiting,
  sending,
  compacting,
  hasProviders,
  workspaceReady = true,
  canQueue,
  providers,
  usage,
  modelInfo,
  selectedProviderId,
  selectedModelId,
  onSelectModel,
  onSelectLockedModel,
  thinkingLevel,
  onThinkingChange,
  thinkingSupport,
  thinkingChecking = false,
  onManageProviders,
  modelPickerRequest,
  onAddProvider,
  access,
  onOpenAccess,
  inputRef,
}: ComposerProps) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(true);
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);

  const setRefs = (node: HTMLTextAreaElement | null) => {
    localRef.current = node;
    if (inputRef) inputRef.current = node;
  };

  const trimmedStart = draft.replace(/^\s+/, "");
  const singleLine = !trimmedStart.includes("\n");
  const isSlash = trimmedStart.startsWith("/") && singleLine;
  const slashQuery = isSlash ? trimmedStart.slice(1).split(/\s/)[0].toLowerCase() : "";
  const paletteActive = isSlash && paletteOpen && !trimmedStart.includes(" ");
  const matches = useMemo(() => (isSlash ? matchCommandsForQuery(GUI_COMMANDS, slashQuery) : []), [isSlash, slashQuery]);
  const groups = useMemo(() => groupCommands(matches), [matches]);
  const flatMatches = useMemo(() => groups.flatMap((group) => group.commands), [groups]);
  const safeIndex = flatMatches.length === 0 ? 0 : Math.min(paletteIndex, flatMatches.length - 1);
  const exactParsed = parseGuiCommand(draft);
  const exactKnown = Boolean(exactParsed);
  const trimmed = draft.trim();
  const busy = running || waiting || sending || compacting;

  useLayoutEffect(() => {
    const node = localRef.current;
    if (!node) return;
    node.style.height = "auto";
    const next = Math.min(Math.max(node.scrollHeight, 28), 240);
    node.style.height = `${next}px`;
  }, [draft]);

  useEffect(() => {
    setPaletteIndex(0);
  }, [slashQuery]);

  const focusEnd = () => {
    window.requestAnimationFrame(() => {
      const node = localRef.current;
      if (!node) return;
      node.focus();
      const end = node.value.length;
      node.setSelectionRange(end, end);
    });
  };

  const remember = (line: string) => {
    setHistory((prev) => [line, ...prev.filter((item) => item !== line)].slice(0, 40));
    setHistoryIndex(null);
  };

  const executeCommand = async (spec: UncensoredCodeCommandSpec, args: string): Promise<boolean> => {
    const handled = await onCommand(spec, args);
    if (!handled) return false;
    remember(`/${spec.name}${args ? ` ${args}` : ""}`);
    onDraftChange("");
    setPaletteOpen(true);
    return true;
  };

  const applyPaletteItem = (spec: UncensoredCodeCommandSpec, execute: boolean) => {
    if (execute || !spec.takesArgs) {
      setPaletteOpen(false);
      void executeCommand(spec, "");
      return;
    }
    onDraftChange(insertTextFor(spec));
    setPaletteOpen(false);
    setHistoryIndex(null);
    focusEnd();
  };

  const submit = async () => {
    const text = draft.trim();
    if (!text) return;
    if (text.startsWith("/")) {
      const parsed = parseGuiCommand(text);
      if (parsed) {
        await executeCommand(parsed.spec, parsed.args);
        return;
      }
    }
    if (!hasProviders || !workspaceReady) return;
    if (busy && !canQueue) return;
    const ok = await onSend(text);
    if (ok) {
      remember(text);
      onDraftChange("");
      setPaletteOpen(true);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (paletteActive && flatMatches.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setPaletteIndex((safeIndex + 1) % flatMatches.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setPaletteIndex((safeIndex - 1 + flatMatches.length) % flatMatches.length);
        return;
      }
      if (event.key === "Tab") {
        event.preventDefault();
        applyPaletteItem(flatMatches[safeIndex], false);
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        const exact = slashQuery ? findGuiCommand(slashQuery) : undefined;
        const exactTyped = exact && (exact.name === slashQuery || exact.aliases.includes(slashQuery)) ? exact : undefined;
        if (exactTyped) {
          setPaletteOpen(false);
          void executeCommand(exactTyped, "");
          return;
        }
        const item = flatMatches[safeIndex];
        applyPaletteItem(item, !item.takesArgs);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setPaletteOpen(false);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
      return;
    }
    if (event.key === "ArrowUp" && !draft && history.length > 0) {
      event.preventDefault();
      const nextIndex = historyIndex === null ? 0 : Math.min(history.length - 1, historyIndex + 1);
      setHistoryIndex(nextIndex);
      onDraftChange(history[nextIndex]);
      return;
    }
    if (event.key === "ArrowDown" && historyIndex !== null) {
      event.preventDefault();
      if (historyIndex <= 0) {
        setHistoryIndex(null);
        onDraftChange("");
      } else {
        const nextIndex = historyIndex - 1;
        setHistoryIndex(nextIndex);
        onDraftChange(history[nextIndex]);
      }
    }
  };

  const placeholder = !hasProviders
    ? "Connect a provider, or type /connect to get started…"
    : !workspaceReady
      ? "Choose a project folder to get started…"
      : waiting
        ? "UncensoredCode is waiting for your approval above…"
        : compacting
          ? "Compacting the context…"
          : running && canQueue
            ? "Queue a follow-up message — it runs when this request finishes…"
            : running
              ? "UncensoredCode is working — press Stop to cancel…"
              : mode === "plan"
              ? "Describe the goal — UncensoredCode drafts a plan before touching code…"
              : mode === "swarm"
                ? "Give the swarm a goal to split into parallel tasks…"
                : "Ask UncensoredCode to build, fix, or explain…";

  const sendDisabled = !trimmed || (exactKnown ? false : (busy && !canQueue) || !hasProviders || !workspaceReady);
  const showStop = running || waiting;
  const showSend = !showStop || canQueue;

  let cursor = 0;

  return (
    <div className="composer-wrap">
      <div className={cx("composer", busy && "is-busy", isSlash && "is-slash")}>
        {paletteActive && (
          <div className="slash-menu" role="listbox" aria-label="Slash commands">
            <div className="slash-menu-head">
              <Command size={13} aria-hidden="true" />
              <span className="slash-menu-title">Commands</span>
              <span className="slash-menu-kbd">↑↓ browse · Tab complete · Enter run · Esc close</span>
            </div>
            {flatMatches.length > 0 ? (
              <div className="slash-menu-list">
                {groups.map((group) => (
                  <div key={group.category.id} className="slash-group">
                    <div className="slash-group-label">{group.category.label}</div>
                    {group.commands.map((spec) => {
                      const index = cursor++;
                      const active = index === safeIndex;
                      return (
                        <button
                          key={spec.name}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={cx("slash-item", active && "is-active")}
                          onMouseEnter={() => setPaletteIndex(index)}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => applyPaletteItem(spec, false)}
                        >
                          <span className="slash-item-icon">
                            <CommandIcon name={spec.name} size={15} />
                          </span>
                          <span className="slash-item-name">/{spec.name}</span>
                          {spec.args && <span className="slash-item-arg">{spec.args}</span>}
                          <span className="slash-item-desc">{spec.summary}</span>
                          <span className="slash-item-cat">{commandCategory(spec.category).label}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            ) : (
              <div className="slash-empty">No matching command. Press Enter to send it as a normal message, or Esc to dismiss.</div>
            )}
          </div>
        )}

        {!hasProviders && (
          <div className="composer-blocked">
            <span className="composer-blocked-icon">
              <Plug size={15} aria-hidden="true" />
            </span>
            <span>No model provider is connected yet. Add one, or run /connect, to start your first session.</span>
            <button type="button" className="btn btn-primary btn-sm" onClick={onAddProvider}>
              Add provider
            </button>
          </div>
        )}

        <textarea
          ref={setRefs}
          className="composer-input"
          value={draft}
          onChange={(event) => {
            onDraftChange(event.target.value);
            if (event.target.value.replace(/^\s+/, "").startsWith("/")) setPaletteOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          rows={1}
          spellCheck
          aria-label="Message UncensoredCode"
        />

        <div className="composer-foot">
          <div className="composer-foot-left">
            <button
              type="button"
              className={cx("access-chip", access === "full" && "is-full")}
              onClick={onOpenAccess}
              aria-label={`Session access: ${access === "full" ? "Full Access" : "Ask"} — change`}
              title={
                access === "full"
                  ? "Full Access: commands, edits, and writes run without asking in this session. Click to change."
                  : "Ask: edits and commands pause for approval. Click to switch to Full Access or review session grants."
              }
            >
              {access === "full" ? <Zap size={13} aria-hidden="true" /> : <ShieldCheck size={13} aria-hidden="true" />}
              <span>{access === "full" ? "Full Access" : "Ask"}</span>
            </button>
            <Segmented value={mode} options={MODE_OPTIONS} onChange={onModeChange} ariaLabel="Session mode" size="sm" />
            <ModelPicker
              providers={providers}
              modelInfo={modelInfo}
              selectedProviderId={selectedProviderId}
              selectedModelId={selectedModelId}
              onSelectModel={onSelectModel}
              onSelectLockedModel={onSelectLockedModel}
              onManageProviders={onManageProviders}
              pickerRequest={modelPickerRequest}
            />
            <ThinkingPicker value={thinkingLevel} onChange={onThinkingChange} support={thinkingSupport} checking={thinkingChecking} />
            <PlanUsageBadge providers={providers} usage={usage} selectedProviderId={selectedProviderId} />
          </div>
          <div className="composer-foot-right">
            {showStop && (
              <button
                type="button"
                className="composer-stop"
                onClick={onStop}
                disabled={sending && !running}
                aria-label="Stop the current run"
                title="Stop the current run"
              >
                {sending && !running ? <Spinner size={15} /> : <Square size={13} fill="currentColor" aria-hidden="true" />}
                <span>Stop</span>
              </button>
            )}
            {showSend && (
              <button
                type="button"
                className="composer-send"
                onClick={() => void submit()}
                disabled={sendDisabled}
                aria-label={canQueue ? "Queue message" : mode === "swarm" ? "Start swarm" : "Send message"}
                title={
                  trimmed
                    ? canQueue
                      ? "Queue message for the next turn"
                      : mode === "swarm" && !exactKnown
                        ? "Start swarm"
                        : "Send message"
                    : "Write a message first"
                }
              >
                {sending && !canQueue ? <Spinner size={16} /> : exactKnown ? <CornerDownLeft size={16} aria-hidden="true" /> : <ArrowUp size={18} aria-hidden="true" />}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default Composer;
