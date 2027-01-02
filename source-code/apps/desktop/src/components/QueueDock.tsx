import { Check, RotateCcw, X } from "lucide-react";
import type { SessionQueueItem } from "@uncensoredcode/protocol";
import { cx } from "./ui";

export interface QueueDockProps {
  queue: SessionQueueItem[];
  waiting: boolean;
  running: boolean;
  onRemove: (itemId: string) => void;
  onRetry: (itemId: string) => void;
  onClear: () => void;
  onResume: () => void;
}

function statusLabel(item: SessionQueueItem, waiting: boolean): string {
  if (item.status === "queued") return waiting ? "Waiting for approval" : "Queued";
  if (item.status === "sending") return "Sending…";
  if (item.status === "sent") return "Sent";
  if (item.status === "failed") return "Failed";
  return "Cancelled";
}

function statusGlyph(item: SessionQueueItem) {
  if (item.status === "sent") return <Check size={11} aria-hidden="true" />;
  if (item.status === "failed" || item.status === "cancelled") return <X size={11} aria-hidden="true" />;
  return <span className="queue-dot" aria-hidden="true" />;
}

export function QueueDock({ queue, waiting, running, onRemove, onRetry, onClear, onResume }: QueueDockProps) {
  if (queue.length === 0) return null;
  const active = queue.filter((item) => item.status === "queued" || item.status === "sending");
  const finished = queue.filter((item) => item.status !== "queued" && item.status !== "sending");
  const ordered = [...active, ...finished];
  const paused = !running && !waiting && active.some((item) => item.status === "queued") && !active.some((item) => item.status === "sending");
  const canClear = finished.length > 0;
  return (
    <section className="queue-dock" aria-label="Message queue">
      <div className="queue-dock-head">
        <div className="queue-dock-title">
          <span className="queue-dock-kicker">Message queue</span>
          <span className="queue-dock-count">
            {active.length} waiting · {finished.length} finished
          </span>
        </div>
        <div className="queue-dock-actions">
          {paused && (
            <button type="button" className="queue-action queue-action-primary" onClick={onResume}>
              Resume queue
            </button>
          )}
          {canClear && (
            <button type="button" className="queue-action" onClick={onClear}>
              Clear finished
            </button>
          )}
        </div>
      </div>
      <div className="queue-dock-list">
        {ordered.map((item) => {
          const activeIndex = active.findIndex((entry) => entry.id === item.id);
          const terminallyRetryable = item.status === "failed" || item.status === "cancelled";
          return (
            <div key={item.id} className={cx("queue-row", `is-${item.status}`)}>
              <span className="queue-row-state">
                {statusGlyph(item)}
                <span>{statusLabel(item, waiting)}</span>
              </span>
              <span className="queue-row-order">{activeIndex >= 0 ? `#${activeIndex + 1}` : item.mode.toUpperCase()}</span>
              <span className="queue-row-mode">{activeIndex >= 0 ? item.mode.toUpperCase() : ""}</span>
              <span className="queue-row-text" title={item.text || (item.images && item.images.length > 0 ? "Image message" : "")}>
                {item.images && item.images.length > 0 ? (
                  <span className="queue-row-images">
                    {item.images.length} image{item.images.length === 1 ? "" : "s"}
                  </span>
                ) : null}
                {item.text.replace(/\s+/g, " ") || (item.images && item.images.length > 0 ? "Image message" : "")}
              </span>
              {terminallyRetryable && (
                <button type="button" className="queue-row-btn" onClick={() => onRetry(item.id)} title="Retry at the end of the queue" aria-label="Retry queued message">
                  <RotateCcw size={12} aria-hidden="true" /> Retry
                </button>
              )}
              {item.status !== "sending" && (
                <button type="button" className="queue-row-btn queue-row-remove" onClick={() => onRemove(item.id)} title="Remove from queue" aria-label="Remove queued message">
                  <X size={12} aria-hidden="true" />
                </button>
              )}
              {item.error && <span className="queue-row-error">{item.error}</span>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export default QueueDock;
