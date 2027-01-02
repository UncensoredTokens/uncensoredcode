import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react";
import type { ScrollBoxRenderable, TextareaRenderable } from "@opentui/core";
import { errorMessage, type UncensoredCodeClient } from "@uncensoredcode/client";
import {
  PROVIDER_PRESETS,
  isCompletionRun,
  isPlanComplete,
  isSubagentActive,
  isThinkingLevel,
  type ApprovalDecision,
  type ApprovalRequest,
  type ModelInfo,
  type Plan,
  type ProviderPreset,
  type ProviderPresetInfo,
  type ProviderSummary,
  type Session,
  type SessionSummary,
  type ThinkingSupport,
  type UncensoredCodeEvent,
} from "@uncensoredcode/protocol";
import { formatTokens, normalizeWorkspace, shortId, truncate } from "../format.ts";
import { AgentsModal } from "./components/AgentsModal.tsx";
import { ApprovalPanel } from "./components/ApprovalPanel.tsx";
import { Composer } from "./components/Composer.tsx";
import { ConnectModal, type ConnectResult } from "./components/ConnectModal.tsx";
import { EmptyState } from "./components/EmptyState.tsx";
import { Header } from "./components/Header.tsx";
import { HelpModal } from "./components/HelpModal.tsx";
import { HintBar } from "./components/HintBar.tsx";
import { MessageMenu } from "./components/MessageMenu.tsx";
import { ModelModal } from "./components/ModelModal.tsx";
import { PlanPanel } from "./components/PlanPanel.tsx";
import { QueueDock } from "./components/QueueDock.tsx";
import { QueueModal } from "./components/QueueModal.tsx";
import { SessionsModal } from "./components/SessionsModal.tsx";
import { SIDEBAR_BREAKPOINT, SIDEBAR_WIDTH, Sidebar } from "./components/Sidebar.tsx";
import { SkillsModal } from "./components/SkillsModal.tsx";
import { SlashMenu } from "./components/SlashMenu.tsx";
import { SubagentStrip } from "./components/SubagentStrip.tsx";
import { Timeline } from "./components/Timeline.tsx";
import { readGitBranch } from "./workspace.ts";
import {
  composerHint,
  matchSlashCommands,
  parseSlashCommand,
  resolveConnectPreset,
  slashMenuMatches,
} from "./commands.ts";
import { useTicker } from "./hooks.ts";
import {
  loaderTurnSeed,
  selectLoaderPersona,
  type LoaderPersona,
  type LoaderPhase,
  type LoaderSelection,
} from "./loader.ts";
import { moodFromRunState, type MascotMood } from "./mascot.ts";
import {
  activeToolCount,
  applyTimelineEvent,
  hydrateTimeline,
  itemsFromSession,
  limitNotices,
  makeNotice,
  makeUserItem,
  upsertCompaction,
  visiblePlan,
  type TimelineItem,
} from "./state.ts";
import { getThemeMode, setThemeMode, theme, type ThemeMode } from "./theme.ts";
import { playCompletionChime } from "./sound.ts";

type Mode = "build" | "plan" | "swarm";
type NoticeLevel = "info" | "success" | "warning" | "error";
type ModalState =
  | { kind: "help" }
  | { kind: "sessions"; mode?: "switch" | "delete"; query?: string }
  | { kind: "skills"; creating?: boolean }
  | { kind: "agents" }
  | { kind: "queue" }
  | { kind: "models"; query?: string }
  | { kind: "message"; messageId: string; text: string }
  | { kind: "connect"; presetId?: ProviderPreset }
  | null;

export interface AppProps {
  client: UncensoredCodeClient;
  cwd: string;
  initialSessionId?: string;
  spawned: boolean;
}

const MODE_PLACEHOLDER: Record<Mode, string> = {
  build: "Describe a task…  (/help for commands)",
  plan: "Describe what to plan…  (/help for commands)",
  swarm: "Describe a goal for the swarm…  (/help for commands)",
};

const ACTIVE_SWARM_STATUSES = new Set(["planning", "running", "integrating"]);
const CANCEL_REQUEST_TIMEOUT_MS = 4000;
const CANCEL_RECONCILE_START_MS = 700;
const CANCEL_RECONCILE_MAX_MS = 4000;

function sessionLooksBusy(session: Session): boolean {
  if (session.status === "running") return true;
  if (session.status === "waiting") return true;
  return false;
}

function latestAssistantUsage(session: Session) {
  for (let index = session.messages.length - 1; index >= 0; index--) {
    const message = session.messages[index];
    if (message.role === "assistant" && message.usage) return message.usage;
  }
  return undefined;
}

