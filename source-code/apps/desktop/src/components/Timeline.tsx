import { Fragment, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode, WheelEvent as ReactWheelEvent } from "react";
import { ArrowDown, ChevronDown, ChevronUp, CircleAlert } from "lucide-react";
import { derivePlanActivity, groupSubagentsByMessage, isPlanComplete } from "@uncensoredcode/protocol";
import type { ApprovalDecision, ApprovalRequest, Message, Plan, ProviderSummary, Session } from "@uncensoredcode/protocol";
import type { ApprovalState, LiveRun } from "../hooks/useUncensoredCode";
import { useMotionSetting } from "../hooks/useMotion";
import { displayModelName } from "../lib/modelName";
import { Mascot } from "./Mascot";
import type { MascotState } from "./Mascot";
import { ActivitySummary } from "./ActivitySummary";
import type { ActivityTool } from "./ActivitySummary";
import { AgentResponse } from "./AgentResponse";
import { ApprovalCard } from "./ApprovalCard";
import { EmptyState } from "./EmptyState";
import { AssistantMessage, OrphanToolMessage, UserMessage } from "./MessageItem";
import { PlanCard } from "./PlanCard";
import { PlanCompleteCard, TaskCompletedRow } from "./PlanActivity";
import { RunningSprite } from "./RunningSprite";
import type { AgentTone } from "./RunningSprite";
import { SubagentGroup } from "./SubagentCards";
import { SwarmBanner } from "./SwarmParts";
import { ThinkingBlock } from "./ThinkingBlock";
import { ToolCard } from "./ToolCard";
import { Spinner, cx } from "./ui";

export interface TimelineProps {
  session: Session | null;
  optimistic: Message[];
  live?: LiveRun;
  loading: boolean;
  selectedId: string | null;
  approvals: ApprovalRequest[];
  approvalStates: Record<string, ApprovalState>;
  providers: ProviderSummary[];
  workspace?: string;
  modelLabel?: string;
  /** "amber" in Plan mode, "blue" otherwise. */
  tone: AgentTone;
  onChooseWorkspace: () => void;
  plan: Plan | null;
  planHistory?: Plan[];
  thinkingExpandedAll: boolean;
  thinkingOverrides: Record<string, boolean>;
  onToggleThinking: (id: string) => void;
  toolsExpanded: boolean;
  onApprovalDecision: (approvalId: string, decision: ApprovalDecision) => void;
  onOpenPlan: () => void;
  onOpenSwarm: () => void;
  onOpenAgents: () => void;
  onCancelSubagent: (agentId: string) => void;
  onOpenContext: () => void;
  onOpenProviders: () => void;
  canModifyMessages: boolean;
  onEditMessage: (messageId: string, text: string) => Promise<boolean>;
  onRetractMessage: (messageId: string) => Promise<boolean>;
}

interface StoppedTurnRange {
  id: string;
  start: number;
  end: number;
  model?: string;
}

function stoppedModelName(model: string | undefined, fallback: string | undefined): string {
  const raw = (model ?? "").trim() || (fallback ?? "").trim() || "UncensoredCode";
  const tail = raw.includes("/") ? raw.slice(raw.lastIndexOf("/") + 1) : raw;
  return tail.replace(/:free$/i, "").replace(/[_-]+/g, " ").trim() || raw;
}

function stoppedTurnsFor(messages: Message[]): StoppedTurnRange[] {
  const turns = new Map<string, StoppedTurnRange>();
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index];
    if (message.interrupted !== "cancelled" || (message.role !== "assistant" && message.role !== "tool")) continue;
    let start = 0;
    for (let cursor = index - 1; cursor >= 0; cursor--) {
      if (messages[cursor].role === "user") {
        start = cursor;
        break;
      }
    }
    let end = messages.length - 1;
    for (let cursor = index + 1; cursor < messages.length; cursor++) {
      if (messages[cursor].role === "user") {
        end = cursor - 1;
        break;
      }
    }
    const key = `${start}:${end}`;
    if (turns.has(key)) continue;
    let model: string | undefined;
    for (let cursor = start; cursor <= end; cursor++) {
      const entry = messages[cursor];
      if (entry.role === "assistant" && entry.model) model = entry.model;
    }
    turns.set(key, { id: message.id, start, end, ...(model ? { model } : {}) });
  }
  return [...turns.values()];
}

