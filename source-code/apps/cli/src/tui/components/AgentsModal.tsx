import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { TextAttributes, type InputRenderable } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { errorMessage, type UncensoredCodeClient } from "@uncensoredcode/client";
import type { Session, SubagentAccess, SubagentDetail, SubagentSummary } from "@uncensoredcode/protocol";
import { truncate } from "../../format.ts";
import { useTicker } from "../hooks.ts";
import { spinnerFrame } from "../mascot.ts";
import { reducedMotion, theme } from "../theme.ts";
import { ModalFrame, modalCardWidth, windowRange, type Viewport } from "./ModalFrame.tsx";
import { subagentStatusColor, subagentStatusMark } from "./SubagentStrip.tsx";

export interface AgentsModalProps {
  client: UncensoredCodeClient;
  session: Session;
  viewport: Viewport;
  onSessionUpdated: (session: Session) => void;
  onClose: () => void;
}

function activityOf(agent: SubagentSummary): string {
  return agent.activity ?? agent.summary ?? agent.error ?? agent.task;
}

export function AgentsModal({ client, session, viewport, onSessionUpdated, onClose }: AgentsModalProps) {
  const [agents, setAgents] = useState<SubagentSummary[]>(session.subagents ?? []);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [task, setTask] = useState("");
  const [access, setAccess] = useState<SubagentAccess>("research");
  const [detail, setDetail] = useState<SubagentDetail | null>(null);
  const agentsRef = useRef(agents);
  const indexRef = useRef(index);
  const busyRef = useRef(busy);
  const creatingRef = useRef(creating);
  const detailRef = useRef(detail);
  const taskRef = useRef(task);
  const accessRef = useRef(access);
  const inputRef = useRef<InputRenderable | null>(null);
  agentsRef.current = agents;
  indexRef.current = index;
  busyRef.current = busy;
  creatingRef.current = creating;
  detailRef.current = detail;
  taskRef.current = task;
  accessRef.current = access;
  const tick = useTicker(agents.some((agent) => agent.status === "running"), 110);

  const reload = useCallback(async () => {
    try {
      const response = await client.listSubagents(session.id);
      setAgents(response.subagents);
      setIndex((value) => Math.max(0, Math.min(value, Math.max(0, response.subagents.length - 1))));
      const fresh = await client.getSession(session.id).catch(() => null);
      if (fresh) onSessionUpdated(fresh);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, [client, onSessionUpdated, session.id]);

  useEffect(() => {
    if (busyRef.current || creatingRef.current || detailRef.current) return;
    const timer = setInterval(() => void reload(), 700);
    return () => clearInterval(timer);
  }, [reload]);

  useLayoutEffect(() => {
    if (!creating) return;
    inputRef.current?.focus();
    const timer = setTimeout(() => inputRef.current?.focus(), 20);
    return () => clearTimeout(timer);
  }, [creating]);

  const openDetail = async (agent: SubagentSummary | undefined) => {
    if (!agent || busyRef.current) return;
    setError(null);
    try {
      setDetail(await client.getSubagent(session.id, agent.id));
    } catch (detailError) {
      setError(errorMessage(detailError));
    }
  };

  const start = async () => {
    const text = taskRef.current.trim();
    if (!text || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await client.startSubagent(session.id, { task: text, access: accessRef.current });
      setCreating(false);
      creatingRef.current = false;
      setTask("");
      taskRef.current = "";
      await reload();
    } catch (startError) {
      setError(errorMessage(startError));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const cancelSelected = async () => {
    const target = agentsRef.current[Math.min(indexRef.current, Math.max(0, agentsRef.current.length - 1))];
    if (!target || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await client.cancelSubagent(session.id, target.id);
      await reload();
    } catch (cancelError) {
      setError(errorMessage(cancelError));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const retrySelected = async () => {
    const target = agentsRef.current[Math.min(indexRef.current, Math.max(0, agentsRef.current.length - 1))];
    if (!target || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await client.retrySubagent(session.id, target.id);
      await reload();
    } catch (retryError) {
      setError(errorMessage(retryError));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  useKeyboard((key) => {
    if (key.eventType === "release") return;
    if (creatingRef.current) {
      if (key.name === "escape") {
        key.preventDefault();
        setCreating(false);
        creatingRef.current = false;
        setError(null);
        return;
      }
      if (key.name === "tab") {
        key.preventDefault();
        const next: SubagentAccess = accessRef.current === "research" ? "workspace" : "research";
        accessRef.current = next;
        setAccess(next);
        return;
      }
      if (key.name === "return" || key.name === "kpenter") {
        key.preventDefault();
        void start();
      }
      return;
    }
    if (detailRef.current) {
      if (key.name === "escape") {
        key.preventDefault();
        setDetail(null);
        detailRef.current = null;
      }
      return;
    }
    if (key.name === "escape") {
      key.preventDefault();
      onClose();
      return;
    }
    if (key.ctrl || key.meta || key.option) return;
    const list = agentsRef.current;
    if (key.name === "up" || key.name === "k") {
      key.preventDefault();
      setIndex((value) => Math.max(0, Math.min(value - 1, Math.max(0, list.length - 1))));
      return;
    }
    if (key.name === "down" || key.name === "j") {
      key.preventDefault();
      setIndex((value) => Math.min(Math.max(0, list.length - 1), value + 1));
      return;
    }
    if (key.name === "n" && !busyRef.current) {
      key.preventDefault();
      setError(null);
      setAccess("research");
      accessRef.current = "research";
      setCreating(true);
      creatingRef.current = true;
      return;
    }
    if (key.name === "c") {
      key.preventDefault();
      void cancelSelected();
      return;
    }
    if (key.name === "r") {
      key.preventDefault();
      void retrySelected();
      return;
    }
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault();
      void openDetail(list[Math.min(indexRef.current, Math.max(0, list.length - 1))]);
    }
  });

  const width = modalCardWidth(viewport, 104);
  const inner = Math.max(24, width - 6);
  const maxRows = Math.max(3, Math.min(11, viewport.height - (creating ? 12 : 10)));
  const { start: rowStart, end } = windowRange(agents.length, index, maxRows);
  const selected = agents[Math.min(index, Math.max(0, agents.length - 1))];
  const footer = creating
    ? "type the task · tab toggles research / workspace · enter start · esc cancel"
    : detail
      ? "subagent transcript · esc back"
      : "↑↓ choose · enter transcript · n new · c cancel · r retry · esc close";

  return (
    <ModalFrame title="Subagents" subtitle={`${agents.length} total`} viewport={viewport} preferredWidth={104} footer={footer}>
      <box style={{ height: 1 }} />
      {detail ? (
        <box style={{ flexDirection: "column" }}>
          <text wrapMode="none">
            <span fg={subagentStatusColor(detail.status)} attributes={TextAttributes.BOLD}>
              {subagentStatusMark(detail.status)} {detail.status}
            </span>
            <span fg={theme.text}> {truncate(detail.title, Math.max(18, inner - 26))} </span>
            <span fg={detail.access === "workspace" ? theme.amber : theme.info}>{detail.access}</span>
          </text>
          <text fg={theme.textDim} wrapMode="word">
            {truncate(detail.task.replace(/\s+/g, " "), inner * 2)}
          </text>
          <box style={{ height: 1 }} />
          {detail.messages.length === 0 ? (
            <text fg={theme.textFaint}>
              {detail.status === "running" ? "Waiting for the first response…" : "This subagent has no recorded messages."}
            </text>
          ) : (
            detail.messages.slice(-maxRows).map((message) => {
              const state = message.interrupted === "cancelled" ? " · stopped" : message.interrupted === "error" ? " · incomplete" : "";
              const color = message.interrupted === "cancelled" ? theme.amber : message.isError ? theme.red : message.role === "assistant" ? theme.text : theme.textDim;
              const text =
                message.content ||
                (message.toolCalls?.length
                  ? `Calling ${message.toolCalls.map((call) => call.name).join(", ")}…`
                  : message.interrupted
                    ? "Stopped before a response was written."
                    : "");
              return (
                <text key={message.id} fg={color} wrapMode="word">
                  {`${message.role === "assistant" ? "agent" : `tool${message.toolName ? ` ${message.toolName}` : ""}`}${state}  ${truncate(text.replace(/\s+/g, " "), message.role === "assistant" ? inner * 2 : inner)}`}
                </text>
              );
            })
          )}
          {detail.summary ? <text fg={theme.leaf}>summary {truncate(detail.summary.replace(/\s+/g, " "), inner * 2)}</text> : null}
          {detail.error ? <text fg={theme.red}>{truncate(detail.error, inner * 2)}</text> : null}
        </box>
      ) : agents.length === 0 ? (
        <box style={{ flexDirection: "column" }}>
          <text fg={theme.textDim} wrapMode="word">
            No subagents yet. Ask the main agent to delegate, or press n to give one a self-contained task.
          </text>
          <text fg={theme.textFaint} wrapMode="word">
            Research agents are read-only, including web research. Workspace agents can edit under the session's normal permissions.
          </text>
        </box>
      ) : (
        <box style={{ flexDirection: "column" }}>
          {rowStart > 0 ? <text fg={theme.textFaint}>{`  ↑ ${rowStart} more`}</text> : null}
          {agents.slice(rowStart, end).map((agent, offset) => {
            const rowIndex = rowStart + offset;
            const active = rowIndex === index;
            const mark = agent.status === "running" ? spinnerFrame(tick, reducedMotion()) : subagentStatusMark(agent.status);
            return (
              <box key={agent.id} style={{ backgroundColor: active ? theme.bgElevated : undefined }}>
                <text wrapMode="none">
                  <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
                    {active ? "❯ " : "  "}
                  </span>
                  <span fg={subagentStatusColor(agent.status)}>
                    {mark} {agent.status.padEnd(8)}
                  </span>
                  <span fg={active ? theme.text : theme.textDim} attributes={active ? TextAttributes.BOLD : undefined}>
                    {` ${truncate(agent.title, 24).padEnd(24)} `}
                  </span>
                  <span fg={agent.access === "workspace" ? theme.amber : theme.info}>{agent.access === "workspace" ? "write" : "read "}</span>
                  <span fg={theme.textFaint}>{` ${truncate(activityOf(agent).replace(/\s+/g, " "), Math.max(12, inner - 50))}`}</span>
                </text>
              </box>
            );
          })}
          {end < agents.length ? <text fg={theme.textFaint}>{`  ↓ ${agents.length - end} more`}</text> : null}
        </box>
      )}
      {creating ? (
        <>
          <box style={{ height: 1 }} />
          <box style={{ border: true, borderStyle: "rounded", borderColor: theme.borderFocus, backgroundColor: theme.bgComposer, paddingX: 1 }}>
            <input
              ref={inputRef}
              value={task}
              focused={creating}
              placeholder={access === "research" ? "Task for a read-only research subagent (files and web)…" : "Task for a workspace subagent…"}
              placeholderColor={theme.textFaint}
              textColor={theme.text}
              backgroundColor={theme.bgComposer}
              focusedBackgroundColor={theme.bgComposer}
              focusedTextColor={theme.text}
              cursorColor={theme.goldBright}
              onInput={(value) => {
                setTask(value);
                taskRef.current = value;
              }}
            />
          </box>
          <text fg={access === "workspace" ? theme.amber : theme.info} wrapMode="none">
            {`access ${access === "workspace" ? "workspace (write under normal permissions)" : "research (read-only)"} · tab to change`}
          </text>
        </>
      ) : null}
      {selected && !detail && !creating && (selected.error || selected.summary) ? (
        <>
          <box style={{ height: 1 }} />
          <text fg={selected.error ? theme.red : theme.textDim} wrapMode="word">
            {truncate(selected.error ?? selected.summary ?? "", inner * 2)}
          </text>
        </>
      ) : null}
      {error ? (
        <>
          <box style={{ height: 1 }} />
          <text fg={theme.red} wrapMode="word">
            {truncate(error, inner)}
          </text>
        </>
      ) : null}
      <box style={{ height: 1 }} />
      <text fg={theme.textFaint} wrapMode="none">
        {truncate(
          busy
            ? "Working…"
            : "Subagents keep their own transcript, return only their final report, and count usage toward this session.",
          inner,
        )}
      </text>
    </ModalFrame>
  );
}