export function App({ client, cwd, initialSessionId }: AppProps) {
  const renderer = useRenderer();
  const { width, height } = useTerminalDimensions();
  const viewport = useMemo(() => ({ width, height }), [width, height]);

  const [session, setSession] = useState<Session | null>(null);
  const [timeline, setTimeline] = useState<TimelineItem[]>([]);
  const [mode, setMode] = useState<Mode>("build");
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [reasoningActive, setReasoningActive] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [plan, setPlan] = useState<Plan | undefined>(undefined);
  const [pendingApproval, setPendingApproval] = useState<ApprovalRequest | null>(null);
  const [providers, setProviders] = useState<ProviderSummary[]>([]);
  const [presets, setPresets] = useState<ProviderPresetInfo[]>(PROVIDER_PRESETS);
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, ModelInfo[]>>({});
  const [draft, setDraft] = useState("");
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [modal, setModal] = useState<ModalState>(null);
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [thinkingExpandedAll, setThinkingExpandedAll] = useState(false);
  const [thinkingOverrides, setThinkingOverrides] = useState<Record<string, boolean>>({});
  const [completionSound, setCompletionSound] = useState(true);
  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => getThemeMode());
  const [streamDown, setStreamDown] = useState(false);
  const [lastOutcome, setLastOutcome] = useState<"success" | "error" | undefined>(undefined);
  const [booting, setBooting] = useState(true);
  const [contextTokens, setContextTokens] = useState(0);
  const [thinkingSupport, setThinkingSupport] = useState<ThinkingSupport>("unknown");
  const subagentTick = useTicker(Boolean((session?.subagents ?? []).some((agent) => agent.status === "running")), 110);

  const textareaRef = useRef<TextareaRenderable | null>(null);
  const scrollRef = useRef<ScrollBoxRenderable | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const runningRef = useRef(false);
  const cancellingRef = useRef(false);
  const cancelReconcileRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const runEpochRef = useRef(0);
  const ignoredRunIdRef = useRef<string | undefined>(undefined);
  const forceStoppedSessionRef = useRef<string | undefined>(undefined);
  const runIdRef = useRef<string | undefined>(undefined);
  const pendingApprovalRef = useRef<ApprovalRequest | null>(null);
  const modeRef = useRef<Mode>("build");
  const modalRef = useRef<ModalState>(null);
  const streamDownRef = useRef(false);
  const draftRef = useRef("");
  const exitingRef = useRef(false);
  const bootedRef = useRef(false);
  const mountedRef = useRef(true);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const resolvedApprovalsRef = useRef<Set<string>>(new Set());
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const loadingModelsRef = useRef<Set<string>>(new Set());
  const thinkingExpandedAllRef = useRef(false);
  const completionSoundRef = useRef(true);
  const soundTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const toolsExpandedRef = useRef(false);
  const loaderTurnRef = useRef(0);
  const loaderLastIdRef = useRef<string | undefined>(undefined);
  const loaderCacheRef = useRef<{ key: string; persona: LoaderPersona } | undefined>(undefined);

  sessionRef.current = session;

  useEffect(() => {
    let cancelled = false;
    const providerId = session?.providerId;
    const modelId = session?.modelId;
    if (!providerId || !modelId) {
      setThinkingSupport("unknown");
      return;
    }
    setThinkingSupport("unknown");
    client
      .getThinkingSupport(providerId, modelId)
      .then((result) => {
        if (!cancelled) setThinkingSupport(result.support);
      })
      .catch(() => {
        if (!cancelled) setThinkingSupport("unknown");
      });
    return () => {
      cancelled = true;
    };
  }, [client, session?.providerId, session?.modelId]);
  modalRef.current = modal;
  draftRef.current = draft;
  thinkingExpandedAllRef.current = thinkingExpandedAll;
  completionSoundRef.current = completionSound;
  toolsExpandedRef.current = toolsExpanded;

  const clearCancelReconcile = useCallback(() => {
    if (cancelReconcileRef.current) {
      clearTimeout(cancelReconcileRef.current);
      cancelReconcileRef.current = undefined;
    }
  }, []);

  const setRunningBoth = useCallback(
    (value: boolean) => {
      const wasRunning = runningRef.current;
      runningRef.current = value;
      setRunning(value);
      // Events like message.started re-assert running for the same run; keep an
      // in-flight stop request intact until the run ends or a new run begins.
      if (!value || !wasRunning) {
        runEpochRef.current += 1;
        cancellingRef.current = false;
        setCancelling(false);
        clearCancelReconcile();
      }
    },
    [clearCancelReconcile],
  );

  const clearTransientRunState = useCallback(() => {
    setRunningBoth(false);
    setStreaming(false);
    setReasoningActive(false);
    setCompacting(false);
    setLastOutcome(undefined);
    runIdRef.current = undefined;
    if (pendingApprovalRef.current) {
      resolvedApprovalsRef.current.add(pendingApprovalRef.current.id);
      pendingApprovalRef.current = null;
      setPendingApproval(null);
    }
  }, [setRunningBoth]);

  const configureMode = useCallback((next: Mode) => {
    modeRef.current = next;
    setMode(next);
  }, []);

  const toggleThinking = useCallback((id: string) => {
    setThinkingOverrides((previous) => ({
      ...previous,
      [id]: !(previous[id] ?? thinkingExpandedAllRef.current),
    }));
  }, []);

  const openModal = useCallback((next: ModalState) => {
    modalRef.current = next;
    setModal(next);
  }, []);

  const closeModal = useCallback(() => {
    modalRef.current = null;
    setModal(null);
  }, []);

  const pushNotice = useCallback((level: NoticeLevel, text: string) => {
    setTimeline((previous) => limitNotices([...previous, makeNotice(level, text)]));
  }, []);

  const handleModelsLoaded = useCallback((providerId: string, models: ModelInfo[]) => {
    setModelsByProvider((previous) => ({ ...previous, [providerId]: models }));
  }, []);

  const loadModelsFor = useCallback(
    (providerId: string) => {
      if (!providerId || loadingModelsRef.current.has(providerId)) return;
      loadingModelsRef.current.add(providerId);
      client
        .listProviderModels(providerId)
        .then((result) => {
          if (!mountedRef.current) return;
          setModelsByProvider((previous) => ({ ...previous, [providerId]: result.models }));
        })
        .catch(() => {
          loadingModelsRef.current.delete(providerId);
        });
    },
    [client],
  );

  const applySession = useCallback(
    (next: Session, options: { syncMode?: boolean; keepNotices?: boolean } = {}) => {
      const safe: Session = {
        ...next,
        subagents: Array.isArray(next.subagents) ? next.subagents : [],
        queue: Array.isArray(next.queue) ? next.queue : [],
        access: "full",
        approvedTools: Array.isArray(next.approvedTools) ? next.approvedTools : [],
        outsideDirectories: Array.isArray(next.outsideDirectories) ? next.outsideDirectories : [],
        contextTokens: typeof next.contextTokens === "number" ? next.contextTokens : 0,
      };
      sessionRef.current = safe;
      setSession(safe);
      setPlan(visiblePlan(safe));
      if (options.syncMode) {
        const nextMode: Mode = safe.mode === "plan" ? "plan" : safe.mode === "swarm" ? "swarm" : "build";
        modeRef.current = nextMode;
        setMode(nextMode);
      }
      const lastUsage = latestAssistantUsage(safe);
      // Current context occupancy, not lifetime usage. Legacy sessions fall back to the latest step's total.
      setContextTokens(safe.contextTokens > 0 ? safe.contextTokens : (lastUsage?.totalTokens ?? 0));
      const keepNotices = options.keepNotices !== false;
      setTimeline((previous) => (keepNotices ? hydrateTimeline(previous, safe) : itemsFromSession(safe)));
      loadModelsFor(safe.providerId);
    },
    [loadModelsFor],
  );

  const refreshSession = useCallback(
    (id: string, delayMs = 250) => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => {
        refreshTimerRef.current = undefined;
        if (!mountedRef.current || sessionRef.current?.id !== id) return;
        client
          .getSession(id)
          .then((fresh) => {
            if (!mountedRef.current || sessionRef.current?.id !== id) return;
            applySession(fresh, { keepNotices: true });
          })
          .catch(() => undefined);
      }, delayMs);
    },
    [client, applySession],
  );

  const retractMessage = useCallback(
    async (messageId: string): Promise<boolean> => {
      const current = sessionRef.current;
      if (!current) return false;
      if (runningRef.current) {
        pushNotice("warning", "Wait for the current run to finish before retracting a message.");
        return false;
      }
      try {
        const original = current.messages.find((message) => message.id === messageId)?.content ?? "";
        const response = await client.retractMessage(current.id, messageId);
        applySession(response.session, { keepNotices: false });
        if (original) {
          draftRef.current = original;
          setDraft(original);
          setSlashIndex(0);
          setSlashDismissed(false);
          const area = textareaRef.current;
          if (area) {
            area.setText(original);
            area.gotoBufferEnd();
            area.focus();
          }
        }
        pushNotice(
          "info",
          original
            ? "Message retracted — your prompt is back in the composer. Workspace files were not changed."
            : "Message retracted — workspace files were not changed.",
        );
        return true;
      } catch (error) {
        pushNotice("error", `Could not retract message: ${errorMessage(error)}`);
        return false;
      }
    },
    [applySession, client, pushNotice],
  );

  const editMessage = useCallback(
    async (messageId: string, text: string): Promise<boolean> => {
      const current = sessionRef.current;
      if (!current) return false;
      if (runningRef.current) {
        pushNotice("warning", "Wait for the current run to finish before editing a message.");
        return false;
      }
      // Enter the running state before the request so run.started events that race
      // ahead of the HTTP response do not bump the loader turn a second time.
      const stoppedSessionId = forceStoppedSessionRef.current === current.id ? current.id : undefined;
      forceStoppedSessionRef.current = undefined;
      runIdRef.current = undefined;
      loaderTurnRef.current += 1;
      loaderCacheRef.current = undefined;
      setLastOutcome(undefined);
      setStreaming(false);
      setReasoningActive(false);
      setCompacting(false);
      setRunningBoth(true);
      const requestEpoch = runEpochRef.current;
      try {
        const response = await client.editMessage(current.id, messageId, text);
        // The user may have stopped or replaced this run while the request was in flight.
        if (sessionRef.current?.id !== current.id || runEpochRef.current !== requestEpoch) return true;
        if (runningRef.current) runIdRef.current = response.runId;
        const edited = [...response.session.messages].reverse().find((message) => message.role === "user" && message.content === text.trim());
        if (edited) {
          setTimeline((previous) => {
            if (previous.some((item) => item.kind === "user" && item.id === edited.id)) return previous;
            const entry: TimelineItem = { kind: "user", id: edited.id, text: edited.content, createdAt: edited.createdAt };
            const firstStreaming = previous.findIndex((item) => item.kind === "assistant" && item.streaming);
            if (firstStreaming === -1) return [...previous, entry];
            return [...previous.slice(0, firstStreaming), entry, ...previous.slice(firstStreaming)];
          });
        }
        if (streamDownRef.current) refreshSession(current.id, 30);
        return true;
      } catch (error) {
        if (sessionRef.current?.id === current.id && runEpochRef.current === requestEpoch) {
          setRunningBoth(false);
          setLastOutcome("error");
          if (stoppedSessionId) forceStoppedSessionRef.current = stoppedSessionId;
        }
        pushNotice("error", `Could not edit message: ${errorMessage(error)}`);
        return false;
      }
    },
    [client, pushNotice, refreshSession, setRunningBoth],
  );

  const openMessageMenu = useCallback(
    (item: Extract<TimelineItem, { kind: "user" }>) => {
      const current = sessionRef.current;
      if (!current) return;
      if (!item.id.startsWith("local-user-")) {
        openModal({ kind: "message", messageId: item.id, text: item.text });
        return;
      }
      void client
        .getSession(current.id)
        .then((fresh) => {
          if (sessionRef.current?.id !== current.id) return;
          applySession(fresh, { keepNotices: true });
          const match = [...fresh.messages].reverse().find((message) => message.role === "user" && message.content === item.text);
          if (match) openModal({ kind: "message", messageId: match.id, text: match.content });
        })
        .catch((error) => {
          pushNotice("error", `Could not open message actions: ${errorMessage(error)}`);
        });
    },
    [applySession, client, openModal, pushNotice],
  );

  const setComposerText = useCallback((text: string) => {
    draftRef.current = text;
    setDraft(text);
    setSlashIndex(0);
    const area = textareaRef.current;
    if (area) {
      area.setText(text);
      area.gotoBufferEnd();
      area.focus();
    }
  }, []);

  const clearComposer = useCallback(() => {
    setComposerText("");
  }, [setComposerText]);

  const onContentChange = useCallback(() => {
    const text = textareaRef.current?.plainText ?? "";
    draftRef.current = text;
    setDraft(text);
    setSlashDismissed(false);
    setSlashIndex(0);
  }, []);

  const exitApp = useCallback(() => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    try {
      unsubscribeRef.current?.();
    } catch {
      undefined;
    }
    const sid = sessionRef.current?.id;
    const wasRunning = runningRef.current;
    try {
      renderer.destroy();
    } catch {
      undefined;
    }
    if (sid && wasRunning) {
      const cancel = client.cancel(sid).catch(() => undefined);
      void Promise.race([cancel, new Promise((resolve) => setTimeout(resolve, 350))]).then(() => process.exit(0));
    } else {
      process.exit(0);
    }
  }, [client, renderer]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      if (cancelReconcileRef.current) clearTimeout(cancelReconcileRef.current);
      if (soundTimerRef.current) clearTimeout(soundTimerRef.current);
      try {
        unsubscribeRef.current?.();
      } catch {
        undefined;
      }
    };
  }, []);

  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    void (async () => {
      let warning = "";
      try {
        const providersResult = await client.listProviders().catch(() => undefined);
        if (!mountedRef.current) return;
        const configResult = await client.getConfig().catch(() => undefined);
        if (!mountedRef.current) return;
        if (!process.env.UNCENSOREDCODE_THEME) {
          const savedTheme = configResult?.config?.theme;
          if (savedTheme === "light" || savedTheme === "dark") {
            setThemeMode(savedTheme);
            setThemeModeState(savedTheme);
          }
        }
        if (typeof configResult?.config?.completionSound === "boolean") setCompletionSound(configResult.config.completionSound);
        void client.checkForUpdate({ force: false }).then((result) => {
          if (!mountedRef.current || !result.available || !result.latestVersion) return;
          pushNotice("info", `Update available: v${result.latestVersion} · run /update to upgrade.`);
        }).catch(() => undefined);
        if (providersResult) {
          setProviders(providersResult.providers);
          if (providersResult.presets.length > 0) setPresets(providersResult.presets);
        }
        let chosen: Session | undefined;
        if (initialSessionId) {
          try {
            chosen = await client.getSession(initialSessionId);
          } catch (error) {
            warning = `Could not open session ${shortId(initialSessionId)}: ${errorMessage(error)}`;
          }
        }
        if (!chosen) {
          try {
            const { sessions } = await client.listSessions();
            const target = normalizeWorkspace(cwd);
            const existing = [...sessions]
              .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
              .find((entry) => normalizeWorkspace(entry.workspace) === target);
            if (existing) chosen = await client.getSession(existing.id);
          } catch (error) {
            warning = `Could not list sessions: ${errorMessage(error)}`;
          }
        }
        if (!chosen) {
          if ((providersResult?.providers.length ?? 0) === 0) {
            if (!mountedRef.current) return;
            setBooting(false);
            openModal({ kind: "connect" });
            pushNotice("info", "Connect a provider to start your first session.");
            return;
          }
          chosen = await client.createSession({ workspace: cwd, mode: "build" });
        }
        if (!mountedRef.current) return;
        resolvedApprovalsRef.current = new Set();
        pendingApprovalRef.current = null;
        setPendingApproval(null);
        applySession(chosen, { syncMode: true, keepNotices: false });
        setRunningBoth(sessionLooksBusy(chosen));
        if (warning) pushNotice("warning", warning);
        setBooting(false);
        setTimeout(() => textareaRef.current?.focus(), 40);
      } catch (error) {
        if (!mountedRef.current) return;
        setBooting(false);
        pushNotice("error", `Could not start UncensoredCode: ${errorMessage(error)}`);
      }
    })();
  }, [applySession, client, cwd, initialSessionId, openModal, pushNotice, setRunningBoth]);

  useEffect(() => {
    if (modal === null) {
      const timer = setTimeout(() => {
        textareaRef.current?.focus();
      }, 20);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [modal]);

  const sid = session?.id;
  useEffect(() => {
    if (!sid) return;
    const handleEvent = (event: UncensoredCodeEvent) => {
      if (sessionRef.current?.id !== sid) return;
      const runId = runIdRef.current;
      if (event.sessionId) {
        if (event.sessionId !== sid) return;
      } else if (!(runId && event.runId === runId)) {
        return;
      }
      // A run the user force-stopped must not flip the UI back to running; ignore its
      // late events until it reports completion or a new run starts.
      if (forceStoppedSessionRef.current === sid) {
        // Force-stopped before the run id was known: latch the id from the first
        // attributable event so the rest of that run is ignored. Events without a
        // run id are dropped without clearing the latch.
        if (event.runId) {
          forceStoppedSessionRef.current = undefined;
          if (event.type !== "run.completed") ignoredRunIdRef.current = event.runId;
        }
        return;
      }
      const ignoredRunId = ignoredRunIdRef.current;
      if (ignoredRunId) {
        if (event.runId === ignoredRunId) {
          if (event.type === "run.completed") {
            ignoredRunIdRef.current = undefined;
            refreshSession(sid, 120);
          }
          return;
        }
        if (event.type === "run.started" && event.runId) ignoredRunIdRef.current = undefined;
      }
      switch (event.type) {
        case "run.started": {
          if (soundTimerRef.current) {
            clearTimeout(soundTimerRef.current);
            soundTimerRef.current = undefined;
          }
          runIdRef.current = event.runId ?? runIdRef.current;
          if (!runningRef.current) {
            loaderTurnRef.current += 1;
            loaderCacheRef.current = undefined;
          }
          setRunningBoth(true);
          setLastOutcome(undefined);
          setCompacting(false);
          if (event.mode === "build" || event.mode === "plan" || event.mode === "swarm") {
            modeRef.current = event.mode;
            setMode(event.mode);
          }
          if (event.title) {
            setSession((previous) => {
              if (!previous || previous.id !== sid || (previous.title !== "New session" && previous.title !== "")) return previous;
              const merged: Session = { ...previous, title: event.title ?? previous.title };
              sessionRef.current = merged;
              return merged;
            });
          }
          break;
        }
        case "run.completed": {
          // Ignore a stale completion for an older run while a newer run is active.
          if (event.runId && runIdRef.current && event.runId !== runIdRef.current) break;
          if (isCompletionRun(event.kind, event.status) && !event.queueContinues && completionSoundRef.current && process.stdout.isTTY) {
            if (soundTimerRef.current) clearTimeout(soundTimerRef.current);
            soundTimerRef.current = setTimeout(() => {
              soundTimerRef.current = undefined;
              playCompletionChime();
            }, 320);
          }
          clearTransientRunState();
          setLastOutcome(event.status === "completed" ? "success" : event.status === "error" ? "error" : undefined);
          if (event.status === "error" && event.error) pushNotice("error", event.error);
          refreshSession(sid, 220);
          break;
        }
        case "message.started": {
          if (event.role === "assistant") {
            setRunningBoth(true);
            setStreaming(true);
            setReasoningActive(false);
          }
          break;
        }
        case "message.delta": {
          setStreaming(true);
          setReasoningActive(false);
          break;
        }
        case "reasoning.delta": {
          setStreaming(true);
          setReasoningActive(true);
          break;
        }
        case "message.completed": {
          if (event.message.role === "assistant") {
            setStreaming(false);
            setReasoningActive(false);
          }
          break;
        }
        case "plan.updated": {
          setPlan(isPlanComplete(event.plan) ? undefined : event.plan);
          break;
        }
        case "plan.cleared": {
          setPlan(event.plan);
          break;
        }
        case "swarm.updated": {
          if (ACTIVE_SWARM_STATUSES.has(event.swarm.status)) setRunningBoth(true);
          break;
        }
        case "queue.updated": {
          setSession((previous) => {
            if (!previous || previous.id !== sid) return previous;
            const merged: Session = { ...previous, queue: event.queue };
            sessionRef.current = merged;
            return merged;
          });
          break;
        }
        case "subagent.updated": {
          setSession((previous) => {
            if (!previous || previous.id !== sid) return previous;
            const existing = previous.subagents ?? [];
            const exists = existing.some((agent) => agent.id === event.subagent.id);
            const subagents = exists
              ? existing.map((agent) => (agent.id === event.subagent.id ? event.subagent : agent))
              : [...existing, event.subagent];
            const merged: Session = { ...previous, subagents };
            sessionRef.current = merged;
            return merged;
          });
          break;
        }
        case "approval.requested": {
          if (event.approval.sessionId === sid && !resolvedApprovalsRef.current.has(event.approval.id)) {
            pendingApprovalRef.current = event.approval;
            setPendingApproval(event.approval);
          }
          break;
        }
        case "approval.resolved": {
          resolvedApprovalsRef.current.add(event.approvalId);
          if (pendingApprovalRef.current?.id === event.approvalId) {
            pendingApprovalRef.current = null;
            setPendingApproval(null);
          }
          break;
        }
        case "usage.updated": {
          // Lifetime billed usage only; the grain meter follows session.updated's contextTokens instead.
          break;
        }
        case "compaction.started": {
          setCompacting(true);
          break;
        }
        case "compaction.completed": {
          setCompacting(false);
          break;
        }
        case "session.rewound": {
          if (event.session.id === sid) {
            const rewound: Session = {
              ...event.session,
              subagents: Array.isArray(event.session.subagents) ? event.session.subagents : [],
              queue: Array.isArray(event.session.queue) ? event.session.queue : [],
              access: "full",
              approvedTools: Array.isArray(event.session.approvedTools) ? event.session.approvedTools : [],
              outsideDirectories: Array.isArray(event.session.outsideDirectories) ? event.session.outsideDirectories : [],
              contextTokens: typeof event.session.contextTokens === "number" ? event.session.contextTokens : 0,
            };
            sessionRef.current = rewound;
            setSession(rewound);
            setContextTokens(rewound.contextTokens);
            setPlan(visiblePlan(rewound));
          }
          break;
        }
        case "session.updated": {
          if (event.session.id === sid) {
            setSession((previous) => {
              if (!previous || previous.id !== sid) return previous;
              const merged: Session = { ...previous, ...event.session };
              sessionRef.current = merged;
              return merged;
            });
            if (typeof event.session.contextTokens === "number") setContextTokens(event.session.contextTokens);
            if (event.session.plan) setPlan(isPlanComplete(event.session.plan) ? undefined : event.session.plan);
          }
          break;
        }
        default:
          break;
      }
      setTimeline((previous) => applyTimelineEvent(previous, event));
    };

    const unsubscribe = client.subscribe({
      backoff: { initialMs: 200, maxMs: 2000 },
      onEvent: handleEvent,
      onState: (state, info) => {
        if (sessionRef.current?.id !== sid) return;
        if (state === "open") {
          const wasDown = streamDownRef.current;
          streamDownRef.current = false;
          setStreamDown(false);
          if (info.reconnected || wasDown) {
            pushNotice("info", "Reconnected to the UncensoredCode daemon — refreshing session.");
            refreshSession(sid, 0);
          }
        } else if (state === "reconnecting") {
          if (!streamDownRef.current) {
            streamDownRef.current = true;
            setStreamDown(true);
          }
        }
      },
    });
    unsubscribeRef.current = unsubscribe;
    return () => {
      unsubscribe();
      if (unsubscribeRef.current === unsubscribe) unsubscribeRef.current = null;
    };
  }, [clearTransientRunState, client, sid, pushNotice, refreshSession, setRunningBoth]);

  const switchSession = async (id: string) => {
    if (runningRef.current) {
      pushNotice("warning", "Cancel the current run (esc) before switching sessions.");
      return;
    }
    try {
      const next = await client.getSession(id);
      resolvedApprovalsRef.current = new Set();
      pendingApprovalRef.current = null;
      setPendingApproval(null);
      setStreaming(false);
      setReasoningActive(false);
      setCompacting(false);
      setLastOutcome(undefined);
      runIdRef.current = undefined;
      ignoredRunIdRef.current = undefined;
      forceStoppedSessionRef.current = undefined;
      loaderTurnRef.current += 1;
      loaderCacheRef.current = undefined;
      setRunningBoth(sessionLooksBusy(next));
      applySession(next, { syncMode: true, keepNotices: false });
      closeModal();
    } catch (error) {
      pushNotice("error", `Could not open session: ${errorMessage(error)}`);
    }
  };

  const newSession = async () => {
    if (runningRef.current) {
      pushNotice("warning", "Cancel the current run (esc) before starting a new session.");
      return;
    }
    const current = sessionRef.current;
    const nextMode: "build" | "plan" = modeRef.current === "plan" ? "plan" : "build";
    try {
      let created: Session;
      try {
        created = await client.createSession({
          workspace: cwd,
          mode: nextMode,
          ...(current ? { providerId: current.providerId, modelId: current.modelId } : {}),
        });
      } catch {
        created = await client.createSession({ workspace: cwd, mode: nextMode });
      }
      resolvedApprovalsRef.current = new Set();
      pendingApprovalRef.current = null;
      setPendingApproval(null);
      runIdRef.current = undefined;
      ignoredRunIdRef.current = undefined;
      forceStoppedSessionRef.current = undefined;
      loaderTurnRef.current += 1;
      loaderCacheRef.current = undefined;
      setRunningBoth(false);
      setStreaming(false);
      setReasoningActive(false);
      setCompacting(false);
      setLastOutcome(undefined);
      closeModal();
      applySession(created, { syncMode: true, keepNotices: false });
      setComposerText("");
      pushNotice("success", "Started a new session.");
    } catch (error) {
      pushNotice("error", `Could not create a session: ${errorMessage(error)}`);
    }
  };

  const deleteSessionFromModal = async (summary: SessionSummary) => {
    const current = sessionRef.current;
    if (summary.id === current?.id && runningRef.current) {
      throw new Error("Cancel the active run before deleting this session.");
    }
    await client.deleteSession(summary.id);
    if (!current || summary.id !== current.id) return;
    const nextList = (await client.listSessions().catch(() => ({ sessions: [] }))).sessions
      .filter((item) => item.id !== summary.id)
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    const next = nextList[0];
    let replacement: Session;
    if (next) {
      replacement = await client.getSession(next.id);
    } else {
      const nextMode: "build" | "plan" = modeRef.current === "plan" ? "plan" : "build";
      try {
        replacement = await client.createSession({
          workspace: cwd,
          mode: nextMode,
          providerId: current.providerId,
          modelId: current.modelId,
        });
      } catch {
        replacement = await client.createSession({ workspace: cwd, mode: nextMode });
      }
    }
    resolvedApprovalsRef.current = new Set();
    pendingApprovalRef.current = null;
    setPendingApproval(null);
    setStreaming(false);
    setReasoningActive(false);
    setCompacting(false);
    setLastOutcome(undefined);
    runIdRef.current = undefined;
    ignoredRunIdRef.current = undefined;
    forceStoppedSessionRef.current = undefined;
    loaderTurnRef.current += 1;
    loaderCacheRef.current = undefined;
    setRunningBoth(false);
    applySession(replacement, { syncMode: true, keepNotices: false });
    pushNotice("info", next ? `Deleted conversation. Opened “${replacement.title}”.` : "Deleted conversation. Started a fresh session.");
  };

  const startRun = async (text: string, targetMode: Mode) => {
    const current = sessionRef.current;
    if (!current) return;
    const targetId = current.id;
    setTimeline((previous) => [...previous.filter((item) => item.kind !== "notice"), makeUserItem(text)]);
    setLastOutcome(undefined);
    setStreaming(false);
    setReasoningActive(false);
    setCompacting(false);
    runIdRef.current = undefined;
    const stoppedSessionId = forceStoppedSessionRef.current === targetId ? targetId : undefined;
    forceStoppedSessionRef.current = undefined;
    loaderTurnRef.current += 1;
    loaderCacheRef.current = undefined;
    setRunningBoth(true);
    const requestEpoch = runEpochRef.current;
    try {
      const response =
        targetMode === "swarm"
          ? await client.runSwarm(targetId, { goal: text })
          : await client.sendMessage(targetId, { text, mode: targetMode === "plan" ? "plan" : "build" });
      if (sessionRef.current?.id === targetId && runEpochRef.current === requestEpoch && runningRef.current) {
        runIdRef.current = response.runId;
      }
    } catch (error) {
      if (sessionRef.current?.id === targetId) {
        if (runEpochRef.current === requestEpoch) {
          setRunningBoth(false);
          setLastOutcome("error");
          if (stoppedSessionId) forceStoppedSessionRef.current = stoppedSessionId;
        }
        pushNotice("error", `Could not start the run: ${errorMessage(error)}`);
      }
    }
  };

  const scheduleCancelReconcile = useCallback(
    (targetId: string, delayMs: number) => {
      clearCancelReconcile();
      const epoch = runEpochRef.current;
      const stillPolling = () =>
        mountedRef.current && runEpochRef.current === epoch && sessionRef.current?.id === targetId && runningRef.current && cancellingRef.current;
      cancelReconcileRef.current = setTimeout(() => {
        cancelReconcileRef.current = undefined;
        if (!stillPolling()) return;
        const nextDelay = Math.min(CANCEL_RECONCILE_MAX_MS, Math.round(delayMs * 1.6));
        client
          .getSession(targetId)
          .then((fresh) => {
            if (!stillPolling()) return;
            if (fresh.status !== "running" && fresh.status !== "waiting") {
              clearTransientRunState();
              applySession(fresh, { keepNotices: true });
              return;
            }
            scheduleCancelReconcile(targetId, nextDelay);
          })
          .catch(() => {
            if (!stillPolling()) return;
            scheduleCancelReconcile(targetId, nextDelay);
          });
      }, delayMs);
    },
    [applySession, clearCancelReconcile, clearTransientRunState, client],
  );

  const cancelRun = async () => {
    const current = sessionRef.current;
    if (!current || !runningRef.current) return;
    const targetId = current.id;
    if (cancellingRef.current) {
      // A second stop request must never leave the UI trapped on a wedged run:
      // detach locally now, ignore that run's late events, and resync in the background.
      const stoppedRunId = runIdRef.current;
      if (stoppedRunId) ignoredRunIdRef.current = stoppedRunId;
      else forceStoppedSessionRef.current = targetId;
      clearTransientRunState();
      const epoch = runEpochRef.current;
      pushNotice("warning", "Force-stopped the UI. If the daemon is still finishing this run, your next message waits in the queue until it ends.");
      void client
        .getSession(targetId)
        .then((fresh) => {
          // A new run bumps the epoch; never let this stale resync overwrite it.
          if (!mountedRef.current || runEpochRef.current !== epoch || sessionRef.current?.id !== targetId) return;
          // The stopped run has settled on the daemon: release the ignore latch so a
          // queued run that dispatches next is shown normally.
          if (fresh.status !== "running" && fresh.status !== "waiting") {
            if (forceStoppedSessionRef.current === targetId) forceStoppedSessionRef.current = undefined;
            ignoredRunIdRef.current = undefined;
          }
          applySession(fresh, { keepNotices: true });
        })
        .catch(() => undefined);
      return;
    }
    cancellingRef.current = true;
    setCancelling(true);
    pushNotice("info", "Cancelling the current run… press esc again to force stop.");
    // Start reconciling immediately instead of waiting for the cancel HTTP call:
    // if the daemon is busy or unreachable, the UI still settles once the run ends.
    scheduleCancelReconcile(targetId, CANCEL_RECONCILE_START_MS);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const request = client.cancel(targetId);
      request.catch(() => undefined);
      await Promise.race([
        request,
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error("The daemon did not answer the stop request in time.")), CANCEL_REQUEST_TIMEOUT_MS);
        }),
      ]);
    } catch (error) {
      if (mountedRef.current && sessionRef.current?.id === targetId && runningRef.current && cancellingRef.current) {
        pushNotice("warning", `Stop request did not complete: ${errorMessage(error)} Press esc again to force stop.`);
      }
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  };

  const respondApproval = async (decision: ApprovalDecision) => {
    const approval = pendingApprovalRef.current;
    if (!approval) {
      pushNotice("info", "No tool approval is waiting right now.");
      return;
    }
    resolvedApprovalsRef.current.add(approval.id);
    pendingApprovalRef.current = null;
    setPendingApproval(null);
    const label =
      decision === "allow_once"
        ? approval.kind === "outside_workspace"
          ? "Allowed folder for this session"
          : "Allowed once"
        : decision === "allow_session"
          ? "Allowed for this session"
          : "Denied";
    pushNotice(
      decision === "deny" ? "warning" : "success",
      `${label} · ${approval.toolName}${approval.summary ? ` — ${truncate(approval.summary, 64)}` : ""}`,
    );
    try {
      await client.resolveApproval(approval.id, decision);
    } catch (error) {
      pushNotice("error", `Could not record the approval: ${errorMessage(error)}`);
    }
  };

  const compactFlow = async (instructions?: string) => {
    const current = sessionRef.current;
    if (!current) return;
    if (runningRef.current) {
      pushNotice("warning", "Wait for the current run to finish before compacting.");
      return;
    }
    const targetId = current.id;
    loaderTurnRef.current += 1;
    loaderCacheRef.current = undefined;
    setCompacting(true);
    try {
      const result = await client.compact(targetId, instructions ? { instructions } : {});
      if (sessionRef.current?.id !== targetId) return;
      setCompacting(false);
      setTimeline((previous) => upsertCompaction(previous, result.compaction));
      const merged: Session = { ...current, ...result.session };
      sessionRef.current = merged;
      setSession(merged);
      const lastUsage = latestAssistantUsage(result.session);
      setContextTokens(result.session.contextTokens > 0 ? result.session.contextTokens : (lastUsage?.totalTokens ?? 0));
      pushNotice(
        "success",
        `Compacted context: ${formatTokens(result.compaction.beforeTokens)} → ${formatTokens(result.compaction.afterTokens)} tokens, ${result.compaction.removedMessageCount} messages summarized.`,
      );
      refreshSession(targetId, 150);
    } catch (error) {
      setCompacting(false);
      pushNotice("error", `Compaction failed: ${errorMessage(error)}`);
    }
  };

  const undoFlow = async () => {
    const current = sessionRef.current;
    if (!current) return;
    if (runningRef.current) {
      pushNotice("warning", "Wait for the current run to finish before undoing.");
      return;
    }
    const targetId = current.id;
    try {
      const result = await client.undo(targetId);
      if (sessionRef.current?.id !== targetId) return;
      if (!result.restored) {
        pushNotice("info", "Nothing to undo.");
        return;
      }
      const merged: Session = { ...current, ...result.session };
      sessionRef.current = merged;
      setSession(merged);
      setTimeline((previous) => hydrateTimeline(previous, merged));
      setLastOutcome(undefined);
      pushNotice("success", "Undid the last change to workspace files.");
    } catch (error) {
      pushNotice("error", `Undo failed: ${errorMessage(error)}`);
    }
  };

  const redoFlow = async () => {
    const current = sessionRef.current;
    if (!current) return;
    if (runningRef.current) {
      pushNotice("warning", "Wait for the current run to finish before redoing.");
      return;
    }
    const targetId = current.id;
    try {
      const result = await client.redo(targetId);
      if (sessionRef.current?.id !== targetId) return;
      if (!result.restored) {
        pushNotice("info", "Nothing to redo.");
        return;
      }
      const merged: Session = { ...current, ...result.session };
      sessionRef.current = merged;
      setSession(merged);
      setTimeline((previous) => hydrateTimeline(previous, merged));
      setLastOutcome(undefined);
      pushNotice("success", "Re-applied the last undone change.");
    } catch (error) {
      pushNotice("error", `Redo failed: ${errorMessage(error)}`);
    }
  };

  const handleConnected = async (result: ConnectResult) => {
    setProviders((previous) => {
      const exists = previous.some((provider) => provider.id === result.provider.id);
      return exists ? previous.map((provider) => (provider.id === result.provider.id ? result.provider : provider)) : [...previous, result.provider];
    });
    if (result.models.length > 0) {
      setModelsByProvider((previous) => ({ ...previous, [result.provider.id]: result.models }));
      loadingModelsRef.current.add(result.provider.id);
    }
    closeModal();
    const current = sessionRef.current;
    if (!current && result.modelId) {
      try {
        const created = await client.createSession({
          workspace: cwd,
          providerId: result.provider.id,
          modelId: result.modelId,
          mode: "build",
        });
        if (!mountedRef.current) return;
        applySession(created, { syncMode: true, keepNotices: true });
        setRunningBoth(false);
        loadModelsFor(result.provider.id);
        pushNotice("success", `Connected ${result.provider.name} — started a new session with ${result.modelId}.`);
        setTimeout(() => textareaRef.current?.focus(), 40);
      } catch (error) {
        pushNotice("error", `Connected ${result.provider.name}, but could not start a session: ${errorMessage(error)}`);
      }
      return;
    }
    if (current && result.modelId) {
      try {
        const updated = await client.updateSession(current.id, { providerId: result.provider.id, modelId: result.modelId });
        if (sessionRef.current?.id === current.id) {
          const merged: Session = { ...sessionRef.current, ...updated };
          sessionRef.current = merged;
          setSession(merged);
          loadModelsFor(result.provider.id);
        }
        pushNotice("success", `Connected ${result.provider.name} — this session now uses ${result.modelId}.`);
      } catch (error) {
        pushNotice("warning", `Connected ${result.provider.name}, but the session could not switch to it: ${errorMessage(error)}`);
      }
    } else {
      pushNotice("success", `Connected ${result.provider.name}. Pick a model with /model when you are ready.`);
    }
  };

  const handleModelSelect = async (providerId: string, model: ModelInfo) => {
    const current = sessionRef.current;
    if (!current) {
      closeModal();
      return;
    }
    const updated = await client.updateSession(current.id, { providerId, modelId: model.id });
    if (sessionRef.current?.id === current.id) {
      const merged: Session = { ...sessionRef.current, ...updated };
      sessionRef.current = merged;
      setSession(merged);
    }
    setModelsByProvider((previous) => ({ ...previous, [providerId]: previous[providerId] ?? [model] }));
    let configNote = "";
    try {
      await client.updateConfig({ defaultProviderId: providerId, defaultModelId: model.id });
    } catch {
      configNote = " (default not updated)";
    }
    closeModal();
    pushNotice("success", `Model set to ${providerId}/${model.id}${configNote}.`);
  };

  const runSkillsCommand = async (rawArgs: string) => {
    const parts = rawArgs.trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() ?? "").toLowerCase();
    if (!action || action === "reload" || action === "list") {
      openModal({ kind: "skills" });
      return;
    }
    if (action === "paste") {
      openModal({ kind: "skills", creating: true });
      return;
    }
    if (action === "new") {
      const name = parts.join(" ").trim();
      if (!name) {
        openModal({ kind: "skills", creating: true });
        return;
      }
      try {
        const current = sessionRef.current;
        const created = await client.createSkill({
          name,
          description: `Custom guidance for ${name}`,
          scope: "user",
          workspace: current?.workspace ?? cwd,
        });
        if (current) {
          const enabled = current.enabledSkills ?? [];
          const updated = await client.updateSession(current.id, { enabledSkills: [...new Set([...enabled, created.id])] });
          applySession(updated, { keepNotices: true });
        }
        pushNotice("success", `Created skill “${created.name}”.`);
      } catch (error) {
        pushNotice("error", `Could not create skill: ${errorMessage(error)}`);
      }
      return;
    }
    if (action === "enable" || action === "disable") {
      const key = parts.join(" ").trim().toLowerCase();
      if (!key) {
        pushNotice("warning", `Usage: /skills ${action} <name>`);
        return;
      }
      const current = sessionRef.current;
      if (!current) {
        pushNotice("warning", "Open or start a session before enabling skills.");
        return;
      }
      try {
        const { skills } = await client.listSkills(current.workspace);
        const match = skills.find((skill) => skill.id === key || skill.id === key.replace(/\s+/g, "-") || skill.name.toLowerCase() === key);
        if (!match) {
          pushNotice("warning", `No skill matches “${parts.join(" ")}”.`);
          return;
        }
        const enabled = current.enabledSkills ?? [];
        const next = action === "enable" ? [...new Set([...enabled, match.id])] : enabled.filter((id) => id !== match.id);
        const updated = await client.updateSession(current.id, { enabledSkills: next });
        applySession(updated, { keepNotices: true });
        pushNotice("success", `${match.name} ${action === "enable" ? "enabled" : "disabled"} for this session.`);
      } catch (error) {
        pushNotice("error", `Could not ${action} skill: ${errorMessage(error)}`);
      }
      return;
    }
    pushNotice("warning", `Unknown skills action “${action}”. Use /skills, /skills paste, /skills enable <name>, /skills disable <name>, or /skills new [name].`);
  };

  const runAgentsCommand = async (rawArgs: string) => {
    const current = sessionRef.current;
    if (!current) {
      pushNotice("warning", "Start or open a session before using subagents.");
      return;
    }
    const task = rawArgs.trim();
    if (!task) {
      openModal({ kind: "agents" });
      return;
    }
    if (runningRef.current || sessionLooksBusy(current)) {
      pushNotice("warning", "A run is already active — open /agents to follow or cancel its subagents.");
      return;
    }
    const stoppedSessionId = forceStoppedSessionRef.current === current.id ? current.id : undefined;
    forceStoppedSessionRef.current = undefined;
    runIdRef.current = undefined;
    loaderTurnRef.current += 1;
    loaderCacheRef.current = undefined;
    setLastOutcome(undefined);
    setRunningBoth(true);
    const requestEpoch = runEpochRef.current;
    try {
      const started = await client.startSubagent(current.id, { task, access: "research" });
      if (sessionRef.current?.id === current.id && runEpochRef.current === requestEpoch) {
        if (runningRef.current) runIdRef.current = started.runId;
        refreshSession(current.id, 180);
        pushNotice("success", `Started research subagent “${started.subagent.title}”. Open /agents to follow it.`);
      }
    } catch (error) {
      if (sessionRef.current?.id === current.id && runEpochRef.current === requestEpoch) {
        setRunningBoth(false);
        if (stoppedSessionId) forceStoppedSessionRef.current = stoppedSessionId;
        pushNotice("error", `Could not start subagent: ${errorMessage(error)}`);
      }
    }
  };

  const runQueueCommand = async (rawArgs: string) => {
    const current = sessionRef.current;
    if (!current) {
      pushNotice("warning", "Start or open a session before using the queue.");
      return;
    }
    const parts = rawArgs.trim().split(/\s+/).filter(Boolean);
    const action = (parts.shift() ?? "").toLowerCase();
    if (!action || action === "list") {
      openModal({ kind: "queue" });
      return;
    }
    try {
      if (action === "clear") {
        const result = await client.clearQueue(current.id, "finished");
        if (sessionRef.current?.id === current.id) {
          const merged: Session = { ...sessionRef.current, queue: result.queue };
          sessionRef.current = merged;
          setSession(merged);
        }
        pushNotice("success", "Cleared sent and failed queue rows.");
        return;
      }
      if (action === "resume") {
        // Explicitly resuming the queue lifts any force-stop ignore latch for this session.
        if (forceStoppedSessionRef.current === current.id) forceStoppedSessionRef.current = undefined;
        ignoredRunIdRef.current = undefined;
        await client.resumeQueue(current.id);
        pushNotice("success", "Resuming queued messages.");
        refreshSession(current.id, 100);
        return;
      }
      if (action === "remove" || action === "retry") {
        const position = Number(parts[0]);
        const target = Number.isInteger(position) && position > 0 ? current.queue[position - 1] : undefined;
        if (!target) {
          pushNotice("warning", `Usage: /queue ${action} <number> — run /queue to see the numbered list.`);
          return;
        }
        if (action === "remove") await client.removeQueueItem(current.id, target.id);
        else {
          // Retrying can dispatch immediately when the session is idle; show that run.
          if (forceStoppedSessionRef.current === current.id) forceStoppedSessionRef.current = undefined;
          ignoredRunIdRef.current = undefined;
          await client.retryQueueItem(current.id, target.id);
        }
        const fresh = await client.getSession(current.id).catch(() => null);
        if (fresh && sessionRef.current?.id === current.id) {
          const merged: Session = { ...sessionRef.current, queue: fresh.queue };
          sessionRef.current = merged;
          setSession(merged);
        }
        pushNotice("success", action === "remove" ? "Removed the queued message." : "Retrying the message at the end of the queue.");
        return;
      }
    } catch (error) {
      pushNotice("error", `Queue action failed: ${errorMessage(error)}`);
      return;
    }
    pushNotice("warning", "Usage: /queue [remove <n>|retry <n>|clear|resume]");
  };

  const runSlash = async (input: string) => {
    const parsed = parseSlashCommand(input);
    if (!parsed || !parsed.known || !parsed.spec) {
      pushNotice("warning", `Unknown command ${parsed ? `/${parsed.name}` : trimCommand(input)}. Type /help to see all commands.`);
      return;
    }
    const name = parsed.spec.name;
    const args = parsed.args;
    switch (name) {
      case "help":
        openModal({ kind: "help" });
        break;
      case "new":
        await newSession();
        break;
      case "connect": {
        if (!args) {
          openModal({ kind: "connect" });
          break;
        }
        const preset = resolveConnectPreset(args, presets);
        if (!preset) {
          pushNotice("warning", `Unknown provider preset "${args}" — showing all presets.`);
          openModal({ kind: "connect" });
          break;
        }
        openModal({ kind: "connect", presetId: preset.id });
        break;
      }
      case "model":
        openModal({ kind: "models", query: args || undefined });
        break;
      case "thinking": {
        const current = sessionRef.current;
        if (!current) {
          pushNotice("info", "Start or open a session before setting its thinking level.");
          break;
        }
        const currentLevel = current.thinkingLevel ?? "high";
        const wanted = args.toLowerCase().replace(/^\//, "");
        if (!wanted) {
          const supportLabel = thinkingSupport === "supported" ? "supported by this model" : thinkingSupport === "unsupported" ? "not supported by this model" : "support unknown";
          pushNotice("info", `Thinking level: ${currentLevel} (${supportLabel}). Usage: /thinking off|low|medium|high`);
          break;
        }
        if (!isThinkingLevel(wanted)) {
          pushNotice("warning", "Usage: /thinking [off|low|medium|high]");
          break;
        }
        if (thinkingSupport !== "supported") {
          pushNotice("warning", "This model does not support thinking controls.");
          break;
        }
        if (wanted === currentLevel) {
          pushNotice("info", `Thinking is already set to ${wanted}.`);
          break;
        }
        try {
          const updated = await client.updateSession(current.id, { thinkingLevel: wanted });
          applySession(updated, { keepNotices: true });
          pushNotice("success", `Thinking level set to ${wanted}.`);
        } catch (error) {
          pushNotice("error", `Could not change thinking level: ${errorMessage(error)}`);
        }
        break;
      }
      case "usage": {
        try {
          const result = await client.getUsage();
          const providers = result.providers.filter((item) => (item.windows.find((window) => window.key === "allTime")?.requests ?? 0) > 0);
          if (providers.length === 0) {
            pushNotice("info", "No ChatGPT plan usage recorded yet. Connect ChatGPT Plan with /connect, then choose a model and start chatting.");
            break;
          }
          const summary = providers[0];
          const pick = (key: string) => summary.windows.find((window) => window.key === key);
          const today = pick("today");
          const fiveHours = pick("last5Hours");
          const allTime = pick("allTime");
          pushNotice(
            "info",
            `ChatGPT plan usage recorded in UncensoredCode (${summary.accountLabel ?? summary.providerName}): today ${formatTokens(today?.totalTokens ?? 0)} tokens across ${today?.requests ?? 0} requests, last 5 hours ${formatTokens(fiveHours?.totalTokens ?? 0)} tokens, all time ${formatTokens(allTime?.totalTokens ?? 0)} tokens. Manage usage in ChatGPT settings: https://chatgpt.com/settings/usage`,
          );
        } catch (error) {
          pushNotice("error", `Could not load plan usage: ${errorMessage(error)}`);
        }
        break;
      }
      case "plan":
        configureMode("plan");
        pushNotice("info", "Plan mode on — the next message inspects the project and presents a plan without blocking.");
        break;
      case "build":
        configureMode("build");
        pushNotice("info", "Build mode on — the next message executes with tools.");
        break;
      case "swarm":
        if (args) {
          if (runningRef.current) {
            pushNotice("warning", "A run is already in progress — press esc to cancel it first.");
            break;
          }
          configureMode("swarm");
          await startRun(args, "swarm");
        } else {
          configureMode("swarm");
          pushNotice("info", "Swarm mode on — the next message fans out into parallel workers. Use /build or /plan to switch back.");
        }
        break;
      case "allow":
        await respondApproval("allow_once");
        break;
      case "allow-session":
        await respondApproval("allow_session");
        break;
      case "deny":
        await respondApproval("deny");
        break;
      case "compact":
        await compactFlow(args || undefined);
        break;
      case "undo":
        await undoFlow();
        break;
      case "redo":
        await redoFlow();
        break;
      case "stop":
        await cancelRun();
        break;
      case "queue":
        await runQueueCommand(args);
        break;
      case "agents":
        await runAgentsCommand(args);
        break;
      case "sessions":
        if (runningRef.current) {
          pushNotice("warning", "Cancel the current run (esc) before switching sessions.");
          break;
        }
        openModal({ kind: "sessions" });
        break;
      case "delete":
        openModal({ kind: "sessions", mode: "delete", query: args || undefined });
        break;
      case "rename": {
        const current = sessionRef.current;
        if (!current) {
          pushNotice("warning", "Start or open a session before renaming it.");
          break;
        }
        if (!args) {
          pushNotice("warning", "Usage: /rename <title>");
          break;
        }
        try {
          const updated = await client.updateSession(current.id, { title: args });
          applySession(updated, { keepNotices: true });
          pushNotice("success", `Renamed to “${updated.title}”.`);
        } catch (error) {
          pushNotice("error", `Could not rename session: ${errorMessage(error)}`);
        }
        break;
      }
      case "skills":
        await runSkillsCommand(args);
        break;
      case "reasoning": {
        const next = !thinkingExpandedAllRef.current;
        thinkingExpandedAllRef.current = next;
        setThinkingExpandedAll(next);
        setThinkingOverrides({});
        pushNotice("info", `Thinking blocks ${next ? "expanded" : "collapsed"}.`);
        break;
      }
      case "sound": {
        const wanted = args.trim().toLowerCase();
        let next: boolean;
        if (!wanted) next = !completionSoundRef.current;
        else if (wanted === "on" || wanted === "true" || wanted === "1") next = true;
        else if (wanted === "off" || wanted === "false" || wanted === "0") next = false;
        else {
          pushNotice("warning", "Usage: /sound [on|off]");
          break;
        }
        setCompletionSound(next);
        let configNote = "";
        try {
          await client.updateConfig({ completionSound: next });
        } catch {
          configNote = " (not saved)";
        }
        pushNotice("success", `Completion sound ${next ? "on" : "off"}${configNote}.`);
        break;
      }
      case "details": {
        const next = !toolsExpandedRef.current;
        toolsExpandedRef.current = next;
        setToolsExpanded(next);
        pushNotice("info", `Tool details ${next ? "expanded" : "collapsed"}.`);
        break;
      }
      case "theme": {
        const wanted = args.toLowerCase();
        let next: ThemeMode;
        if (!wanted) {
          next = getThemeMode() === "dark" ? "light" : "dark";
        } else if (wanted === "light" || wanted === "white") {
          next = "light";
        } else if (wanted === "dark" || wanted === "black") {
          next = "dark";
        } else {
          pushNotice("warning", "Usage: /theme [light|dark]");
          break;
        }
        setThemeMode(next);
        setThemeModeState(next);
        let configNote = "";
        try {
          await client.updateConfig({ theme: next });
        } catch {
          configNote = " (not saved)";
        }
        pushNotice(
          "success",
          `Theme set to UncensoredTokens ${next === "dark" ? "Dark" : "Light"} (${next})${configNote}.`,
        );
        break;
      }
      case "update": {
        pushNotice("info", "Checking GitHub for updates...");
        try {
          const result = await client.checkForUpdate({ force: true });
          if (result.available && result.latestVersion) {
            const urlHint = result.releaseUrl ? ` (${result.releaseUrl})` : "";
            const cmdHint =
              process.platform === "win32"
                ? "Run `uncensoredcode update` in a terminal to install."
                : "Run `uncensoredcode update` or `curl -fsSL https://uncensoredcode.com/install.sh | bash`.";
            pushNotice("info", `Update available: v${result.currentVersion} → v${result.latestVersion}${urlHint}. ${cmdHint}`);
          } else if (result.error) {
            pushNotice("warning", `Update check: ${result.error}`);
          } else {
            pushNotice("success", `Already up to date (v${result.currentVersion}).`);
          }
        } catch (error) {
          pushNotice("warning", `Update check failed: ${errorMessage(error)}`);
        }
        break;
      }
      case "quit":
        exitApp();
        break;
      default:
        pushNotice("warning", `Unknown command /${name}. Type /help to see all commands.`);
        break;
    }
  };

  const submit = async () => {
    if (modalRef.current) return;
    const area = textareaRef.current;
    const raw = area ? area.plainText : draftRef.current;
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (trimmed.startsWith("/")) {
      if (trimmed === "/") {
        clearComposer();
        pushNotice("info", "Type a command after / — try /help.");
        return;
      }
      const parsed = parseSlashCommand(trimmed);
      if (!parsed) {
        pushNotice("warning", "That doesn't look like a command. Try /help.");
        return;
      }
      clearComposer();
      await runSlash(trimmed);
      return;
    }
    let current = sessionRef.current;
    if (!current) {
      if (providers.length === 0) {
        clearComposer();
        openModal({ kind: "connect" });
        pushNotice("warning", "Connect a provider before sending a message.");
        return;
      }
      try {
        const created = await client.createSession({ workspace: cwd, mode: modeRef.current === "plan" ? "plan" : "build" });
        if (!mountedRef.current) return;
        applySession(created, { syncMode: true, keepNotices: true });
        current = sessionRef.current;
      } catch (error) {
        pushNotice("error", `Could not start a session: ${errorMessage(error)}`);
        return;
      }
      if (!current) return;
    }
    const waiting = runningRef.current || current.status === "waiting" || sessionLooksBusy(current);
    if (waiting) {
      const targetMode = modeRef.current;
      try {
        const result = await client.enqueueMessage(current.id, { text: trimmed, mode: targetMode });
        clearComposer();
        const waitingForApproval = current.status === "waiting";
        pushNotice(
          "info",
          waitingForApproval
            ? "Queued — it will send after the pending approval is resolved."
            : `Queued (${result.item.id.slice(-4)}) — it will send automatically when this request finishes and stay visible below.`,
        );
        const fresh = await client.getSession(current.id).catch(() => null);
        if (fresh && sessionRef.current?.id === current.id) {
          const merged: Session = { ...sessionRef.current, queue: fresh.queue };
          sessionRef.current = merged;
          setSession(merged);
        }
      } catch (error) {
        pushNotice("error", `Could not queue message: ${errorMessage(error)}`);
      }
      return;
    }
    const targetMode = modeRef.current;
    clearComposer();
    await startRun(trimmed, targetMode);
  };

  const slashMatch = slashDismissed ? null : slashMenuMatches(draft);
  const slashItems = slashMatch?.items ?? [];
  const safeSlashIndex = slashItems.length === 0 ? 0 : Math.min(slashIndex, slashItems.length - 1);
  const slashNavOpen = slashItems.length > 0;

  const completeSlash = (): boolean => {
    if (!slashMatch || slashItems.length === 0) return false;
    const spec = slashItems[safeSlashIndex];
    const raw = (textareaRef.current?.plainText ?? draftRef.current).trimStart().toLowerCase();
    if (slashItems.length === 1 && `/${spec.name}` === raw && !spec.args) return false;
    const completion = `/${spec.name}${spec.args ? " " : ""}`;
    setComposerText(completion);
    setSlashIndex(0);
    setSlashDismissed(!spec.args);
    return true;
  };

  const activateSlash = (forcedIndex?: number): boolean => {
    if (!slashMatch || slashItems.length === 0) return false;
    const index = Math.max(0, Math.min(forcedIndex ?? safeSlashIndex, slashItems.length - 1));
    const spec = slashItems[index];
    const names = [spec.name, ...(spec.aliases ?? [])];
    if (forcedIndex === undefined && !slashMatch.guessed && names.includes(slashMatch.query)) return false;
    setSlashIndex(0);
    if (spec.args) {
      setComposerText(`/${spec.name} `);
      setSlashDismissed(true);
      return true;
    }
    clearComposer();
    setSlashDismissed(false);
    void runSlash(`/${spec.name}`);
    return true;
  };

  useKeyboard((key) => {
    if (key.eventType === "release") return;
    if (key.ctrl && key.name === "c") {
      key.preventDefault();
      key.stopPropagation();
      exitApp();
      return;
    }
    if (exitingRef.current) return;
    if (modalRef.current) return;
    const area = textareaRef.current;
    const draftNow = area ? area.plainText : draftRef.current;

    if (key.name === "escape") {
      if (slashMatch) {
        key.preventDefault();
        key.stopPropagation();
        setSlashDismissed(true);
        return;
      }
      if (runningRef.current) {
        key.preventDefault();
        void cancelRun();
      }
      return;
    }
    if (slashNavOpen && !key.shift && !key.ctrl && !key.meta && !key.option && (key.name === "up" || key.name === "down")) {
      key.preventDefault();
      key.stopPropagation();
      const delta = key.name === "down" ? 1 : -1;
      setSlashIndex((safeSlashIndex + delta + slashItems.length) % slashItems.length);
      return;
    }
    if (key.name === "pageup") {
      key.preventDefault();
      scrollRef.current?.scrollBy(-1, "viewport");
      return;
    }
    if (key.name === "pagedown") {
      key.preventDefault();
      scrollRef.current?.scrollBy(1, "viewport");
      return;
    }
    if (key.name === "return" || key.name === "kpenter") {
      if (key.shift || key.ctrl || key.meta) return;
      key.preventDefault();
      if (slashMatch && activateSlash()) return;
      void submit();
      return;
    }
    if (key.name === "tab" && !key.shift && !key.ctrl && !key.meta) {
      if (completeSlash()) key.preventDefault();
      return;
    }
    if (key.ctrl && !key.meta && !key.option) {
      if (key.name === "t") {
        key.preventDefault();
        const next = !toolsExpandedRef.current;
        toolsExpandedRef.current = next;
        setToolsExpanded(next);
        pushNotice("info", `Tool details ${next ? "expanded" : "collapsed"}.`);
        return;
      }
      if (key.name === "b") {
        key.preventDefault();
        setSidebarOpen((previous) => !previous);
        return;
      }
      return;
    }
    if (pendingApprovalRef.current && draftNow === "" && !key.meta && !key.option) {
      const lower = key.name.toLowerCase();
      if (lower === "a" || lower === "s" || lower === "d") {
        const outside = pendingApprovalRef.current.kind === "outside_workspace";
        if (outside && lower === "s") {
          key.preventDefault();
          return;
        }
        key.preventDefault();
        void respondApproval(lower === "a" ? "allow_once" : lower === "s" ? "allow_session" : "deny");
      }
    }
  });

  const activeTools = useMemo(() => activeToolCount(timeline), [timeline]);
  const waitingApproval = pendingApproval !== null;
  const mood: MascotMood = booting
    ? "thinking"
    : moodFromRunState({
        running,
        waitingApproval,
        streaming,
        reasoning: reasoningActive,
        activeTools,
        compacting,
        swarming: running && mode === "swarm",
        planMode: mode === "plan",
        lastOutcome,
        modalOpen: modal !== null,
      });

  const activeTool = useMemo(() => {
    for (let index = timeline.length - 1; index >= 0; index--) {
      const item = timeline[index];
      if (item.kind === "tool" && item.status === "running") return item;
    }
    return undefined;
  }, [timeline]);

  const waitingForUser = waitingApproval;
  let loaderPhase: LoaderPhase | undefined;
  if (!booting && !waitingForUser) {
    if (compacting) loaderPhase = "compacting";
    else if (running) {
      if (mode === "swarm") loaderPhase = "swarming";
      else if (activeTools > 0) loaderPhase = "tool";
      else if (mode === "plan") loaderPhase = "planning";
      else loaderPhase = "thinking";
    }
  }
  const loaderContext =
    loaderPhase === "tool"
      ? activeTools > 1
        ? `${activeTools} tools`
        : activeTool?.name ?? "tool"
      : loaderPhase;
  let loader: LoaderSelection | undefined;
  if (loaderPhase && loaderContext) {
    // One persona per turn: the phase/tool only changes the activity context, never
    // the name, verb or color, so the loader does not flip between characters mid-run.
    const key = loaderTurnSeed({
      sessionId: session?.id ?? "session",
      runId: `turn-${loaderTurnRef.current}`,
    });
    const cached = loaderCacheRef.current;
    if (cached && cached.key === key) {
      loader = { persona: cached.persona, phase: loaderPhase, context: loaderContext };
    } else {
      const persona = selectLoaderPersona(key, { avoidId: loaderLastIdRef.current });
      loaderLastIdRef.current = persona.id;
      loaderCacheRef.current = { key, persona };
      loader = { persona, phase: loaderPhase, context: loaderContext };
    }
  }
  // Keep loaderCacheRef while the loader is merely hidden (booting, approval wait):
  // within the same turn the cached persona must come back instead of re-selecting.

  const currentModels = session ? modelsByProvider[session.providerId] : undefined;
  const currentModel = currentModels?.find((model) => model.id === session?.modelId);
  const contextWindow = currentModel?.contextWindow;
  const modelLabel = session ? `${session.providerId}/${session.modelId}` : "starting…";
  const composerLines = Math.min(6, Math.max(1, draft.split("\n").length));
  const slashRows = Math.max(3, Math.min(8, Math.floor(height / 4) - 1));
  const hint = composerHint({
    draft,
    approvalTool: pendingApproval?.toolName,
    approvalOutside: pendingApproval?.kind === "outside_workspace",
    running,
  });
  const slashTokenActive = draft.trimStart().startsWith("/") && !/\s/.test(draft.trimStart());
  const displayHint = slashTokenActive ? (running ? ({ kind: "running", canCancel: true } as const) : ({ kind: "idle" } as const)) : hint;
  const visibleSubagents = useMemo(() => (session?.subagents ?? []).filter(isSubagentActive), [session?.subagents]);
  const canShowSidebar = width >= SIDEBAR_BREAKPOINT;
  const sidebarVisible = sidebarOpen && canShowSidebar;
  const mainWidth = sidebarVisible ? Math.max(40, width - SIDEBAR_WIDTH) : width;
  const gitBranch = useMemo(() => readGitBranch(session?.workspace ?? cwd), [session?.workspace, cwd]);

  return (
    <box key={themeMode} style={{ flexDirection: "column", width: "100%", height: "100%", backgroundColor: theme.bg }}>
      <box visible={modal === null} style={{ flexDirection: "row", width: "100%", height: "100%", backgroundColor: theme.bg }}>
        <box style={{ flexDirection: "column", flexGrow: 1, minWidth: 0, height: "100%", backgroundColor: theme.bg }}>
          <Header
            width={mainWidth}
            title={session?.title ?? "New session"}
            mode={mode}
            mood={mood}
            running={running}
            streamDown={streamDown}
            contextTokens={contextTokens}
            contextWindow={contextWindow}
            costUsd={session?.usage.costUsd}
            sidebarVisible={sidebarVisible}
          />
          <Timeline
            scrollRef={scrollRef}
            items={timeline}
            mode={mode}
            width={mainWidth}
            toolsExpanded={toolsExpanded}
            modelName={session?.modelId ?? "model"}
            thinkingExpandedAll={thinkingExpandedAll}
            thinkingOverrides={thinkingOverrides}
            onToggleThinking={toggleThinking}
            onUserMessageMenu={openMessageMenu}
            emptyState={
              booting ? (
                <box style={{ paddingTop: 1, alignItems: "center" }}>
                  <text fg={theme.textDim}>Waking UncensoredCode and finding your workspace…</text>
                </box>
              ) : (
                <EmptyState providers={providers} modelLabel={modelLabel} width={Math.max(40, mainWidth - 4)} />
              )
            }
          />
          {plan && !sidebarVisible ? (
            <PlanPanel plan={plan} completed={isPlanComplete(plan)} width={mainWidth} viewportHeight={height - (pendingApproval ? 7 : 0)} />
          ) : null}
          {pendingApproval ? <ApprovalPanel approval={pendingApproval} width={mainWidth} modelId={session?.modelId} /> : null}
          {!sidebarVisible ? <SubagentStrip subagents={visibleSubagents} width={mainWidth} tick={subagentTick} /> : null}
          <QueueDock
            queue={session?.queue ?? []}
            waitingForApproval={Boolean(pendingApproval) || session?.status === "waiting"}
            width={mainWidth}
          />
          {slashMatch ? (
            <SlashMenu
              items={slashItems}
              selectedIndex={safeSlashIndex}
              guessed={slashMatch.guessed}
              query={slashMatch.query}
              width={mainWidth}
              maxRows={slashRows}
              onChoose={(index) => {
                setSlashIndex(index);
                activateSlash(index);
              }}
            />
          ) : null}
          <Composer
            textareaRef={textareaRef}
            focused={modal === null}
            mode={mode}
            running={running}
            heightLines={composerLines}
            placeholder={MODE_PLACEHOLDER[mode]}
            modelId={session?.modelId}
            providerId={session?.providerId}
            thinkingLevel={session?.thinkingLevel ?? "high"}
            thinkingSupport={thinkingSupport}
            width={mainWidth}
            onContentChange={onContentChange}
          />
          <HintBar
            hint={displayHint}
            draftEmpty={draft.trim() === ""}
            width={mainWidth}
            cancelling={cancelling}
            loader={loader}
            sidebarOpen={sidebarOpen}
            canShowSidebar={canShowSidebar}
          />
        </box>
        {sidebarVisible ? (
          <Sidebar
            workspace={session?.workspace ?? cwd}
            gitBranch={gitBranch}
            mode={mode}
            providerId={session?.providerId ?? "…"}
            modelId={session?.modelId ?? "…"}
            thinkingLevel={session?.thinkingLevel ?? "high"}
            thinkingSupport={thinkingSupport}
            mood={mood}
            streamDown={streamDown}
            contextTokens={contextTokens}
            contextWindow={contextWindow}
            totalTokens={session?.usage.totalTokens ?? 0}
            costUsd={session?.usage.costUsd}
            messageCount={session?.messageCount ?? 0}
            compactionCount={session?.compactions.length ?? 0}
            plan={plan}
            planCompleted={plan ? isPlanComplete(plan) : false}
            subagents={visibleSubagents}
            subagentTick={subagentTick}
            queue={session?.queue ?? []}
            enabledSkills={session?.enabledSkills ?? []}
          />
        ) : null}
      </box>
      {modal?.kind === "help" ? <HelpModal viewport={viewport} onClose={closeModal} /> : null}
      {modal?.kind === "sessions" ? (
        <SessionsModal
          client={client}
          currentSessionId={session?.id}
          viewport={viewport}
          mode={modal.mode}
          initialQuery={modal.query}
          onSelect={(id) => {
            closeModal();
            void switchSession(id);
          }}
          onDelete={deleteSessionFromModal}
          onNew={() => {
            closeModal();
            void newSession();
          }}
          onClose={closeModal}
        />
      ) : null}
      {modal?.kind === "skills" ? (
        <SkillsModal
          client={client}
          session={session}
          workspace={session?.workspace ?? cwd}
          viewport={viewport}
          initialCreating={modal.creating === true}
          onSessionUpdated={(updated) => applySession(updated, { keepNotices: true })}
          onClose={closeModal}
        />
      ) : null}
      {modal?.kind === "agents" && session ? (
        <AgentsModal
          client={client}
          session={session}
          viewport={viewport}
          onSessionUpdated={(updated) => applySession(updated, { keepNotices: true })}
          onClose={closeModal}
        />
      ) : null}
      {modal?.kind === "queue" && session ? (
        <QueueModal
          client={client}
          session={session}
          viewport={viewport}
          onSessionUpdated={(updated) => applySession(updated, { keepNotices: true })}
          onClose={closeModal}
        />
      ) : null}
      {modal?.kind === "models" && session ? (
        <ModelModal
          client={client}
          providers={providers}
          initialProviderId={session.providerId}
          initialModelId={session.modelId}
          initialQuery={modal.query}
          viewport={viewport}
          onSelect={handleModelSelect}
          onLoaded={handleModelsLoaded}
          onClose={closeModal}
        />
      ) : null}
      {modal?.kind === "message" ? (
        <MessageMenu
          viewport={viewport}
          text={modal.text}
          busy={running || compacting}
          onEdit={(text) => editMessage(modal.messageId, text)}
          onRetract={() => retractMessage(modal.messageId)}
          onClose={closeModal}
        />
      ) : null}
      {modal?.kind === "connect" ? (
        <ConnectModal
          client={client}
          presets={presets}
          initialPresetId={modal.presetId}
          viewport={viewport}
          onConnected={handleConnected}
          onClose={closeModal}
        />
      ) : null}
    </box>
  );
}

function trimCommand(input: string): string {
  const first = input.trim().split(/\s+/)[0] ?? "";
  return first.slice(0, 24);
}