function StoppedRunBar({
  turn,
  collapsed,
  onToggle,
  fallbackName,
}: {
  turn: StoppedTurnRange;
  collapsed: boolean;
  onToggle: (collapsed: boolean) => void;
  fallbackName?: string;
}) {
  return (
    <div className="stopped-run-bar" role="status">
      <span className="stopped-run-rule" aria-hidden="true" />
      <span className="stopped-run-mark">{stoppedModelName(turn.model, fallbackName)} is Stopped</span>
      <button
        type="button"
        className="stopped-run-toggle"
        onClick={() => onToggle(!collapsed)}
        aria-label={collapsed ? "Show stopped work" : "Hide stopped work"}
      >
        {collapsed ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronUp size={13} aria-hidden="true" />}
        {collapsed ? "Show work" : "Hide work"}
      </button>
      <span className="stopped-run-rule" aria-hidden="true" />
    </div>
  );
}

export function Timeline({
  session,
  optimistic,
  live,
  loading,
  selectedId,
  approvals,
  approvalStates,
  providers,
  workspace,
  modelLabel,
  tone,
  onChooseWorkspace,
  plan,
  planHistory,
  thinkingExpandedAll,
  thinkingOverrides,
  onToggleThinking,
  toolsExpanded,
  onApprovalDecision,
  onOpenPlan,
  onOpenSwarm,
  onOpenAgents,
  onCancelSubagent,
  onOpenContext,
  onOpenProviders,
  canModifyMessages,
  onEditMessage,
  onRetractMessage,
}: TimelineProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const prevSelectedRef = useRef<string | null>(selectedId);
  const prevOptimisticRef = useRef(optimistic.length);
  const [showJump, setShowJump] = useState(false);
  const [newActivity, setNewActivity] = useState(false);
  const [collapsedStops, setCollapsedStops] = useState<Set<string>>(() => new Set());
  const motion = useMotionSetting();

  const messages = useMemo(() => [...(session?.messages ?? []), ...optimistic], [session?.messages, optimistic]);
  const stoppedTurns = useMemo(() => stoppedTurnsFor(messages), [messages]);
  const stoppedByIndex = useMemo(() => {
    const map = new Map<number, StoppedTurnRange>();
    const ends = new Map<number, StoppedTurnRange>();
    for (const turn of stoppedTurns) {
      for (let index = turn.start; index <= turn.end; index++) map.set(index, turn);
      ends.set(turn.end, turn);
    }
    return { map, ends };
  }, [stoppedTurns]);
  const setStopCollapsed = (id: string, collapsed: boolean) => {
    setCollapsedStops((previous) => {
      const next = new Set(previous);
      if (collapsed) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const persistedMessages = useMemo(() => session?.messages ?? [], [session?.messages]);
  const allPlans = useMemo(() => {
    const seen = new Set<string>();
    const list: Plan[] = [];
    for (const item of [...(plan ? [plan] : []), ...(planHistory ?? [])]) {
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      list.push(item);
    }
    return list;
  }, [plan, planHistory]);
  const planCards = useMemo(() => {
    const byIndex = new Map<number, Plan[]>();
    const leading: Plan[] = [];
    for (const item of allPlans) {
      const created = Date.parse(item.createdAt);
      let creationIndex = -1;
      if (Number.isFinite(created)) {
        for (let index = 0; index < persistedMessages.length; index++) {
          const stamp = Date.parse(persistedMessages[index].createdAt);
          if (Number.isFinite(stamp) && stamp <= created) creationIndex = index;
        }
      }
      if (creationIndex < 0) leading.push(item);
      else {
        const list = byIndex.get(creationIndex) ?? [];
        list.push(item);
        byIndex.set(creationIndex, list);
      }
    }
    const order = (left: Plan, right: Plan) => {
      const ls = Date.parse(left.createdAt);
      const rs = Date.parse(right.createdAt);
      return (Number.isFinite(ls) ? ls : 0) - (Number.isFinite(rs) ? rs : 0);
    };
    leading.sort(order);
    for (const list of byIndex.values()) list.sort(order);
    return { byIndex, leading };
  }, [allPlans, persistedMessages]);
  const planActivityByMessage = useMemo(() => {
    const map = new Map<string, ReturnType<typeof derivePlanActivity>>();
    for (const entry of derivePlanActivity(persistedMessages, allPlans)) {
      const list = map.get(entry.messageId) ?? [];
      list.push(entry);
      map.set(entry.messageId, list);
    }
    return map;
  }, [persistedMessages, allPlans]);
  const isThinkingExpanded = (id: string) => thinkingOverrides[id] ?? thinkingExpandedAll;

  const { toolResults, referencedToolIds } = useMemo(() => {
    const results = new Map<string, Message>();
    const referenced = new Set<string>();
    for (const message of session?.messages ?? []) {
      if (message.role === "tool" && message.toolCallId) results.set(message.toolCallId, message);
      if (message.toolCalls) {
        for (const call of message.toolCalls) referenced.add(call.id);
      }
    }
    return { toolResults: results, referencedToolIds: referenced };
  }, [session?.messages]);

  const knownToolIds = useMemo(() => {
    const ids = new Set<string>(referencedToolIds);
    for (const message of session?.messages ?? []) {
      if (message.role === "tool" && message.toolCallId) ids.add(message.toolCallId);
    }
    return ids;
  }, [referencedToolIds, session?.messages]);

  const liveTools = (live?.tools ?? []).filter((tool) => !knownToolIds.has(tool.id));
  const approvalsForSession = approvals.filter((item) => item.sessionId === selectedId);
  const pendingApprovals = approvalsForSession.filter((item) => !approvalStates[item.id]?.resolved);
  const hasLiveContent = Boolean(live && (live.content || live.reasoning || liveTools.length > 0 || live.compacting || pendingApprovals.length > 0 || live.tools.length > 0));
  const showLiveBlock = Boolean(live && (hasLiveContent || live.messageId || live.mode === "swarm" || live.runId));
  const thinkingLive = Boolean(live && !live.content && liveTools.length === 0 && !live.compacting && pendingApprovals.length === 0);
  const liveThinkingKey = live?.messageId ?? `live:${selectedId ?? "session"}`;
  const subagentGroups = useMemo(() => groupSubagentsByMessage(session?.subagents ?? [], messages), [session?.subagents, messages]);
  const hasConversation = messages.length > 0 || showLiveBlock || Boolean(plan) || Boolean(session?.swarm) || subagentGroups.size > 0 || approvalsForSession.length > 0;

  const liveMascotState: MascotState = live?.compacting
    ? "compacting"
    : pendingApprovals.length > 0
      ? "waiting"
      : live?.mode === "swarm"
        ? "swarming"
        : live && live.tools.some((tool) => tool.status === "running")
          ? "running"
          : live && live.content
            ? "editing"
            : live && live.reasoning
              ? "reading"
              : live && live.mode === "plan"
                ? "planning"
                : "thinking";

  const swarmOwnsError = Boolean(session?.swarm && (session.swarm.error || session.swarm.status === "failed" || session.swarm.status === "cancelled"));
  const liveActivity: ActivityTool[] = liveTools.map((tool) => ({
    id: tool.id,
    name: tool.name,
    arguments: tool.arguments,
    result: tool.result,
    isError: tool.isError,
    status: tool.status,
    summary: tool.summary,
  }));
  // Every tool call shows up as a live card while the run is still working.
  // Use live.tools directly: a just-finished assistant tool call is already in
  // session.messages (so liveActivity filters it out), but its live card should
  // stay visible until the run actually finishes.
  const liveToolItems = live?.tools ?? [];
  const liveSummaryLabel = live?.compacting
    ? "Compacting the context…"
    : pendingApprovals.length > 0
      ? "Waiting for your approval…"
      : live?.content
        ? "Writing response…"
        : live?.mode === "swarm"
          ? "Coordinating the swarm…"
          : live?.mode === "plan"
            ? "Drafting the plan…"
            : "Thinking…";

  const version = [
    selectedId ?? "none",
    messages.length,
    messages[messages.length - 1]?.id ?? "",
    messages[messages.length - 1]?.content.length ?? 0,
    live?.content.length ?? 0,
    live?.reasoning.length ?? 0,
    liveToolItems.map((tool) => `${tool.id}:${tool.status}:${tool.result?.length ?? 0}:${tool.outputChars ?? tool.output?.length ?? 0}`).join(","),
    approvalsForSession.length,
    approvalsForSession.map((item) => `${item.id}:${approvalStates[item.id]?.resolved ? "r" : "p"}`).join(","),
    plan?.updatedAt ?? "",
    (planHistory ?? []).map((item) => `${item.id}:${item.updatedAt}`).join(","),
    session?.swarm?.status ?? "",
    session?.swarm?.workers.map((worker) => worker.status).join(","),
    loading ? "loading" : "ready",
    session?.lastError ?? "",
  ].join("|");

  const handleScroll = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    const nearBottom = distance < 96;
    stickRef.current = nearBottom;
    if (nearBottom) {
      setShowJump(false);
      setNewActivity(false);
    }
  }, []);

  // Stop following the moment the user wheels upward, before the next streamed
  // update can re-pin the timeline to the bottom.
  const handleWheel = useCallback((event: ReactWheelEvent<HTMLDivElement>) => {
    if (event.deltaY < 0 && stickRef.current) {
      stickRef.current = false;
      setShowJump(true);
    }
  }, []);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    if (!hasConversation) {
      element.scrollTop = 0;
      return;
    }
    if (prevSelectedRef.current !== selectedId) {
      prevSelectedRef.current = selectedId;
      stickRef.current = true;
      setShowJump(false);
      setNewActivity(false);
    }
    if (optimistic.length > prevOptimisticRef.current) {
      stickRef.current = true;
      setShowJump(false);
      setNewActivity(false);
    }
    prevOptimisticRef.current = optimistic.length;
    if (stickRef.current) {
      element.scrollTop = element.scrollHeight;
    } else {
      setShowJump(true);
      setNewActivity(true);
    }
  }, [version, optimistic.length, selectedId, hasConversation]);

  const jumpToLatest = () => {
    const element = scrollRef.current;
    if (!element) return;
    stickRef.current = true;
    setShowJump(false);
    setNewActivity(false);
    element.scrollTo({ top: element.scrollHeight, behavior: motion === "full" ? "smooth" : "auto" });
  };

  if (loading && !session) {
    return (
      <div className="timeline timeline-center">
        <div className="session-loading">
          <Mascot state="thinking" size="lg" grain={0.3} />
          <div className="session-loading-title">Opening the UncensoredCode doors…</div>
          <div className="session-loading-sub">Loading messages, plan and checkpoints.</div>
        </div>
      </div>
    );
  }

  if (!hasConversation && !loading) {
    return (
      <div className="timeline timeline-empty" ref={scrollRef}>
        <EmptyState
          hasSession={Boolean(session)}
          providers={providers}
          workspace={workspace}
          onChooseWorkspace={onChooseWorkspace}
          onOpenProviders={onOpenProviders}
        />
      </div>
    );
  }

  const sessionRunning = session?.status === "running" || session?.status === "waiting";

  return (
    <div className="timeline-shell">
      <div className="timeline" ref={scrollRef} onScroll={handleScroll} onWheel={handleWheel} aria-live="polite">
        <div className="timeline-inner">
          {planCards.leading.map((planItem) => (
            <PlanCard
              key={planItem.id}
              plan={planItem}
              complete={isPlanComplete(planItem)}
              onOpenPlan={onOpenPlan}
              onOpenContext={onOpenContext}
            />
          ))}

          {messages.map((message, index) => {
            let node: ReactNode = null;
            if (message.role === "user") {
              node = (
                <UserMessage
                  message={message}
                  canModify={canModifyMessages}
                  onEdit={onEditMessage}
                  onRetract={onRetractMessage}
                />
              );
            } else if (message.role === "tool") {
              if (!(message.toolCallId && referencedToolIds.has(message.toolCallId))) {
                const stoppedTurn = stoppedByIndex.map.get(index);
                node = (
                  <OrphanToolMessage
                    message={message}
                    toolsExpanded={toolsExpanded}
                    revealAll={stoppedTurn ? !collapsedStops.has(stoppedTurn.id) : false}
                    stoppedCollapsed={stoppedTurn ? collapsedStops.has(stoppedTurn.id) : false}
                  />
                );
              }
            } else {
              const empty =
                !message.content?.trim() &&
                !message.reasoning?.trim() &&
                !(message.toolCalls && message.toolCalls.length > 0) &&
                !message.interrupted;
              if (!empty) {
                const isLast = index === messages.length - 1;
                const stoppedTurn = stoppedByIndex.map.get(index);
                node = (
                  <AssistantMessage
                    message={message}
                    toolResults={toolResults}
                    sessionRunning={sessionRunning && isLast && !live}
                    modelLabel={modelLabel}
                    thinkingExpanded={isThinkingExpanded(message.id)}
                    onToggleThinking={() => onToggleThinking(message.id)}
                    toolsExpanded={toolsExpanded}
                    revealAll={stoppedTurn ? !collapsedStops.has(stoppedTurn.id) : false}
                    stoppedCollapsed={stoppedTurn ? collapsedStops.has(stoppedTurn.id) : false}
                  />
                );
              }
            }
            const stoppedEnd = stoppedByIndex.ends.get(index);
            const messageSubagents = subagentGroups.get(message.id);
            return (
              <Fragment key={message.id}>
                {node}
                {messageSubagents ? (
                  <SubagentGroup subagents={messageSubagents} tone={tone} onOpenAgents={onOpenAgents} onCancel={onCancelSubagent} />
                ) : null}
                {planCards.byIndex.get(index)?.map((planItem) => (
                  <PlanCard
                    key={planItem.id}
                    plan={planItem}
                    complete={isPlanComplete(planItem)}
                    onOpenPlan={onOpenPlan}
                    onOpenContext={onOpenContext}
                  />
                ))}
                {planActivityByMessage.get(message.id)?.map((entry) =>
                  entry.kind === "plan_complete" ? (
                    <PlanCompleteCard key={entry.id} plan={entry.plan} />
                  ) : (
                    <TaskCompletedRow key={entry.id} entry={entry} />
                  ),
                )}
                {stoppedEnd ? (
                  <StoppedRunBar
                    turn={stoppedEnd}
                    collapsed={collapsedStops.has(stoppedEnd.id)}
                    onToggle={(collapsed) => setStopCollapsed(stoppedEnd.id, collapsed)}
                    fallbackName={modelLabel}
                  />
                ) : null}
              </Fragment>
            );
          })}

          {showLiveBlock && live && (
            <article className="msg msg-assistant msg-live" aria-label="UncensoredCode is working">
              <div className={cx("msg-avatar", "live-avatar", `state-${liveMascotState}`)}>
                <Mascot state={liveMascotState} size={34} grain={0.45} tone={tone} decorative />
              </div>
              <div className="msg-main">
                {(thinkingLive || live.reasoning) && (
                  <ThinkingBlock
                    text={live.reasoning}
                    model={displayModelName(modelLabel, "The model")}
                    active={thinkingLive}
                    expanded={isThinkingExpanded(liveThinkingKey)}
                    onToggle={() => onToggleThinking(liveThinkingKey)}
                  />
                )}
                <div className="live-head">
                  {!thinkingLive && (
                    <ActivitySummary
                      tools={liveActivity}
                      live
                      liveLabel={liveSummaryLabel}
                      defaultExpanded={false}
                    />
                  )}
                  <RunningSprite active tone={tone} />
                </div>
                {liveToolItems.length > 0 && (
                  <div className="live-tools" aria-label="Live tool activity">
                    {liveToolItems.map((tool) => {
                      const fileTool = tool.name === "edit" || tool.name === "write";
                      const liveCommand = tool.status === "running" && tool.name === "bash";
                      return (
                        <div key={tool.id} className={cx("live-tool", fileTool && "is-file")}>
                          <ToolCard
                            name={tool.name}
                            rawArgs={tool.arguments}
                            rawResult={tool.result ?? tool.output}
                            isError={tool.isError}
                            status={tool.status}
                            summaryOverride={tool.summary}
                            defaultExpanded={fileTool || liveCommand}
                            live
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
                {live.content && <AgentResponse content={live.content} streaming />}
              </div>
            </article>
          )}

          {session?.swarm && <SwarmBanner swarm={session.swarm} onOpenSwarm={onOpenSwarm} />}

          {session && session.status === "error" && session.lastError && !live && !swarmOwnsError && (
            <div className="run-error" role="alert">
              <span className="run-error-icon">
                <CircleAlert size={17} aria-hidden="true" />
              </span>
              <div>
                <div className="run-error-title">The last run stopped with an error</div>
                <div className="run-error-text">{session.lastError}</div>
              </div>
            </div>
          )}

          {approvalsForSession.map((approval) => (
            <ApprovalCard
              key={approval.id}
              approval={approval}
              state={approvalStates[approval.id] ?? {}}
              modelLabel={modelLabel}
              workspace={workspace}
              onDecision={onApprovalDecision}
            />
          ))}

          {!live && sessionRunning && (
            <div className="reconnect-hint">
              <Spinner size={13} /> UncensoredCode is still working on this session — live updates will appear here.
            </div>
          )}
        </div>
      </div>

      {showJump && (
        <button type="button" className={cx("jump-latest", newActivity && sessionRunning && "has-new")} onClick={jumpToLatest}>
          <ArrowDown size={14} aria-hidden="true" /> {newActivity && sessionRunning ? "New activity — Jump to latest" : "Jump to latest"}
        </button>
      )}
    </div>
  );
}

export default Timeline;
