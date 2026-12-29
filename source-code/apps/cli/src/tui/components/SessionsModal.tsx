import { useEffect, useRef, useState } from "react";
import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { errorMessage, type UncensoredCodeClient } from "@uncensoredcode/client";
import type { SessionSummary } from "@uncensoredcode/protocol";
import { formatRelativeTime, shortId, truncate } from "../../format.ts";
import { useTicker } from "../hooks.ts";
import { spinnerFrame } from "../mascot.ts";
import { reducedMotion, theme } from "../theme.ts";
import { ModalFrame, modalCardWidth, windowRange, type Viewport } from "./ModalFrame.tsx";

export interface SessionsModalProps {
  client: UncensoredCodeClient;
  currentSessionId?: string;
  viewport: Viewport;
  mode?: "switch" | "delete";
  initialQuery?: string;
  onSelect: (sessionId: string) => void;
  onDelete?: (session: SessionSummary) => Promise<void>;
  onNew: () => void;
  onClose: () => void;
}

function statusColor(status: SessionSummary["status"]): string | undefined {
  if (status === "running") return theme.gold;
  if (status === "waiting") return theme.goldBright;
  if (status === "error") return theme.red;
  return theme.textFaint;
}

function sessionMatches(session: SessionSummary, needle: string): boolean {
  if (!needle) return true;
  return `${session.id} ${session.title} ${session.workspace} ${session.modelId}`.toLowerCase().includes(needle);
}

