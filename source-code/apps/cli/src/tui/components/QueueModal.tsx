import { useCallback, useEffect, useRef, useState } from "react";
import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { errorMessage, type UncensoredCodeClient } from "@uncensoredcode/client";
import type { Session, SessionQueueItem } from "@uncensoredcode/protocol";
import { truncate } from "../../format.ts";
import { theme } from "../theme.ts";
import { ModalFrame, modalCardWidth, windowRange, type Viewport } from "./ModalFrame.tsx";
import { queueModeLabel, queueStatusColor, queueStatusLabel, queueStatusMark } from "./QueueDock.tsx";

export interface QueueModalProps {
  client: UncensoredCodeClient;
  session: Session;
  viewport: Viewport;
  onSessionUpdated: (session: Session) => void;
  onClose: () => void;
}

export function QueueModal({ client, session, viewport, onSessionUpdated, onClose }: QueueModalProps) {
  const [queue, setQueue] = useState<SessionQueueItem[]>(session.queue ?? []);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const queueRef = useRef(queue);
  const indexRef = useRef(index);
  const busyRef = useRef(busy);
  queueRef.current = queue;
  indexRef.current = index;
  busyRef.current = busy;
  const waiting = session.status === "waiting";

  const reload = useCallback(async () => {
    try {
      const fresh = await client.getSession(session.id);
      setQueue(fresh.queue ?? []);
      onSessionUpdated(fresh);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, [client, onSessionUpdated, session.id]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (!busyRef.current) void reload();
    }, 650);
    return () => clearInterval(timer);
  }, [reload]);

  const act = async (action: "remove" | "retry" | "clear" | "resume") => {
    if (busyRef.current) return;
    const list = queueRef.current;
    const selected = list[Math.min(indexRef.current, Math.max(0, list.length - 1))];
    if ((action === "remove" || action === "retry") && !selected) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      if (action === "remove" && selected) {
        await client.removeQueueItem(session.id, selected.id);
        setIndex((value) => Math.max(0, Math.min(value, Math.max(0, list.length - 2))));
      } else if (action === "retry" && selected) {
        await client.retryQueueItem(session.id, selected.id);
      } else if (action === "clear") {
        await client.clearQueue(session.id, "finished");
      } else {
        await client.resumeQueue(session.id);
      }
      await reload();
    } catch (actionError) {
      setError(errorMessage(actionError));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  useKeyboard((key) => {
    if (key.eventType === "release") return;
    if (key.name === "escape") {
      key.preventDefault();
      onClose();
      return;
    }
    if (key.ctrl || key.meta || key.option) return;
    const list = queueRef.current;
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
    if (key.name === "d" || key.name === "delete" || key.name === "backspace") {
      key.preventDefault();
      void act("remove");
      return;
    }
    if (key.name === "r") {
      key.preventDefault();
      void act("retry");
      return;
    }
    if (key.name === "c") {
      key.preventDefault();
      void act("clear");
      return;
    }
    if (key.name === "s") {
      key.preventDefault();
      void act("resume");
    }
  });

  const width = modalCardWidth(viewport, 100);
  const inner = Math.max(24, width - 6);
  const maxRows = Math.max(3, Math.min(12, viewport.height - 10));
  const { start, end } = windowRange(queue.length, index, maxRows);
  const selected = queue[Math.min(index, Math.max(0, queue.length - 1))];
  const canRetry = selected && (selected.status === "failed" || selected.status === "cancelled");
  const canResume =
    !busy &&
    !waiting &&
    session.status !== "running" &&
    queue.some((item) => item.status === "queued") &&
    !queue.some((item) => item.status === "sending");
  const footer = "↑↓ choose · d remove · r retry failed · c clear sent · s resume · esc close";

  return (
    <ModalFrame title="Message queue" subtitle={`${queue.length} item${queue.length === 1 ? "" : "s"}`} viewport={viewport} preferredWidth={100} footer={footer}>
      <box style={{ height: 1 }} />
      {queue.length === 0 ? (
        <text fg={theme.textDim} wrapMode="word">
          Nothing queued. Send a message while a run is active and it will wait here, then stay visible when it is sent.
        </text>
      ) : (
        <box style={{ flexDirection: "column" }}>
          {start > 0 ? <text fg={theme.textFaint}>{`  ↑ ${start} more`}</text> : null}
          {queue.slice(start, end).map((item, offset) => {
            const rowIndex = start + offset;
            const active = rowIndex === index;
            return (
              <box key={item.id} style={{ backgroundColor: active ? theme.bgElevated : undefined }}>
                <text wrapMode="none">
                  <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
                    {active ? "❯ " : "  "}
                  </span>
                  <span fg={queueStatusColor(item)}>
                    {queueStatusMark(item)} {queueStatusLabel(item, waiting).padEnd(29)}
                  </span>
                  <span fg={theme.textFaint}>{` ${queueModeLabel(item).padEnd(5)} `}</span>
                  <span fg={item.status === "cancelled" ? theme.textFaint : theme.text}>{truncate(item.text.replace(/\s+/g, " "), Math.max(16, inner - 50))}</span>
                </text>
                {active && (item.error || item.text.trim().length > inner - 50) ? (
                  <text fg={item.error ? theme.red : theme.textDim} wrapMode="word">
                    {`    ${truncate(item.error ?? item.text.replace(/\s+/g, " "), inner - 4)}`}
                  </text>
                ) : null}
              </box>
            );
          })}
          {end < queue.length ? <text fg={theme.textFaint}>{`  ↓ ${queue.length - end} more`}</text> : null}
        </box>
      )}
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
            ? "Updating queue…"
            : canRetry
              ? "r retries this message at the end of the queue."
              : canResume
                ? "Queued messages are paused — press s to resume sending."
                : "Queued messages send automatically after the current run. Sent rows stay until cleared.",
          inner,
        )}
      </text>
    </ModalFrame>
  );
}
