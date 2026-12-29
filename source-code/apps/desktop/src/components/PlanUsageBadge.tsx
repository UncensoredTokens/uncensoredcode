import { useEffect, useRef, useState } from "react";
import { ChevronDown, ExternalLink, Gauge } from "lucide-react";
import type { PlanUsageSummary, ProviderSummary } from "@uncensoredcode/protocol";
import { openExternal } from "../api";
import { formatTokens } from "../lib/format";
import { cx } from "./ui";

const USAGE_URL = "https://chatgpt.com/settings/usage";

const WINDOW_LABELS: Record<string, string> = {
  last5Hours: "Last 5 hours",
  today: "Today",
  last7Days: "Last 7 days",
  last30Days: "Last 30 days",
  allTime: "All time",
};

export interface PlanUsageBadgeProps {
  providers: ProviderSummary[];
  usage: PlanUsageSummary[];
  selectedProviderId?: string | null;
}

function windowValue(summary: PlanUsageSummary | undefined, key: string) {
  return summary?.windows.find((window) => window.key === key);
}

export function PlanUsageBadge({ providers, usage, selectedProviderId }: PlanUsageBadgeProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const provider = providers.find((item) => item.id === selectedProviderId);
  const summary = provider ? usage.find((item) => item.providerId === provider.id) : undefined;

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!provider || provider.kind !== "openai-chatgpt") return null;
  const today = windowValue(summary, "today");
  const last5h = windowValue(summary, "last5Hours");
  const last7d = windowValue(summary, "last7Days");
  const last30d = windowValue(summary, "last30Days");
  const allTime = windowValue(summary, "allTime");

  return (
    <div className="plan-usage" ref={ref}>
      <button
        type="button"
        className={cx("plan-usage-chip", open && "is-open")}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Usage recorded in UncensoredCode on your ChatGPT plan"
      >
        <Gauge size={13} aria-hidden="true" />
        <span>Using ChatGPT plan</span>
        <span className="plan-usage-chip-count">{formatTokens(today?.totalTokens ?? 0)} today</span>
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open && (
        <section className="plan-usage-popover" role="dialog" aria-label="ChatGPT plan usage">
          <header className="plan-usage-head">
            <div>
              <div className="plan-usage-title">ChatGPT plan usage</div>
              <div className="plan-usage-account">{provider.accountLabel ?? provider.name}</div>
            </div>
            <Gauge size={16} aria-hidden="true" />
          </header>
          <div className="plan-usage-windows">
            {[
              ["last5Hours", last5h],
              ["today", today],
              ["last7Days", last7d],
              ["last30Days", last30d],
              ["allTime", allTime],
            ].map(([key, item]) => {
              const value = item as ReturnType<typeof windowValue>;
              return (
                <div className="plan-usage-window" key={String(key)}>
                  <span>{WINDOW_LABELS[String(key)]}</span>
                  <strong>{formatTokens(value?.totalTokens ?? 0)}</strong>
                  <small>{value?.requests ?? 0} requests</small>
                </div>
              );
            })}
          </div>
          {today && (
            <div className="plan-usage-detail">
              <span>Input {formatTokens(today.inputTokens)}</span>
              <span>Cached {formatTokens(today.cachedInputTokens)}</span>
              <span>Output {formatTokens(today.outputTokens)}</span>
              <span>Reasoning {formatTokens(today.reasoningTokens)}</span>
            </div>
          )}
          {(summary?.models.length ?? 0) > 0 && (
            <div className="plan-usage-models">
              <div className="mini-label">Models recorded in UncensoredCode</div>
              {summary!.models.slice(0, 6).map((model) => (
                <div className="plan-usage-model" key={model.model}>
                  <span>{model.model}</span>
                  <span>{formatTokens(model.totalTokens)}</span>
                </div>
              ))}
            </div>
          )}
          <p className="plan-usage-note">
            Recorded in UncensoredCode. Your ChatGPT plan is shared with ChatGPT, Codex and other connected apps, so this is not your remaining plan limit.
          </p>
          <button
            type="button"
            className="plan-usage-manage"
            onClick={() => void openExternal(USAGE_URL)}
          >
            Manage usage in ChatGPT
            <ExternalLink size={12} aria-hidden="true" />
          </button>
        </section>
      )}
    </div>
  );
}

export default PlanUsageBadge;