export function SessionsModal({
  client,
  currentSessionId,
  viewport,
  mode = "switch",
  initialQuery,
  onSelect,
  onDelete,
  onNew,
  onClose,
}: SessionsModalProps) {
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [pending, setPending] = useState<SessionSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const sessionsRef = useRef<SessionSummary[]>([]);
  const indexRef = useRef(0);
  const pendingRef = useRef<SessionSummary | null>(null);
  const busyRef = useRef(false);
  const query = (initialQuery ?? "").trim();
  indexRef.current = index;
  pendingRef.current = pending;
  busyRef.current = busy;
  const tick = useTicker(sessions === null, 100);
  const deleting = mode === "delete";

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setSessions(null);
    const needle = query.toLowerCase();
    client
      .listSessions()
      .then((response) => {
        if (cancelled) return;
        const sorted = response.sessions
          .filter((session) => sessionMatches(session, needle))
          .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
        sessionsRef.current = sorted;
        setSessions(sorted);
        if (deleting) {
          setIndex(0);
          return;
        }
        const currentIndex = sorted.findIndex((session) => session.id === currentSessionId);
        setIndex(currentIndex >= 0 ? currentIndex : 0);
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        sessionsRef.current = [];
        setSessions([]);
        setError(errorMessage(loadError));
      });
    return () => {
      cancelled = true;
    };
  }, [client, currentSessionId, deleting, query, reloadKey]);

  const armDelete = (session: SessionSummary | undefined) => {
    if (!session || !onDelete || busyRef.current) return;
    setActionError(null);
    setPending(session);
    pendingRef.current = session;
  };

  const confirmDelete = async () => {
    const target = pendingRef.current;
    if (!target || !onDelete || busyRef.current) return;
    setBusy(true);
    busyRef.current = true;
    setActionError(null);
    try {
      await onDelete(target);
      setPending(null);
      pendingRef.current = null;
      setReloadKey((value) => value + 1);
    } catch (deleteError) {
      setActionError(errorMessage(deleteError));
      setPending(null);
      pendingRef.current = null;
    } finally {
      setBusy(false);
      busyRef.current = false;
    }
  };

  useKeyboard((key) => {
    if (key.eventType === "release") return;
    const currentPending = pendingRef.current;
    if (currentPending) {
      if (key.name === "escape" || key.name === "n") {
        key.preventDefault();
        setPending(null);
        pendingRef.current = null;
        return;
      }
      if (key.name === "y" || key.name === "return" || key.name === "kpenter") {
        key.preventDefault();
        void confirmDelete();
      }
      return;
    }
    if (key.name === "escape") {
      key.preventDefault();
      onClose();
      return;
    }
    if (key.ctrl || key.meta || key.option) return;
    const list = sessionsRef.current;
    if (key.name === "r" && !busyRef.current) {
      key.preventDefault();
      setReloadKey((value) => value + 1);
      return;
    }
    if (key.name === "n") {
      key.preventDefault();
      onNew();
      return;
    }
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
    if (/^[1-9]$/.test(key.name) && !deleting) {
      const chosen = list[Number(key.name) - 1];
      if (chosen) {
        key.preventDefault();
        onSelect(chosen.id);
      }
      return;
    }
    if (deleting && (key.name === "d" || key.name === "delete" || key.name === "backspace")) {
      key.preventDefault();
      armDelete(list[indexRef.current]);
      return;
    }
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault();
      const chosen = list[indexRef.current];
      if (!chosen) return;
      if (deleting) armDelete(chosen);
      else onSelect(chosen.id);
    }
  });

  const width = modalCardWidth(viewport, 100);
  const inner = Math.max(24, width - 6);
  const maxRows = Math.max(2, Math.min(11, viewport.height - (deleting ? 11 : 10)));
  const list = sessions ?? [];
  const { start, end } = windowRange(list.length, index, maxRows);
  const titleMax = Math.max(12, inner - (deleting ? 48 : 42));
  const targetTitle = pending ? truncate(pending.title || "untitled", 34) : "";
  const footer = pending
    ? busy
      ? "Deleting conversation…"
      : "y / enter confirm delete · esc / n cancel"
    : deleting
      ? "↑↓ choose · Del or d delete · enter delete · r refresh · esc close"
      : "↑↓ move · enter switch · n new session · r refresh · esc close";

  return (
    <ModalFrame
      title={deleting ? "Delete a conversation" : "Sessions"}
      subtitle={sessions ? `${list.length} ${deleting ? "matching" : "saved"}` : undefined}
      viewport={viewport}
      preferredWidth={100}
      footer={footer}
    >
      <box style={{ height: 1 }} />
      {deleting && query ? (
        <text fg={theme.textDim} wrapMode="none">
          {truncate(`Matching “${query}”`, inner)}
        </text>
      ) : null}
      {sessions === null ? (
        <text fg={theme.textDim}>
          {spinnerFrame(tick, reducedMotion())} Loading sessions…
        </text>
      ) : error ? (
        <box style={{ flexDirection: "column" }}>
          <text fg={theme.red} wrapMode="word">
            Could not load sessions: {error}
          </text>
          <text fg={theme.textFaint}>Press r to retry, or esc to close.</text>
        </box>
      ) : list.length === 0 ? (
        <box style={{ flexDirection: "column" }}>
          <text fg={theme.textDim}>
            {deleting && query ? `No conversations match “${query}”.` : deleting ? "No conversations to delete." : "No sessions yet. Press n to start your first one."}
          </text>
        </box>
      ) : (
        <box style={{ flexDirection: "column" }}>
          {start > 0 ? <text fg={theme.textFaint}>{`  ↑ ${start} more`}</text> : null}
          {list.slice(start, end).map((session, offset) => {
            const rowIndex = start + offset;
            const selected = rowIndex === index;
            const current = session.id === currentSessionId;
            return (
              <box key={session.id} style={{ backgroundColor: selected ? theme.bgElevated : undefined }}>
                <text wrapMode="none">
                  <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
                    {selected ? "❯ " : "  "}
                  </span>
                  <span fg={current ? theme.leaf : theme.textFaint}>{current ? "● " : "○ "}</span>
                  <span fg={theme.textFaint}>{shortId(session.id, 8).padEnd(8)} </span>
                  <span fg={selected ? theme.text : theme.textDim} attributes={selected ? TextAttributes.BOLD : undefined}>
                    {truncate(session.title || "untitled", titleMax).padEnd(titleMax)}{" "}
                  </span>
                  <span fg={session.mode === "plan" ? theme.info : theme.gold}>{session.mode.toUpperCase().padEnd(5)} </span>
                  <span fg={statusColor(session.status)}>{session.status.padEnd(7)} </span>
                  <span fg={theme.textFaint}>{formatRelativeTime(session.updatedAt)}</span>
                  {deleting ? <span fg={selected ? theme.red : theme.textFaint}>{"  Del"}</span> : null}
                </text>
              </box>
            );
          })}
          {end < list.length ? <text fg={theme.textFaint}>{`  ↓ ${list.length - end} more`}</text> : null}
        </box>
      )}
      {pending ? (
        <>
          <box style={{ height: 1 }} />
          <box style={{ paddingLeft: 1, border: ["left"], borderColor: theme.red }}>
            <text fg={theme.text} wrapMode="word">
              <span fg={theme.red} attributes={TextAttributes.BOLD}>
                Delete “{targetTitle}”?
              </span>
              <span fg={theme.textDim}> y / enter confirm · esc cancel</span>
            </text>
          </box>
        </>
      ) : null}
      {actionError ? (
        <>
          <box style={{ height: 1 }} />
          <text fg={theme.red} wrapMode="word">
            {truncate(actionError, inner)}
          </text>
        </>
      ) : null}
      <box style={{ height: 1 }} />
      <text fg={theme.textFaint} wrapMode="none">
        {truncate(
          deleting
            ? "Del removes the conversation and its messages, plan, and checkpoints · deleting the current session opens the next recent one"
            : "● current session  ○ other session · number keys jump directly · new sessions open in this workspace",
          inner,
        )}
      </text>
    </ModalFrame>
  );
}
