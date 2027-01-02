import { TextAttributes } from "@opentui/core";
import type { SessionQueueItem } from "@uncensoredcode/protocol";
import { truncate } from "../../format.ts";
import { theme } from "../theme.ts";

export function queueStatusLabel(item: SessionQueueItem, waitingForApproval: boolean): string {
  if (item.status === "queued") return waitingForApproval ? "queued · waiting for approval" : "queued";
  if (item.status === "sending") return "sending…";
  if (item.status === "sent") return "sent";
  if (item.status === "failed") return "failed";
  return "cancelled";
}

export function queueStatusColor(item: SessionQueueItem): string | undefined {
  if (item.status === "queued") return theme.goldBright;
  if (item.status === "sending") return theme.info;
  if (item.status === "sent") return theme.leaf;
  if (item.status === "failed") return theme.red;
  return theme.textFaint;
}

export function queueStatusMark(item: SessionQueueItem): string {
  if (item.status === "queued") return "◷";
  if (item.status === "sending") return "◐";
  if (item.status === "sent") return "✓";
  if (item.status === "failed") return "✕";
  return "⊘";
}

export function queueModeLabel(item: SessionQueueItem): string {
  return item.mode === "plan" ? "PLAN" : item.mode === "swarm" ? "SWARM" : "BUILD";
}

export interface QueueDockProps {
  queue: SessionQueueItem[];
  waitingForApproval: boolean;
  width: number;
  maxRows?: number;
}

export function QueueDock({ queue, waitingForApproval, width, maxRows = 4 }: QueueDockProps) {
  if (queue.length === 0) return null;
  const active = queue.filter((item) => item.status === "queued" || item.status === "sending");
  const finished = queue.filter((item) => item.status !== "queued" && item.status !== "sending");
  const ordered = [...active, ...finished.slice(-Math.max(1, maxRows - Math.min(active.length, maxRows)))];
  const visible = ordered.slice(0, maxRows);
  const hidden = queue.length - visible.length;
  const activeCount = active.length;
  const sentCount = finished.filter((item) => item.status === "sent").length;
  return (
    <box style={{ marginX: 1, paddingX: 2, backgroundColor: theme.bgPanel, border: ["left"], borderColor: theme.gold, flexDirection: "column", flexShrink: 0 }}>
      <text fg={theme.textDim} wrapMode="none">
        <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
          queue
        </span>
        {`  ${activeCount} waiting · ${sentCount} sent${hidden > 0 ? ` · ${hidden} more in /queue` : ""}`}
      </text>
      {visible.map((item) => {
        const label = queueStatusLabel(item, waitingForApproval);
        const queueIndex = active.findIndex((entry) => entry.id === item.id);
        return (
          <text key={item.id} wrapMode="none">
            <span fg={queueStatusColor(item)}>
              {queueStatusMark(item)} {label}
            </span>
            <span fg={theme.textFaint}>{`  ${queueIndex >= 0 ? `#${queueIndex + 1} ` : ""}${queueModeLabel(item)}  `}</span>
            <span fg={item.status === "cancelled" ? theme.textFaint : theme.text}>{truncate(item.text.replace(/\s+/g, " "), Math.max(18, width - 42))}</span>
          </text>
        );
      })}
    </box>
  );
}
