import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_CONFIG,
  DEFAULT_THINKING_LEVEL,
  appendPlanHistory,
  hasMessageContent,
  isCompletionRun,
  isPlanComplete,
  isThinkingLevel,
  PROVIDER_PRESETS,
} from "@uncensoredcode/protocol";
import type {
  ApprovalDecision,
  ApprovalRequest,
  HealthResponse,
  Message,
  MessageImage,
  Mode,
  ModelListResult,
  Plan,
  PlanUsageSummary,
  ProviderPresetInfo,
  ProviderSummary,
  Session,
  SessionQueueItem,
  SessionSummary,
  StartSubagentInput,
  SubagentSummary,
  UncensoredCodeConfig,
  UncensoredCodeEvent,
  TaskStatus,
  ThinkingLevel,
  Usage,
} from "@uncensoredcode/protocol";
import { UncensoredCodeApiError, UncensoredCodeClient, errorMessage, fallbackModelList, normalizeModelList, resolveConnection } from "../api";
import type { ConfigPatch } from "../api";
import { sortSessions, upsertSummary } from "../lib/sessions";
import { playCompletionSound } from "../lib/completionSound";

export type ToastKind = "error" | "success" | "info" | "warning";

export interface ToastItem {
  id: string;
  kind: ToastKind;
  title: string;
  message?: string;
}

export interface LiveTool {
  id: string;
  name: string;
  arguments: string;
  summary?: string;
  result?: string;
  output?: string;
  outputChars?: number;
  isError?: boolean;
  status: "running" | "done" | "error" | "cancelled";
  startedAt: number;
}

export interface LiveRun {
  sessionId: string;
  runId?: string;
  mode: Mode;
  messageId?: string;
  content: string;
  reasoning: string;
  tools: LiveTool[];
  startedAt: number;
  compacting: boolean;
}

export interface ApprovalState {
  submitting?: boolean;
  decision?: ApprovalDecision;
  resolved?: boolean;
  resolvedAt?: number;
}

export interface DraftSelection {
  providerId: string | null;
  modelId: string | null;
}

export interface PlanTaskPatch {
  title?: string;
  status?: TaskStatus;
}

export interface UncensoredCodeStore {
  phase: "booting" | "offline" | "online";
  offlineDetail: string;
  connectionMode: "tauri" | "browser";
  sse: "idle" | "connecting" | "live" | "reconnecting";
  health?: HealthResponse;
  config: UncensoredCodeConfig;
  configHome?: string;
  providers: ProviderSummary[];
  presets: ProviderPresetInfo[];
  usage: PlanUsageSummary[];
  modelInfo: Record<string, ModelListResult>;
  sessions: SessionSummary[];
  selectedId: string | null;
  session: Session | null;
  sessionLoading: boolean;
  optimistic: Message[];
  liveRuns: Record<string, LiveRun>;
  modes: Record<string, Mode>;
  draftMode: Mode;
  draftThinkingLevel: ThinkingLevel;
  draft: DraftSelection;
  draftWorkspace: string | null;
  approvals: ApprovalRequest[];
  approvalStates: Record<string, ApprovalState>;
  celebrate: Record<string, number>;
  compacting: boolean;
  sending: boolean;
  toasts: ToastItem[];
}

const TOAST_TTL: Record<ToastKind, number> = {
  error: 9000,
  warning: 7000,
  success: 5000,
  info: 6000,
};

const initialState: UncensoredCodeStore = {
  phase: "booting",
  offlineDetail: "",
  connectionMode: "browser",
  sse: "idle",
  config: DEFAULT_CONFIG,
  providers: [],
  presets: PROVIDER_PRESETS,
  usage: [],
  modelInfo: {},
  sessions: [],
  selectedId: null,
  session: null,
  sessionLoading: false,
  optimistic: [],
  liveRuns: {},
  modes: {},
  draftMode: "build",
  draftThinkingLevel: DEFAULT_THINKING_LEVEL,
  draft: { providerId: null, modelId: null },
  draftWorkspace: readStoredWorkspace(),
  approvals: [],
  approvalStates: {},
  celebrate: {},
  compacting: false,
  sending: false,
  toasts: [],
};

const WORKSPACE_KEY = "uncensoredcode.workspace";

function readStoredWorkspace(): string | null {
  try {
    const value = window.localStorage.getItem(WORKSPACE_KEY)?.trim();
    return value || null;
  } catch {
    return null;
  }
}

function storeWorkspace(workspace: string): void {
  try {
    window.localStorage.setItem(WORKSPACE_KEY, workspace);
  } catch {
    void 0;
  }
}

function clearStoredWorkspace(): void {
  try {
    window.localStorage.removeItem(WORKSPACE_KEY);
  } catch {
    void 0;
  }
}

