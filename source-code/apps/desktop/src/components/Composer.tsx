import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, RefObject } from "react";
import { ArrowUp, ClipboardList, Command, CornerDownLeft, Hammer, ImagePlus, Plug, Plus, Square, Users, X } from "lucide-react";
import { MAX_MESSAGE_IMAGES, messageImageDataUrl, type MessageImage, type Mode, type ModelInfo, type ModelListResult, type PlanUsageSummary, type ProviderSummary, type ThinkingLevel, type ThinkingSupport } from "@uncensoredcode/protocol";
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
import { readImageFiles } from "../lib/images";
import { ModelPicker } from "./ModelPicker";
import { PlanUsageBadge } from "./PlanUsageBadge";
import { ThinkingPicker } from "./ThinkingPicker";
import { Segmented, Spinner, cx } from "./ui";
import type { SegmentedOption } from "./ui";

const MODE_OPTIONS: SegmentedOption<Mode>[] = [
  { value: "build", label: "Build", icon: <Hammer size={13} aria-hidden="true" />, title: "Build: implement changes with full access" },
  { value: "plan", label: "Plan", icon: <ClipboardList size={13} aria-hidden="true" />, title: "Plan: research and propose a plan first" },
  { value: "swarm", label: "Swarm", icon: <Users size={13} aria-hidden="true" />, title: "Swarm: parallel workers on isolated branches" },
];

export interface ComposerProps {
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: (text: string, images?: MessageImage[]) => Promise<boolean>;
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
  inputRef,
}: ComposerProps) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(true);
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);
  const [images, setImages] = useState<MessageImage[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [readingImages, setReadingImages] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imagesRef = useRef<MessageImage[]>([]);
  const readingRef = useRef(false);
  const attachGenerationRef = useRef(0);
  const updateImages = (updater: (previous: MessageImage[]) => MessageImage[]) => {
    const next = updater(imagesRef.current);
    imagesRef.current = next;
    setImages(next);
  };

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

  useEffect(() => {
    if (!addMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(event.target as Node)) setAddMenuOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setAddMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [addMenuOpen]);

  const selectedModel = useMemo(() => {
    if (!selectedProviderId || !selectedModelId) return undefined;
    return modelInfo[selectedProviderId]?.models.find((model) => model.id === selectedModelId);
  }, [modelInfo, selectedProviderId, selectedModelId]);
  const visionCapable = selectedModel?.capabilities.vision === true;

  const handleFiles = async (files: File[]) => {
    if (files.length === 0 || readingRef.current) return;
    readingRef.current = true;
    setReadingImages(true);
    const generation = attachGenerationRef.current;
    try {
      const { images: next, errors } = await readImageFiles(files, imagesRef.current.length);
      if (generation !== attachGenerationRef.current) return;
      if (next.length > 0) updateImages((prev) => [...prev, ...next].slice(0, MAX_MESSAGE_IMAGES));
      setAttachmentError(errors.length > 0 ? errors.join(" ") : null);
    } finally {
      readingRef.current = false;
      setReadingImages(false);
    }
  };

  const removeImage = (id: string) => {
    updateImages((prev) => prev.filter((image) => image.id !== id));
    setAttachmentError(null);
  };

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

  const swarmImages = images.length > 0 && mode === "swarm";
  const visionBlocked = images.length > 0 && !visionCapable;
  const attachmentWarning = swarmImages
    ? "Images aren't available in Swarm mode. Switch to Build or Plan to send them."
    : visionBlocked
      ? "Selected model can't read images. Choose a vision-capable model to send."
      : null;
  const hasContent = trimmed.length > 0 || images.length > 0;

  const submit = async () => {
    const text = draft.trim();
    const attached = images;
    if (!text && attached.length === 0) return;
    if (text.startsWith("/")) {
      const parsed = parseGuiCommand(text);
      if (parsed) {
        await executeCommand(parsed.spec, parsed.args);
        return;
      }
    }
    if (readingImages || !hasProviders || !workspaceReady) return;
    if (busy && !canQueue) return;
    if (attached.length > 0 && (mode === "swarm" || !visionCapable)) return;
    const ok = await onSend(text, attached.length > 0 ? attached : undefined);
    if (ok) {
      remember(text || (attached.length > 0 ? "Shared image" : ""));
      onDraftChange("");
      attachGenerationRef.current += 1;
      updateImages(() => []);
      setAttachmentError(null);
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

  const sendDisabled =
    !hasContent ||
    readingImages ||
    (images.length > 0 && (visionBlocked || swarmImages)) ||
    (exactKnown ? false : (busy && !canQueue) || !hasProviders || !workspaceReady);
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

        {images.length > 0 && (
          <div className="composer-attachments" role="group" aria-label="Attached images">
            {images.map((image) => (
              <div key={image.id} className="composer-attachment">
                <img className="composer-attachment-thumb" src={messageImageDataUrl(image)} alt={image.name} />
                <span className="composer-attachment-name" title={image.name}>
                  {image.name}
                </span>
                <button
                  type="button"
                  className="composer-attachment-remove"
                  onClick={() => removeImage(image.id)}
                  aria-label={`Remove ${image.name}`}
                >
                  <X size={11} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}
        {attachmentError && (
          <div className="composer-attachment-note is-error" role="alert">
            {attachmentError}
          </div>
        )}
        {attachmentWarning && (
          <div className="composer-attachment-note is-warning" role="alert">
            {attachmentWarning}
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
            <div className="composer-add" ref={addMenuRef}>
              <button
                type="button"
                className={cx("composer-add-btn", addMenuOpen && "is-open")}
                onClick={() => setAddMenuOpen((value) => !value)}
                aria-label="Add to message"
                aria-haspopup="menu"
                aria-expanded={addMenuOpen}
                title="Add to message"
              >
                <Plus size={16} aria-hidden="true" />
              </button>
              {addMenuOpen && (
                <div className="composer-add-menu" role="menu" aria-label="Add to message">
                  <button
                    type="button"
                    role="menuitem"
                    className="composer-add-item"
                    disabled={mode === "swarm" || readingImages}
                    onClick={() => {
                      setAddMenuOpen(false);
                      fileInputRef.current?.click();
                    }}
                  >
                    <ImagePlus size={16} aria-hidden="true" />
                    <span>
                      <strong>Upload images</strong>
                      <small>{mode === "swarm" ? "Not available in Swarm mode" : "PNG, JPG, WebP, or GIF up to 5 MB"}</small>
                    </span>
                  </button>
                </div>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                multiple
                className="composer-file-input"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(event) => {
                  const input = event.currentTarget;
                  const files = input.files ? Array.from(input.files) : [];
                  input.value = "";
                  void handleFiles(files);
                }}
              />
            </div>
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
                  hasContent
                    ? canQueue
                      ? "Queue message for the next turn"
                      : mode === "swarm" && !exactKnown
                        ? "Start swarm"
                        : "Send message"
                    : "Write a message or attach an image"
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