function newId(prefix: string): string {
  const random = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2);
  return `${prefix}-${random}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function toSummary(session: Session | SessionSummary): SessionSummary {
  return {
    id: session.id,
    title: session.title,
    workspace: session.workspace,
    mode: session.mode,
    status: session.status,
    providerId: session.providerId,
    modelId: session.modelId,
    thinkingLevel: isThinkingLevel(session.thinkingLevel) ? session.thinkingLevel : DEFAULT_THINKING_LEVEL,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    plan: session.plan,
    usage: session.usage,
    contextTokens: typeof session.contextTokens === "number" ? session.contextTokens : 0,
    swarm: session.swarm,
    subagents: Array.isArray(session.subagents) ? session.subagents : [],
    access: "full",
    approvedTools: Array.isArray(session.approvedTools) ? session.approvedTools : [],
    outsideDirectories: Array.isArray(session.outsideDirectories) ? session.outsideDirectories : [],
    lastError: session.lastError,
    messageCount: session.messageCount,
  };
}

function normalizeSession(session: Session): Session {
  return {
    ...session,
    planHistory: Array.isArray(session.planHistory) ? session.planHistory : [],
    subagents: Array.isArray(session.subagents) ? session.subagents : [],
    queue: Array.isArray(session.queue) ? session.queue : [],
    thinkingLevel: isThinkingLevel(session.thinkingLevel) ? session.thinkingLevel : DEFAULT_THINKING_LEVEL,
    access: "full",
    approvedTools: Array.isArray(session.approvedTools) ? session.approvedTools : [],
    outsideDirectories: Array.isArray(session.outsideDirectories) ? session.outsideDirectories : [],
    contextTokens: typeof session.contextTokens === "number" ? session.contextTokens : 0,
  };
}

function mergeSummary(session: Session, summary: SessionSummary): Session {
  let planHistory = Array.isArray(session.planHistory) ? session.planHistory : [];
  if (session.plan && !summary.plan && isPlanComplete(session.plan) && !planHistory.some((item) => item.id === session.plan?.id)) {
    planHistory = appendPlanHistory(planHistory, session.plan);
  }
  return {
    ...session,
    title: summary.title,
    workspace: summary.workspace,
    mode: summary.mode,
    status: summary.status,
    providerId: summary.providerId,
    modelId: summary.modelId,
    thinkingLevel: isThinkingLevel(summary.thinkingLevel) ? summary.thinkingLevel : session.thinkingLevel ?? DEFAULT_THINKING_LEVEL,
    updatedAt: summary.updatedAt,
    usage: summary.usage,
    contextTokens: typeof summary.contextTokens === "number" ? summary.contextTokens : session.contextTokens ?? 0,
    lastError: summary.lastError,
    messageCount: summary.messageCount,
    plan: summary.plan,
    planHistory,
    swarm: summary.swarm ?? session.swarm,
    subagents: summary.subagents ?? session.subagents ?? [],
    access: "full",
    approvedTools: Array.isArray(summary.approvedTools) ? summary.approvedTools : session.approvedTools ?? [],
    outsideDirectories: Array.isArray(summary.outsideDirectories) ? summary.outsideDirectories : session.outsideDirectories ?? [],
  };
}

function optimisticMessageKey(message: Pick<Message, "content" | "images">): string {
  const ids = message.images?.map((image) => image.id).join(",") ?? "";
  return `${message.content.trim()}|${ids}`;
}

function reconcileOptimistic(optimistic: Message[], fetched: Message[]): Message[] {
  if (optimistic.length === 0) return optimistic;
  const counts = new Map<string, number>();
  for (const message of fetched) {
    if (message.role !== "user") continue;
    const key = optimisticMessageKey(message);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const kept: Message[] = [];
  for (const message of optimistic) {
    const key = optimisticMessageKey(message);
    const count = counts.get(key) ?? 0;
    if (count > 0) counts.set(key, count - 1);
    else kept.push(message);
  }
  return kept;
}

function emptyLive(sessionId: string, mode: Mode): LiveRun {
  return {
    sessionId,
    mode,
    content: "",
    reasoning: "",
    tools: [],
    startedAt: Date.now(),
    compacting: false,
  };
}

function upsertMessage(messages: Message[], message: Message): Message[] {
  const index = messages.findIndex((item) => item.id === message.id);
  if (index === -1) return [...messages, message];
  const next = [...messages];
  next[index] = { ...next[index], ...message };
  return next;
}

function upsertCompaction(session: Session, compaction: Session["compactions"][number]): Session {
  if (session.compactions.some((item) => item.id === compaction.id)) return session;
  return { ...session, compactions: [...session.compactions, compaction] };
}

function updateSummary(sessions: SessionSummary[], id: string, patch: Partial<SessionSummary>): SessionSummary[] {
  let changed = false;
  const next = sessions.map((item) => {
    if (item.id !== id) return item;
    changed = true;
    return { ...item, ...patch };
  });
  return changed ? next : sessions;
}

function patchLiveRun(liveRuns: Record<string, LiveRun>, sessionId: string, patch: (live: LiveRun) => LiveRun): Record<string, LiveRun> {
  const base = liveRuns[sessionId] ?? emptyLive(sessionId, "build");
  return { ...liveRuns, [sessionId]: patch(base) };
}

function removeLiveRun(liveRuns: Record<string, LiveRun>, sessionId: string): Record<string, LiveRun> {
  if (!liveRuns[sessionId]) return liveRuns;
  const next = { ...liveRuns };
  delete next[sessionId];
  return next;
}

function reduceEvent(prev: UncensoredCodeStore, ev: UncensoredCodeEvent): UncensoredCodeStore {
  const sid = ev.sessionId;
  const isCurrent = (id?: string) => Boolean(id && id === prev.selectedId);

  switch (ev.type) {
    case "session.created":
      return { ...prev, sessions: upsertSummary(prev.sessions, ev.session) };

    case "session.updated": {
      const summary = ev.session;
      let modes = prev.modes;
      if (prev.modes[summary.id] !== "swarm") {
        modes = { ...prev.modes, [summary.id]: summary.mode };
      }
      const next: UncensoredCodeStore = {
        ...prev,
        sessions: upsertSummary(prev.sessions, summary),
        modes,
      };
      if (prev.session && prev.session.id === summary.id) {
        next.session = mergeSummary(prev.session, summary);
      }
      return next;
    }

    case "session.rewound": {
      const session = normalizeSession(ev.session);
      const sid = session.id;
      const isSelected = prev.selectedId === sid;
      const celebrate = { ...prev.celebrate };
      delete celebrate[sid];
      const next: UncensoredCodeStore = {
        ...prev,
        sessions: upsertSummary(prev.sessions, session),
        modes: { ...prev.modes, [sid]: session.mode },
        celebrate,
        liveRuns: removeLiveRun(prev.liveRuns, sid),
      };
      if (isSelected) {
        next.session = session;
        next.optimistic = reconcileOptimistic(prev.optimistic, session.messages);
        next.sessionLoading = false;
      }
      return next;
    }

    case "session.deleted": {
      const modes = { ...prev.modes };
      delete modes[ev.sessionId];
      const next: UncensoredCodeStore = {
        ...prev,
        sessions: prev.sessions.filter((item) => item.id !== ev.sessionId),
        modes,
        liveRuns: removeLiveRun(prev.liveRuns, ev.sessionId),
      };
      if (prev.selectedId === ev.sessionId) {
        next.selectedId = null;
        next.session = null;
        next.optimistic = [];
        next.sessionLoading = false;
      }
      return next;
    }

    case "run.started": {
      if (!sid) return prev;
      if (ev.kind === "subagent") return prev;
      const liveRuns = patchLiveRun(prev.liveRuns, sid, (live) => ({
        ...live,
        mode: ev.mode,
        runId: ev.runId ?? live.runId,
        startedAt: live.startedAt || Date.now(),
      }));
      const modes = prev.modes[sid] === "swarm" ? prev.modes : { ...prev.modes, [sid]: ev.mode };
      const titlePatch = ev.title && prev.sessions.find((item) => item.id === sid)?.title === "New session" ? { title: ev.title } : {};
      return {
        ...prev,
        liveRuns,
        modes,
        sessions: updateSummary(prev.sessions, sid, { status: "running", ...titlePatch }),
        session: prev.session && prev.session.id === sid ? { ...prev.session, status: "running", ...titlePatch } : prev.session,
      };
    }

    case "message.started": {
      if (!sid) return prev;
      const liveRuns = patchLiveRun(prev.liveRuns, sid, (live) => {
        if (live.messageId === ev.messageId) return live;
        return { ...live, messageId: ev.messageId, content: "", reasoning: "" };
      });
      return { ...prev, liveRuns };
    }

    case "message.delta": {
      if (!sid) return prev;
      const liveRuns = patchLiveRun(prev.liveRuns, sid, (live) => {
        const reset = live.messageId !== undefined && live.messageId !== ev.messageId;
        return {
          ...live,
          messageId: ev.messageId,
          content: (reset ? "" : live.content) + ev.delta,
          reasoning: reset ? "" : live.reasoning,
        };
      });
      return { ...prev, liveRuns };
    }

    case "reasoning.delta": {
      if (!sid) return prev;
      const liveRuns = patchLiveRun(prev.liveRuns, sid, (live) => {
        const reset = live.messageId !== undefined && live.messageId !== ev.messageId;
        return {
          ...live,
          messageId: ev.messageId,
          content: reset ? "" : live.content,
          reasoning: (reset ? "" : live.reasoning) + ev.delta,
        };
      });
      return { ...prev, liveRuns };
    }

    case "message.completed": {
      if (!sid) return prev;
      const next: UncensoredCodeStore = { ...prev };
      if (isCurrent(sid)) {
        const base = prev.session ?? null;
        if (base) next.session = { ...base, messages: upsertMessage(base.messages, ev.message) };
      }
      const live = prev.liveRuns[sid];
      if (live && (!live.messageId || live.messageId === ev.message.id)) {
        next.liveRuns = patchLiveRun(prev.liveRuns, sid, (current) => ({
          ...current,
          messageId: undefined,
          content: "",
          reasoning: "",
        }));
      }
      return next;
    }

    case "tool.started": {
      if (!sid) return prev;
      const liveRuns = patchLiveRun(prev.liveRuns, sid, (live) => {
        const tool: LiveTool = {
          id: ev.toolCallId,
          name: ev.name,
          arguments: ev.arguments,
          summary: ev.summary,
          status: "running",
          startedAt: Date.now(),
        };
        const exists = live.tools.some((item) => item.id === ev.toolCallId);
        return { ...live, tools: exists ? live.tools.map((item) => (item.id === ev.toolCallId ? { ...item, ...tool } : item)) : [...live.tools, tool] };
      });
      return { ...prev, liveRuns };
    }

    case "tool.delta": {
      if (!sid) return prev;
      const live = prev.liveRuns[sid];
      if (!live || !live.tools.some((item) => item.id === ev.toolCallId && item.status === "running")) return prev;
      const liveRuns = patchLiveRun(prev.liveRuns, sid, (current) => ({
        ...current,
        tools: current.tools.map((item) => {
          if (item.id !== ev.toolCallId || item.status !== "running") return item;
          const output = `${item.output ?? ""}${ev.delta}`;
          return {
            ...item,
            output: output.length > 24000 ? output.slice(-24000) : output,
            outputChars: (item.outputChars ?? 0) + ev.delta.length,
          };
        }),
      }));
      return { ...prev, liveRuns };
    }

    case "tool.completed": {
      if (!sid) return prev;
      const live = prev.liveRuns[sid];
      if (!live || !live.tools.some((item) => item.id === ev.toolCallId)) return prev;
      const liveRuns = patchLiveRun(prev.liveRuns, sid, (current) => ({
        ...current,
        tools: current.tools.map((item) =>
          item.id === ev.toolCallId
            ? {
                ...item,
                result: ev.result,
                isError: ev.isError,
                status: ev.interrupted === "cancelled" ? ("cancelled" as const) : ev.isError ? ("error" as const) : ("done" as const),
              }
            : item,
        ),
      }));
      return { ...prev, liveRuns };
    }

    case "approval.requested": {
      if (!sid) return prev;
      const exists = prev.approvals.some((item) => item.id === ev.approval.id);
      return {
        ...prev,
        approvals: exists ? prev.approvals.map((item) => (item.id === ev.approval.id ? ev.approval : item)) : [...prev.approvals, ev.approval],
        approvalStates: { ...prev.approvalStates, [ev.approval.id]: {} },
        sessions: updateSummary(prev.sessions, sid, { status: "waiting" }),
        session: prev.session && prev.session.id === sid ? { ...prev.session, status: "waiting" } : prev.session,
      };
    }

    case "approval.resolved": {
      const approval = prev.approvals.find((item) => item.id === ev.approvalId);
      if (!approval) return prev;
      const next: UncensoredCodeStore = {
        ...prev,
        approvalStates: {
          ...prev.approvalStates,
          [ev.approvalId]: { decision: ev.decision, resolved: true, resolvedAt: Date.now() },
        },
      };
      const summary = prev.sessions.find((item) => item.id === approval.sessionId);
      if (summary && summary.status === "waiting") {
        return {
          ...next,
          sessions: updateSummary(next.sessions, approval.sessionId, { status: "running" }),
          session: next.session && next.session.id === approval.sessionId ? { ...next.session, status: "running" } : next.session,
        };
      }
      return next;
    }

    case "plan.updated": {
      if (!sid) return prev;
      const next: UncensoredCodeStore = {
        ...prev,
        sessions: updateSummary(prev.sessions, sid, { plan: ev.plan }),
      };
      if (isCurrent(sid) && prev.session) {
        next.session = { ...prev.session, plan: ev.plan };
      }
      return next;
    }

    case "plan.cleared": {
      if (!sid) return prev;
      const next: UncensoredCodeStore = {
        ...prev,
        sessions: updateSummary(prev.sessions, sid, { plan: undefined }),
      };
      if (isCurrent(sid) && prev.session) {
        next.session = {
          ...prev.session,
          plan: undefined,
          planHistory: appendPlanHistory(prev.session.planHistory, ev.plan),
        };
      }
      return next;
    }

    case "compaction.started": {
      if (!sid) return prev;
      const liveRuns = patchLiveRun(prev.liveRuns, sid, (live) => ({ ...live, compacting: true, startedAt: live.startedAt || Date.now() }));
      return { ...prev, liveRuns };
    }

    case "compaction.completed": {
      if (!sid) return prev;
      const next: UncensoredCodeStore = { ...prev };
      if (prev.liveRuns[sid]) {
        next.liveRuns = patchLiveRun(prev.liveRuns, sid, (live) => ({ ...live, compacting: false }));
      }
      if (isCurrent(sid) && prev.session) {
        next.session = upsertCompaction(prev.session, ev.compaction);
      }
      return next;
    }

    case "usage.updated": {
      if (!sid) return prev;
      const usage: Usage = ev.usage;
      const next: UncensoredCodeStore = { ...prev, sessions: updateSummary(prev.sessions, sid, { usage }) };
      if (isCurrent(sid) && prev.session) next.session = { ...prev.session, usage };
      return next;
    }

    case "plan.usage.updated": {
      const exists = prev.usage.some((item) => item.providerId === ev.providerId);
      const usage = exists
        ? prev.usage.map((item) => (item.providerId === ev.providerId ? ev.summary : item))
        : [...prev.usage, ev.summary];
      return { ...prev, usage };
    }

    case "swarm.updated": {
      if (!sid) return prev;
      const terminal = ["done", "partial", "failed", "cancelled"].includes(ev.swarm.status);
      const next: UncensoredCodeStore = {
        ...prev,
        sessions: updateSummary(prev.sessions, sid, { swarm: ev.swarm }),
      };
      if (isCurrent(sid) && prev.session) next.session = { ...prev.session, swarm: ev.swarm };
      const live = prev.liveRuns[sid];
      if (!terminal && (!live || live.mode !== "swarm")) {
        next.liveRuns = {
          ...prev.liveRuns,
          [sid]: live ? { ...live, mode: "swarm" } : { ...emptyLive(sid, "swarm"), runId: ev.runId },
        };
      }
      if (terminal && live) {
        next.liveRuns = patchLiveRun(prev.liveRuns, sid, (current) => ({ ...current, compacting: false }));
      }
      return next;
    }

    case "queue.updated": {
      if (!sid) return prev;
      const queue = ev.queue;
      return {
        ...prev,
        session: prev.session && prev.session.id === sid ? { ...prev.session, queue } : prev.session,
      };
    }

    case "subagent.updated": {
      if (!sid) return prev;
      const agent = ev.subagent;
      const upsertAgents = (agents: SubagentSummary[] | undefined) => {
        const list = agents ?? [];
        return list.some((item) => item.id === agent.id) ? list.map((item) => (item.id === agent.id ? agent : item)) : [...list, agent];
      };
      return {
        ...prev,
        sessions: prev.sessions.map((item) => (item.id === sid ? { ...item, subagents: upsertAgents(item.subagents) } : item)),
        session: prev.session && prev.session.id === sid ? { ...prev.session, subagents: upsertAgents(prev.session.subagents) } : prev.session,
      };
    }

    case "run.completed": {
      if (!sid) return prev;
      if (ev.kind === "subagent") return prev;
      const failed = ev.status === "error";
      const completed = isCompletionRun(ev.kind, ev.status);
      let celebrate = prev.celebrate;
      if (completed) celebrate = { ...prev.celebrate, [sid]: Date.now() };
      const next: UncensoredCodeStore = {
        ...prev,
        liveRuns: removeLiveRun(prev.liveRuns, sid),
        celebrate,
        approvals: prev.approvals.filter((item) => item.sessionId !== sid || !prev.approvalStates[item.id]?.resolved),
        sessions: updateSummary(prev.sessions, sid, { status: failed ? "error" : "idle", lastError: failed ? (ev.error ?? "Run failed") : undefined }),
      };
      if (prev.session && prev.session.id === sid) {
        const messages = ev.messageId && ev.stats
          ? prev.session.messages.map((message) => (message.id === ev.messageId ? { ...message, runStats: ev.stats } : message))
          : prev.session.messages;
        next.session = { ...prev.session, messages, status: failed ? "error" : "idle", lastError: failed ? (ev.error ?? "Run failed") : undefined };
      }
      return next;
    }

    case "notice":
    case "error":
      return prev;

    default:
      return prev;
  }
}

function resolveDraftSelection(state: UncensoredCodeStore): { providerId: string; modelId: string } | null {
  const providers = state.providers;
  if (providers.length === 0) return null;
  const pick = (providerId?: string | null, modelId?: string | null): { providerId: string; modelId: string } | null => {
    if (!providerId) return null;
    const provider = providers.find((item) => item.id === providerId);
    if (!provider) return null;
    if (modelId && modelId.trim()) return { providerId: provider.id, modelId: modelId.trim() };
    const known = state.modelInfo[provider.id]?.models.map((model) => model.id) ?? [];
    const model = provider.defaultModel || provider.models[0] || known[0] || "";
    if (!model) return null;
    return { providerId: provider.id, modelId: model };
  };
  return (
    pick(state.draft.providerId, state.draft.modelId) ??
    pick(state.config.defaultProviderId, state.config.defaultModelId) ??
    pick(providers[0].id, providers[0].defaultModel ?? providers[0].models[0]) ??
    null
  );
}

export function useUncensoredCode() {
  const [state, setState] = useState<UncensoredCodeStore>(initialState);
  const [client, setClient] = useState<UncensoredCodeClient | null>(null);
  const stateRef = useRef(state);
  const clientRef = useRef<UncensoredCodeClient | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const explicitNewRef = useRef(false);
  const connectingRef = useRef(false);
  const sendingRef = useRef(false);
  const queueingRef = useRef(false);
  const loadSeqRef = useRef(0);
  const refreshTimerRef = useRef<number | null>(null);
  const toastTimersRef = useRef<number[]>([]);
  const soundEnabledRef = useRef(true);
  const soundTimerRef = useRef<{ timer: number; sessionId: string } | null>(null);

  useEffect(() => {
    stateRef.current = state;
    selectedIdRef.current = state.selectedId;
    soundEnabledRef.current = state.config.completionSound !== false;
  }, [state]);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current) window.clearTimeout(refreshTimerRef.current);
      if (soundTimerRef.current) window.clearTimeout(soundTimerRef.current.timer);
      soundTimerRef.current = null;
      for (const timer of toastTimersRef.current) window.clearTimeout(timer);
    };
  }, []);

  const dismissToast = useCallback((id: string) => {
    setState((prev) => ({ ...prev, toasts: prev.toasts.filter((toast) => toast.id !== id) }));
  }, []);

  const pushToast = useCallback(
    (kind: ToastKind, title: string, message?: string) => {
      const id = newId("toast");
      setState((prev) => ({ ...prev, toasts: [...prev.toasts.slice(-4), { id, kind, title, message }] }));
      const timer = window.setTimeout(() => {
        setState((prev) => ({ ...prev, toasts: prev.toasts.filter((toast) => toast.id !== id) }));
      }, TOAST_TTL[kind]);
      toastTimersRef.current.push(timer);
    },
    [],
  );

  const hydrateSession = useCallback(
    async (id: string, opts?: { silent?: boolean }) => {
      const currentClient = clientRef.current;
      if (!currentClient) return;
      const seq = ++loadSeqRef.current;
      if (!opts?.silent) {
        setState((prev) => ({ ...prev, sessionLoading: true }));
      }
      try {
        const session = normalizeSession(await currentClient.session(id));
        if (loadSeqRef.current !== seq || selectedIdRef.current !== id) return;
        storeWorkspace(session.workspace);
        setState((prev) => {
          const override = prev.modes[id];
          const mode: Mode = override === "swarm" ? "swarm" : session.mode;
          return {
            ...prev,
            session,
            sessionLoading: false,
            optimistic: reconcileOptimistic(prev.optimistic, session.messages),
            modes: { ...prev.modes, [id]: mode },
            sessions: upsertSummary(prev.sessions, toSummary(session)),
            draftWorkspace: session.workspace,
          };
        });
      } catch (error) {
        if (loadSeqRef.current !== seq) return;
        if (error instanceof UncensoredCodeApiError && error.status === 404) {
          setState((prev) => ({
            ...prev,
            selectedId: prev.selectedId === id ? null : prev.selectedId,
            session: prev.session?.id === id ? null : prev.session,
            sessionLoading: false,
            sessions: prev.sessions.filter((item) => item.id !== id),
          }));
          if (selectedIdRef.current === id) selectedIdRef.current = null;
          pushToast("warning", "Session not found", "It may have been deleted.");
          return;
        }
        setState((prev) => ({ ...prev, sessionLoading: false }));
        pushToast("error", "Couldn't load session", errorMessage(error));
      }
    },
    [pushToast],
  );

  const scheduleRefresh = useCallback(
    (sessionId: string, delay = 250) => {
      if (refreshTimerRef.current) window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = window.setTimeout(() => {
        refreshTimerRef.current = null;
        if (selectedIdRef.current === sessionId) void hydrateSession(sessionId, { silent: true });
      }, delay);
    },
    [hydrateSession],
  );

  const hydrateModelInfo = useCallback(async (target: UncensoredCodeClient, providers: ProviderSummary[]) => {
    await Promise.all(
      providers.map(async (provider) => {
        try {
          const raw = await target.providerModels(provider.id);
          const list = normalizeModelList(raw, provider);
          setState((prev) => (prev.providers.some((item) => item.id === provider.id) ? { ...prev, modelInfo: { ...prev.modelInfo, [provider.id]: list } } : prev));
        } catch {
          const list = fallbackModelList(provider, "Model details are unavailable right now.");
          setState((prev) => (prev.modelInfo[provider.id] ? prev : { ...prev, modelInfo: { ...prev.modelInfo, [provider.id]: list } }));
        }
      }),
    );
  }, []);

  const loadSessionsList = useCallback(async (target: UncensoredCodeClient): Promise<SessionSummary[]> => {
    const res = await target.sessions();
    const sessions = sortSessions(res.sessions ?? []);
    setState((prev) => ({ ...prev, sessions }));
    return sessions;
  }, []);

  const bootstrap = useCallback(
    async (target: UncensoredCodeClient) => {
      const [configResult, providersResult, sessionsResult, usageResult] = await Promise.allSettled([
        target.config(),
        target.providers(),
        target.sessions(),
        target.usage(),
      ]);
      let config: UncensoredCodeConfig = DEFAULT_CONFIG;
      let configHome: string | undefined;
      let presets: ProviderPresetInfo[] = PROVIDER_PRESETS;
      let providers: ProviderSummary[] = [];
      let sessions: SessionSummary[] = [];
      let usage: PlanUsageSummary[] = usageResult.status === "fulfilled" ? (usageResult.value.providers ?? []) : [];

      if (configResult.status === "fulfilled") {
        config = configResult.value.config ?? DEFAULT_CONFIG;
        configHome = configResult.value.home;
      } else {
        pushToast("error", "Couldn't load configuration", errorMessage(configResult.reason));
      }
      if (providersResult.status === "fulfilled") {
        providers = providersResult.value.providers ?? [];
        if (providersResult.value.presets?.length) presets = providersResult.value.presets;
      } else {
        pushToast("error", "Couldn't load providers", errorMessage(providersResult.reason));
      }
      if (sessionsResult.status === "fulfilled") {
        sessions = sortSessions(sessionsResult.value.sessions ?? []);
      } else {
        pushToast("error", "Couldn't load sessions", errorMessage(sessionsResult.reason));
      }

      const prev = stateRef.current;
      const previousSelected = selectedIdRef.current;
      let selectedId: string | null;
      if (previousSelected && sessions.some((item) => item.id === previousSelected)) selectedId = previousSelected;
      else if (!previousSelected && explicitNewRef.current) selectedId = null;
      else selectedId = sessions[0]?.id ?? null;

      const firstProvider = providers.find((item) => item.id === config.defaultProviderId) ?? providers[0];
      const draft: DraftSelection =
        prev.draft.providerId && providers.some((item) => item.id === prev.draft.providerId)
          ? prev.draft
          : {
              providerId: firstProvider?.id ?? null,
              modelId: firstProvider ? (config.defaultProviderId === firstProvider.id ? (config.defaultModelId ?? firstProvider.defaultModel ?? firstProvider.models[0] ?? null) : (firstProvider.defaultModel ?? firstProvider.models[0] ?? null)) : null,
            };

      const selectedWorkspace = selectedId ? sessions.find((item) => item.id === selectedId)?.workspace : undefined;
      let draftWorkspace = selectedWorkspace ?? prev.draftWorkspace ?? readStoredWorkspace();
      if (!selectedId && draftWorkspace) {
        try {
          await target.listDirectories(draftWorkspace);
        } catch {
          draftWorkspace = null;
          clearStoredWorkspace();
        }
      }
      if (draftWorkspace) storeWorkspace(draftWorkspace);
      selectedIdRef.current = selectedId;
      setState((current) => ({
        ...current,
        config,
        configHome,
        presets,
        providers,
        usage,
        sessions,
        selectedId,
        draft,
        draftWorkspace,
        session: selectedId && current.session?.id === selectedId ? current.session : null,
        modes: selectedId ? { ...current.modes, [selectedId]: current.modes[selectedId] ?? sessions.find((item) => item.id === selectedId)?.mode ?? "build" } : current.modes,
        modelInfo: Object.fromEntries(Object.entries(current.modelInfo).filter(([key]) => providers.some((item) => item.id === key))),
      }));

      if (selectedId) void hydrateSession(selectedId);
      void hydrateModelInfo(target, providers);
    },
    [hydrateModelInfo, hydrateSession, pushToast],
  );

  const markOffline = useCallback((detail: string) => {
    clientRef.current = null;
    setClient(null);
    setState((prev) => ({ ...prev, phase: "offline", offlineDetail: detail, sse: "idle", sessionLoading: false }));
  }, []);

  const connect = useCallback(async () => {
    if (connectingRef.current) return;
    connectingRef.current = true;
    try {
      const connection = await resolveConnection();
      const target = new UncensoredCodeClient(connection);
      const health = await target.health();
      clientRef.current = target;
      setState((prev) => ({
        ...prev,
        offlineDetail: "",
        health,
        connectionMode: connection.mode,
      }));
      try {
        await bootstrap(target);
      } catch (error) {
        pushToast("error", "Couldn't load UncensoredCode data", errorMessage(error));
      }
      setClient(target);
      setState((prev) => ({
        ...prev,
        phase: "online",
        health,
        sse: "connecting",
        sessionLoading: Boolean(selectedIdRef.current) && !prev.session,
      }));
    } catch (error) {
      clientRef.current = null;
      setClient(null);
      setState((prev) => ({
        ...prev,
        phase: "offline",
        offlineDetail: errorMessage(error),
        sse: "idle",
        sessionLoading: false,
      }));
    } finally {
      connectingRef.current = false;
    }
  }, [bootstrap]);

  useEffect(() => {
    void connect();
  }, [connect]);

  useEffect(() => {
    if (state.phase !== "offline") return;
    const timer = window.setInterval(() => {
      void connect();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [state.phase, connect]);

  const applyEventRef = useRef<(ev: UncensoredCodeEvent) => void>(() => undefined);

  const applyEvent = useCallback(
    (ev: UncensoredCodeEvent) => {
      setState((prev) => reduceEvent(prev, ev));
      const sid = ev.sessionId;
      const current = () => Boolean(sid && sid === selectedIdRef.current);

      switch (ev.type) {
        case "run.started": {
          if (ev.kind !== "subagent" && sid && soundTimerRef.current?.sessionId === sid) {
            window.clearTimeout(soundTimerRef.current.timer);
            soundTimerRef.current = null;
          }
          break;
        }
        case "run.completed": {
          if (!sid) break;
          if (current()) scheduleRefresh(sid, 90);
          if (isCompletionRun(ev.kind, ev.status) && !ev.queueContinues && soundEnabledRef.current) {
            if (soundTimerRef.current) window.clearTimeout(soundTimerRef.current.timer);
            const timer = window.setTimeout(() => {
              if (soundTimerRef.current?.timer === timer) soundTimerRef.current = null;
              playCompletionSound();
            }, 320);
            soundTimerRef.current = { timer, sessionId: sid };
          }
          if (ev.status === "error") pushToast("error", "Run failed", ev.error ?? "The run ended with an error.");
          if (ev.status === "completed") {
            window.setTimeout(() => {
              setState((prev) => {
                if (!prev.celebrate[sid]) return prev;
                const celebrate = { ...prev.celebrate };
                delete celebrate[sid];
                return { ...prev, celebrate };
              });
            }, 5000);
          }
          break;
        }
        case "message.completed":
          if (current()) scheduleRefresh(ev.sessionId as string, 140);
          break;
        case "tool.completed":
          if (current()) scheduleRefresh(ev.sessionId as string, 260);
          break;
        case "plan.updated":
        case "plan.cleared":
          if (current()) scheduleRefresh(ev.sessionId as string, 320);
          break;
        case "compaction.completed":
          if (current()) scheduleRefresh(ev.sessionId as string, 200);
          break;
        case "swarm.updated": {
          if (current()) scheduleRefresh(ev.sessionId as string, 280);
          if (sid && ["done", "partial", "failed", "cancelled"].includes(ev.swarm.status)) {
            window.setTimeout(() => {
              setState((prev) => {
                const live = prev.liveRuns[sid];
                if (!live || live.mode !== "swarm") return prev;
                const summary = prev.sessions.find((item) => item.id === sid);
                if (summary && (summary.status === "running" || summary.status === "waiting")) return prev;
                const swarm = prev.session?.id === sid ? prev.session.swarm : summary?.swarm;
                if (swarm && !["done", "partial", "failed", "cancelled"].includes(swarm.status)) return prev;
                return { ...prev, liveRuns: removeLiveRun(prev.liveRuns, sid) };
              });
            }, 3200);
          }
          break;
        }
        case "session.updated": {
          if (current()) scheduleRefresh(ev.sessionId as string, 450);
          if (sid && (ev.session.status === "idle" || ev.session.status === "error")) {
            window.setTimeout(() => {
              setState((prev) => {
                const live = prev.liveRuns[sid];
                if (!live || live.compacting || live.tools.some((tool) => tool.status === "running")) return prev;
                const summary = prev.sessions.find((item) => item.id === sid);
                const status = prev.session?.id === sid ? prev.session.status : summary?.status;
                if (status !== "idle" && status !== "error") return prev;
                return { ...prev, liveRuns: removeLiveRun(prev.liveRuns, sid) };
              });
            }, 2800);
          }
          break;
        }
        case "session.deleted": {
          if (selectedIdRef.current === ev.sessionId) {
            const next = sortSessions(stateRef.current.sessions.filter((item) => item.id !== ev.sessionId))[0];
            if (next) {
              selectedIdRef.current = next.id;
              loadSeqRef.current++;
              setState((prev) => (prev.selectedId === null ? { ...prev, selectedId: next.id, sessionLoading: true } : prev));
              void hydrateSession(next.id);
            }
          }
          break;
        }
        case "notice": {
          const kind: ToastKind = ev.level === "warning" ? "warning" : ev.level === "error" ? "error" : ev.level === "success" ? "success" : "info";
          pushToast(kind, ev.message);
          break;
        }
        case "error":
          pushToast("error", ev.message, ev.code);
          break;
        default:
          break;
      }
    },
    [hydrateSession, pushToast, scheduleRefresh],
  );

  applyEventRef.current = applyEvent;

  const resync = useCallback(async () => {
    const target = clientRef.current;
    if (!target) return;
    try {
      await loadSessionsList(target);
    } catch {
      void 0;
    }
    const id = selectedIdRef.current;
    if (id) void hydrateSession(id, { silent: true });
  }, [hydrateSession, loadSessionsList]);

  const resyncRef = useRef(resync);
  resyncRef.current = resync;

  useEffect(() => {
    if (state.phase !== "online" || !client) return;
    let cancelled = false;
    const controller = new AbortController();
    let hadConnection = false;

    const setSse = (value: UncensoredCodeStore["sse"]) => {
      if (cancelled) return;
      setState((prev) => (prev.sse === value ? prev : { ...prev, sse: value }));
    };

    const run = async () => {
      let attempt = 0;
      while (!cancelled && !controller.signal.aborted) {
        try {
          setSse("connecting");
          const response = await client.openEvents(controller.signal);
          if (!response.ok || !response.body) throw new Error(`Event stream failed (${response.status})`);
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          setSse("live");
          if (hadConnection) void resyncRef.current();
          hadConnection = true;
          attempt = 0;

          while (!cancelled && !controller.signal.aborted) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let match = buffer.match(/\r?\n\r?\n/);
            while (match && match.index !== undefined) {
              const raw = buffer.slice(0, match.index);
              buffer = buffer.slice(match.index + match[0].length);
              const data = raw
                .split(/\r?\n/)
                .filter((line) => line.startsWith("data:"))
                .map((line) => line.slice(5).trimStart())
                .join("\n");
              if (data) {
                try {
                  applyEventRef.current(JSON.parse(data) as UncensoredCodeEvent);
                } catch {
                  void 0;
                }
              }
              match = buffer.match(/\r?\n\r?\n/);
            }
          }
        } catch {
          if (cancelled || controller.signal.aborted) break;
        }
        if (cancelled || controller.signal.aborted) break;
        setSse("reconnecting");
        attempt += 1;
        const healthy = await client
          .health()
          .then(() => true)
          .catch(() => false);
        if (cancelled || controller.signal.aborted) break;
        if (!healthy) {
          markOffline("The daemon stopped responding. Waiting for it to come back…");
          break;
        }
        const delay = Math.min(15000, 600 * 2 ** Math.min(attempt - 1, 5)) + Math.random() * 250;
        await sleep(delay);
      }
    };

    void run();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [state.phase, client, markOffline]);

  const selectSession = useCallback(
    (id: string | null) => {
      explicitNewRef.current = id === null;
      selectedIdRef.current = id;
      loadSeqRef.current++;
      if (id === null) {
        setState((prev) => ({
          ...prev,
          selectedId: null,
          session: null,
          sessionLoading: false,
          optimistic: [],
          approvals: [],
        }));
        return;
      }
      const current = stateRef.current;
      const same = current.session?.id === id;
      const summary = current.sessions.find((item) => item.id === id);
      const workspace = summary?.workspace ?? (same ? current.session?.workspace : undefined);
      if (workspace) storeWorkspace(workspace);
      setState((prev) => ({
        ...prev,
        selectedId: id,
        session: same ? prev.session : null,
        sessionLoading: !same,
        optimistic: same ? prev.optimistic : [],
        approvals: prev.approvals.filter((item) => item.sessionId === id),
        modes: { ...prev.modes, [id]: prev.modes[id] ?? summary?.mode ?? "build" },
        draft: summary ? { providerId: summary.providerId, modelId: summary.modelId } : prev.draft,
        draftWorkspace: workspace ?? prev.draftWorkspace,
      }));
      void hydrateSession(id, { silent: same });
    },
    [hydrateSession],
  );

  const newChat = useCallback(() => {
    const current = stateRef.current;
    const mode = current.selectedId ? (current.modes[current.selectedId] ?? "build") : current.draftMode;
    const workspace =
      current.session?.workspace ??
      (current.selectedId ? current.sessions.find((item) => item.id === current.selectedId)?.workspace : undefined) ??
      current.draftWorkspace ??
      readStoredWorkspace();
    if (workspace) storeWorkspace(workspace);
    selectedIdRef.current = null;
    explicitNewRef.current = true;
    loadSeqRef.current++;
    setState((prev) => ({
      ...prev,
      selectedId: null,
      session: null,
      sessionLoading: false,
      optimistic: [],
      approvals: [],
      draftMode: mode === "swarm" ? prev.draftMode : mode,
      draftWorkspace: workspace,
    }));
  }, []);

  const setWorkspace = useCallback((rawWorkspace: string) => {
    const workspace = rawWorkspace.trim();
    if (!workspace) return;
    storeWorkspace(workspace);
    const current = stateRef.current;
    if (!current.selectedId) {
      setState((prev) => ({ ...prev, draftWorkspace: workspace }));
      return;
    }
    const mode = current.modes[current.selectedId] ?? current.session?.mode ?? "build";
    selectedIdRef.current = null;
    explicitNewRef.current = true;
    loadSeqRef.current++;
    setState((prev) => ({
      ...prev,
      selectedId: null,
      session: null,
      sessionLoading: false,
      optimistic: [],
      approvals: [],
      draftMode: mode === "swarm" ? prev.draftMode : mode,
      draftWorkspace: workspace,
    }));
  }, []);

  const applyReturnedSession = useCallback((id: string, rawSession: Session) => {
    const session = normalizeSession(rawSession);
    setState((prev) => {
      const override = prev.modes[id];
      const mode: Mode = override ?? session.mode;
      const next: UncensoredCodeStore = {
        ...prev,
        sessions: upsertSummary(prev.sessions, toSummary(session)),
        modes: { ...prev.modes, [id]: mode },
        draft: { providerId: session.providerId, modelId: session.modelId },
      };
      if (prev.selectedId === id) {
        next.session = session;
        next.optimistic = reconcileOptimistic(prev.optimistic, session.messages);
        next.sessionLoading = false;
      }
      return next;
    });
  }, []);

  const setDraftMode = useCallback((mode: Mode) => {
    setState((prev) => ({ ...prev, draftMode: mode }));
  }, []);

  const setMode = useCallback(
    async (mode: Mode) => {
      const id = selectedIdRef.current;
      const target = clientRef.current;
      if (!id) {
        setDraftMode(mode);
        return;
      }
      if (!target) return;
      const previous = stateRef.current.modes[id] ?? stateRef.current.session?.mode ?? "build";
      setState((prev) => ({
        ...prev,
        modes: { ...prev.modes, [id]: mode },
        sessions: updateSummary(prev.sessions, id, { mode: mode === "swarm" ? prev.sessions.find((item) => item.id === id)?.mode ?? "build" : mode }),
      }));
      if (mode === "swarm") return;
      try {
        const session = await target.updateSession(id, { mode });
        applyReturnedSession(id, session);
      } catch (error) {
        pushToast("error", "Couldn't switch mode", errorMessage(error));
        setState((prev) => ({ ...prev, modes: { ...prev.modes, [id]: previous } }));
        void hydrateSession(id, { silent: true });
      }
    },
    [applyReturnedSession, hydrateSession, pushToast, setDraftMode],
  );

  const setModel = useCallback(
    async (providerId: string, modelId: string) => {
      setState((prev) => ({ ...prev, draft: { providerId, modelId } }));
      const id = selectedIdRef.current;
      const target = clientRef.current;
      if (!id || !target) return;
      setState((prev) => ({
        ...prev,
        sessions: updateSummary(prev.sessions, id, { providerId, modelId }),
        session: prev.session && prev.session.id === id ? { ...prev.session, providerId, modelId } : prev.session,
      }));
      try {
        const session = await target.updateSession(id, { providerId, modelId });
        applyReturnedSession(id, session);
      } catch (error) {
        pushToast("error", "Couldn't switch model", errorMessage(error));
        void hydrateSession(id, { silent: true });
      }
    },
    [applyReturnedSession, hydrateSession, pushToast],
  );

  const setThinkingLevel = useCallback(
    async (thinkingLevel: ThinkingLevel): Promise<boolean> => {
      const id = selectedIdRef.current;
      const target = clientRef.current;
      if (!id || !target) {
        setState((prev) => ({ ...prev, draftThinkingLevel: thinkingLevel }));
        return true;
      }
      setState((prev) => ({
        ...prev,
        sessions: updateSummary(prev.sessions, id, { thinkingLevel }),
        session: prev.session && prev.session.id === id ? { ...prev.session, thinkingLevel } : prev.session,
      }));
      try {
        const session = await target.updateSession(id, { thinkingLevel });
        applyReturnedSession(id, session);
        return true;
      } catch (error) {
        pushToast("error", "Couldn't change thinking level", errorMessage(error));
        void hydrateSession(id, { silent: true });
        return false;
      }
    },
    [applyReturnedSession, hydrateSession, pushToast],
  );

  const send = useCallback(
    async (rawText: string, rawImages?: MessageImage[]): Promise<boolean> => {
      const text = rawText.trim();
      const images = rawImages && rawImages.length > 0 ? rawImages : undefined;
      const target = clientRef.current;
      if (!hasMessageContent(text, images) || !target || sendingRef.current) return false;
      const current = stateRef.current;
      const previewMode: Mode = selectedIdRef.current ? (current.modes[selectedIdRef.current] ?? current.session?.mode ?? "build") : current.draftMode;
      if (previewMode === "swarm" && images) {
        pushToast("error", "Images aren't supported in Swarm mode", "Switch to Build or Plan to send images.");
        return false;
      }
      sendingRef.current = true;
      setState((prev) => ({ ...prev, sending: true }));
      let sessionId = selectedIdRef.current;
      let createdNew = false;
      try {
        const mode: Mode = sessionId ? (current.modes[sessionId] ?? current.session?.mode ?? "build") : current.draftMode;

        if (!sessionId) {
          const selection = resolveDraftSelection(current);
          if (!selection) {
            pushToast("error", "No model available", "Add a provider and model in Settings before sending a message.");
            return false;
          }
          const workspace = current.draftWorkspace?.trim() || readStoredWorkspace();
          if (!workspace) {
            pushToast("info", "Choose a project folder", "Pick the folder you want UncensoredCode to work in before sending your first message.");
            return false;
          }
          storeWorkspace(workspace);
          const created = await target.createSession({
            workspace,
            providerId: selection.providerId,
            modelId: selection.modelId,
            mode: mode === "plan" ? "plan" : "build",
            thinkingLevel: current.draftThinkingLevel,
          });
          sessionId = created.id;
          createdNew = true;
          explicitNewRef.current = false;
          selectedIdRef.current = created.id;
          loadSeqRef.current++;
          setState((prev) => ({
            ...prev,
            selectedId: created.id,
            session: created,
            sessionLoading: false,
            optimistic: [],
            approvals: [],
            modes: { ...prev.modes, [created.id]: mode === "swarm" ? "swarm" : created.mode },
            sessions: upsertSummary(prev.sessions, toSummary(created)),
            draft: { providerId: created.providerId, modelId: created.modelId },
            draftWorkspace: created.workspace,
          }));
        }

        const optimistic: Message = {
          id: newId("local"),
          role: "user",
          content: text,
          ...(images ? { images } : {}),
          createdAt: new Date().toISOString(),
        };
        const activeSessionId = sessionId;
        setState((prev) => {
          const celebrate = { ...prev.celebrate };
          delete celebrate[activeSessionId];
          return {
            ...prev,
            optimistic: [...prev.optimistic, optimistic],
            celebrate,
            liveRuns: { ...prev.liveRuns, [activeSessionId]: emptyLive(activeSessionId, mode) },
            sessions: updateSummary(prev.sessions, activeSessionId, { status: "running", lastError: undefined }),
            session: prev.session && prev.session.id === activeSessionId ? { ...prev.session, status: "running", lastError: undefined } : prev.session,
          };
        });

        const activeId = sessionId;
        try {
          if (mode === "swarm") {
            const concurrency = Math.min(8, Math.max(1, current.config.swarmConcurrency || 3));
            const result = await target.swarm(activeId, { goal: text, concurrency });
            setState((prev) => ({
              ...prev,
              liveRuns: patchLiveRun(prev.liveRuns, activeId, (live) => ({ ...live, runId: result.runId, mode: "swarm" })),
            }));
          } else {
            const result = await target.sendMessage(activeId, {
              text,
              ...(images ? { images } : {}),
              mode: mode === "plan" ? "plan" : "build",
              autoApprove: false,
            });
            setState((prev) => ({
              ...prev,
              liveRuns: patchLiveRun(prev.liveRuns, activeId, (live) => ({ ...live, runId: result.runId })),
            }));
          }
        } catch (error) {
          setState((prev) => ({
            ...prev,
            optimistic: prev.optimistic.filter((item) => item.id !== optimistic.id),
            liveRuns: createdNew ? removeLiveRun(prev.liveRuns, activeId) : prev.liveRuns,
            sessions: updateSummary(prev.sessions, activeId, { status: "idle" }),
            session: prev.session && prev.session.id === activeId ? { ...prev.session, status: "idle" } : prev.session,
          }));
          pushToast("error", "Message not sent", errorMessage(error));
          scheduleRefresh(activeId, 200);
          return false;
        }
        scheduleRefresh(activeId, 450);
        return true;
      } catch (error) {
        pushToast("error", "Couldn't start the session", errorMessage(error));
        return false;
      } finally {
        sendingRef.current = false;
        setState((prev) => ({ ...prev, sending: false }));
      }
    },
    [pushToast, scheduleRefresh],
  );

  const enqueue = useCallback(
    async (rawText: string, rawImages?: MessageImage[]): Promise<boolean> => {
      const text = rawText.trim();
      const images = rawImages && rawImages.length > 0 ? rawImages : undefined;
      const id = selectedIdRef.current;
      const target = clientRef.current;
      if (!hasMessageContent(text, images) || !id || !target || queueingRef.current || sendingRef.current) return false;
      const current = stateRef.current;
      const mode: Mode = current.modes[id] ?? current.session?.mode ?? "build";
      if (mode === "swarm" && images) {
        pushToast("error", "Images aren't supported in Swarm mode", "Switch to Build or Plan to queue images.");
        return false;
      }
      queueingRef.current = true;
      try {
        const response = await target.enqueueMessage(id, { text, ...(images ? { images } : {}), mode });
        setState((prev) => {
          const queue = prev.session?.queue ?? [];
          if (!prev.session || prev.session.id !== id || queue.some((item) => item.id === response.item.id)) return prev;
          return { ...prev, session: { ...prev.session, queue: [...queue, response.item] } };
        });
        return true;
      } catch (error) {
        pushToast("error", "Couldn't queue message", errorMessage(error));
        return false;
      } finally {
        queueingRef.current = false;
      }
    },
    [pushToast],
  );

  const removeQueued = useCallback(
    async (itemId: string): Promise<void> => {
      const id = selectedIdRef.current;
      const target = clientRef.current;
      if (!id || !target) return;
      try {
        await target.removeQueueItem(id, itemId);
      } catch (error) {
        pushToast("error", "Couldn't remove queued message", errorMessage(error));
      }
    },
    [pushToast],
  );

  const retryQueued = useCallback(
    async (itemId: string): Promise<void> => {
      const id = selectedIdRef.current;
      const target = clientRef.current;
      if (!id || !target) return;
      try {
        await target.retryQueueItem(id, itemId);
      } catch (error) {
        pushToast("error", "Couldn't retry queued message", errorMessage(error));
      }
    },
    [pushToast],
  );

  const clearQueued = useCallback(async (): Promise<void> => {
    const id = selectedIdRef.current;
    const target = clientRef.current;
    if (!id || !target) return;
    try {
      await target.clearQueue(id, "finished");
    } catch (error) {
      pushToast("error", "Couldn't clear the queue", errorMessage(error));
    }
  }, [pushToast]);

  const resumeQueue = useCallback(async (): Promise<void> => {
    const id = selectedIdRef.current;
    const target = clientRef.current;
    if (!id || !target) return;
    try {
      await target.resumeQueue(id);
    } catch (error) {
      pushToast("error", "Couldn't resume the queue", errorMessage(error));
    }
  }, [pushToast]);

  const startSubagent = useCallback(
    async (input: StartSubagentInput): Promise<boolean> => {
      const id = selectedIdRef.current;
      const target = clientRef.current;
      if (!id || !target) return false;
      try {
        const response = await target.startSubagent(id, input);
        pushToast("info", "Subagent started", `${response.subagent.title} is working in the background.`);
        return true;
      } catch (error) {
        pushToast("error", "Couldn't start subagent", errorMessage(error));
        return false;
      }
    },
    [pushToast],
  );

  const cancelSubagent = useCallback(
    async (agentId: string): Promise<boolean> => {
      const id = selectedIdRef.current;
      const target = clientRef.current;
      if (!id || !target) return false;
      try {
        await target.cancelSubagent(id, agentId);
        return true;
      } catch (error) {
        pushToast("error", "Couldn't cancel subagent", errorMessage(error));
        return false;
      }
    },
    [pushToast],
  );

  const retrySubagent = useCallback(
    async (agentId: string): Promise<boolean> => {
      const id = selectedIdRef.current;
      const target = clientRef.current;
      if (!id || !target) return false;
      try {
        await target.retrySubagent(id, agentId);
        return true;
      } catch (error) {
        pushToast("error", "Couldn't retry subagent", errorMessage(error));
        return false;
      }
    },
    [pushToast],
  );

  const stop = useCallback(async () => {
    const id = selectedIdRef.current;
    const target = clientRef.current;
    if (!id || !target) return;
    try {
      await target.cancel(id);
    } catch (error) {
      pushToast("error", "Couldn't stop the run", errorMessage(error));
    }
  }, [pushToast]);

  const compact = useCallback(
    async (instructions?: string): Promise<boolean> => {
      const id = selectedIdRef.current;
      const target = clientRef.current;
      if (!id || !target) return false;
      setState((prev) => ({ ...prev, compacting: true }));
      try {
        const response = await target.compact(id, instructions?.trim() || undefined);
        setState((prev) => {
          const session = prev.session && prev.session.id === id ? upsertCompaction(response.session, response.compaction) : prev.session;
          return {
            ...prev,
            compacting: false,
            session,
            sessions: upsertSummary(prev.sessions, toSummary(response.session)),
          };
        });
        pushToast("success", "Context compacted", `Saved ${Math.max(0, response.compaction.beforeTokens - response.compaction.afterTokens)} tokens.`);
        scheduleRefresh(id, 250);
        return true;
      } catch (error) {
        setState((prev) => ({ ...prev, compacting: false }));
        pushToast("error", "Compaction failed", errorMessage(error));
        return false;
      }
    },
    [pushToast, scheduleRefresh],
  );

  const retractMessage = useCallback(
    async (messageId: string): Promise<boolean> => {
      const id = selectedIdRef.current;
      const target = clientRef.current;
      if (!id || !target) return false;
      try {
        const response = await target.retractMessage(id, messageId);
        applyReturnedSession(id, response.session);
        pushToast("info", "Message retracted", "Your prompt is back in the composer for editing. Workspace files were not changed.");
        return true;
      } catch (error) {
        pushToast("error", "Couldn't retract message", errorMessage(error));
        return false;
      }
    },
    [applyReturnedSession, pushToast],
  );

  const editMessage = useCallback(
    async (messageId: string, text: string): Promise<boolean> => {
      const id = selectedIdRef.current;
      const target = clientRef.current;
      const trimmed = text.trim();
      if (!id || !target || !trimmed) return false;
      try {
        const response = await target.editMessage(id, messageId, trimmed);
        setState((prev) => ({ ...prev, modes: { ...prev.modes, [id]: response.session.mode } }));
        applyReturnedSession(id, response.session);
        pushToast("info", "Message updated", "UncensoredCode is answering the edited prompt.");
        return true;
      } catch (error) {
        pushToast("error", "Couldn't edit message", errorMessage(error));
        return false;
      }
    },
    [applyReturnedSession, pushToast],
  );

  const setEnabledSkills = useCallback(
    async (skills: string[]): Promise<boolean> => {
      const id = selectedIdRef.current;
      const target = clientRef.current;
      if (!id || !target) return false;
      try {
        const updated = await target.updateSession(id, { enabledSkills: skills });
        applyReturnedSession(id, updated);
        return true;
      } catch (error) {
        pushToast("error", "Couldn't update skills", errorMessage(error));
        return false;
      }
    },
    [applyReturnedSession, pushToast],
  );

  const undo = useCallback(async () => {
    const id = selectedIdRef.current;
    const target = clientRef.current;
    if (!id || !target) return;
    try {
      const response = await target.undo(id);
      applyReturnedSession(id, response.session);
      pushToast(response.restored ? "success" : "info", response.restored ? "Undid the last change" : "Nothing to undo");
    } catch (error) {
      pushToast("error", "Couldn't undo", errorMessage(error));
    }
  }, [applyReturnedSession, pushToast]);

  const redo = useCallback(async () => {
    const id = selectedIdRef.current;
    const target = clientRef.current;
    if (!id || !target) return;
    try {
      const response = await target.redo(id);
      applyReturnedSession(id, response.session);
      pushToast(response.restored ? "success" : "info", response.restored ? "Redid the change" : "Nothing to redo");
    } catch (error) {
      pushToast("error", "Couldn't redo", errorMessage(error));
    }
  }, [applyReturnedSession, pushToast]);

  const submitApproval = useCallback(
    async (approvalId: string, decision: ApprovalDecision) => {
      const target = clientRef.current;
      if (!target) return;
      setState((prev) => ({
        ...prev,
        approvalStates: { ...prev.approvalStates, [approvalId]: { ...prev.approvalStates[approvalId], submitting: true } },
      }));
      try {
        await target.approvalDecision(approvalId, decision);
        setState((prev) => ({
          ...prev,
          approvalStates: {
            ...prev.approvalStates,
            [approvalId]: { decision, resolved: true, resolvedAt: Date.now() },
          },
        }));
      } catch (error) {
        setState((prev) => ({
          ...prev,
          approvalStates: { ...prev.approvalStates, [approvalId]: {} },
        }));
        pushToast("error", "Couldn't send your decision", errorMessage(error));
      }
    },
    [pushToast],
  );

  const deleteSession = useCallback(
    async (id: string) => {
      const target = clientRef.current;
      if (!target) return;
      try {
        await target.deleteSession(id);
        const remaining = stateRef.current.sessions.filter((item) => item.id !== id);
        setState((prev) => ({
          ...prev,
          sessions: prev.sessions.filter((item) => item.id !== id),
          approvals: prev.approvals.filter((item) => item.sessionId !== id),
          liveRuns: removeLiveRun(prev.liveRuns, id),
        }));
        if (selectedIdRef.current === id) {
          const next = remaining[0] ?? null;
          selectSession(next ? next.id : null);
        }
        pushToast("info", "Session deleted");
      } catch (error) {
        pushToast("error", "Couldn't delete session", errorMessage(error));
      }
    },
    [pushToast, selectSession],
  );

  const renameSession = useCallback(
    async (id: string, title: string) => {
      const target = clientRef.current;
      const trimmed = title.trim();
      if (!target || !trimmed) return;
      try {
        const session = await target.updateSession(id, { title: trimmed });
        applyReturnedSession(id, session);
      } catch (error) {
        pushToast("error", "Couldn't rename session", errorMessage(error));
      }
    },
    [applyReturnedSession, pushToast],
  );

  const setPinnedFacts = useCallback(
    async (facts: string[]) => {
      const id = selectedIdRef.current;
      const target = clientRef.current;
      if (!id || !target) return;
      setState((prev) => ({
        ...prev,
        session: prev.session && prev.session.id === id ? { ...prev.session, pinnedFacts: facts } : prev.session,
      }));
      try {
        const session = await target.updateSession(id, { pinnedFacts: facts });
        applyReturnedSession(id, session);
      } catch (error) {
        pushToast("error", "Couldn't update pinned facts", errorMessage(error));
        void hydrateSession(id, { silent: true });
      }
    },
    [applyReturnedSession, hydrateSession, pushToast],
  );

  const updateConfig = useCallback(
    async (patch: ConfigPatch): Promise<UncensoredCodeConfig | null> => {
      const target = clientRef.current;
      if (!target) return null;
      try {
        const response = await target.updateConfig(patch);
        const config = "config" in response ? response.config : response;
        setState((prev) => ({
          ...prev,
          config,
          draft: prev.draft.providerId && prev.providers.some((item) => item.id === prev.draft.providerId) ? prev.draft : { providerId: config.defaultProviderId ?? prev.draft.providerId, modelId: config.defaultModelId ?? prev.draft.modelId },
        }));
        return config;
      } catch (error) {
        pushToast("error", "Couldn't save settings", errorMessage(error));
        return null;
      }
    },
    [pushToast],
  );

  const refreshProviders = useCallback(async () => {
    const target = clientRef.current;
    if (!target) return;
    try {
      const response = await target.providers();
      setState((prev) => ({
        ...prev,
        providers: response.providers ?? [],
        presets: response.presets?.length ? response.presets : prev.presets,
      }));
      void hydrateModelInfo(target, response.providers ?? []);
      void target
        .usage()
        .then((result) => setState((prev) => ({ ...prev, usage: result.providers ?? [] })))
        .catch(() => undefined);
    } catch (error) {
      pushToast("error", "Couldn't refresh providers", errorMessage(error));
    }
  }, [hydrateModelInfo, pushToast]);

  const refreshUsage = useCallback(async () => {
    const target = clientRef.current;
    if (!target) return;
    try {
      const result = await target.usage();
      setState((prev) => ({ ...prev, usage: result.providers ?? [] }));
    } catch {
      void 0;
    }
  }, []);

  const refreshModelInfo = useCallback(
    async (providerId: string) => {
      const target = clientRef.current;
      const provider = stateRef.current.providers.find((item) => item.id === providerId);
      if (!target || !provider) return;
      try {
        const raw = await target.providerModels(providerId);
        const list = normalizeModelList(raw, provider);
        setState((prev) => ({ ...prev, modelInfo: { ...prev.modelInfo, [providerId]: list } }));
      } catch (error) {
        pushToast("warning", "Model discovery failed", errorMessage(error));
      }
    },
    [pushToast],
  );

  const refreshConfig = useCallback(async () => {
    const target = clientRef.current;
    if (!target) return;
    try {
      const response = await target.config();
      setState((prev) => ({ ...prev, config: response.config ?? DEFAULT_CONFIG, configHome: response.home }));
    } catch (error) {
      pushToast("error", "Couldn't refresh configuration", errorMessage(error));
    }
  }, [pushToast]);

  const draftSelection = useMemo(() => resolveDraftSelection(state), [state]);

  const selectedMode: Mode = state.selectedId ? (state.modes[state.selectedId] ?? state.session?.mode ?? "build") : state.draftMode;

  return {
    state,
    client,
    draftSelection,
    selectedMode,
    connect,
    selectSession,
    newChat,
    setWorkspace,
    send,
    enqueue,
    removeQueued,
    retryQueued,
    clearQueued,
    resumeQueue,
    startSubagent,
    cancelSubagent,
    retrySubagent,
    stop,
    retractMessage,
    editMessage,
    setEnabledSkills,
    setMode,
    setDraftMode,
    setModel,
    setThinkingLevel,
    compact,
    undo,
    redo,
    submitApproval,
    deleteSession,
    renameSession,
    setPinnedFacts,
    updateConfig,
    refreshProviders,
    refreshUsage,
    refreshModelInfo,
    refreshConfig,
    pushToast,
    dismissToast,
  };
}
