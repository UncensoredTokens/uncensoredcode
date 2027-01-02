import type { RunStats } from "@uncensoredcode/protocol";

export function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

export function formatTime(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatDateTime(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })} · ${formatTime(iso)}`;
}

export function relativeTime(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  const diff = Date.now() - date.getTime();
  if (Number.isNaN(diff)) return "";
  if (diff < 45_000) return "just now";
  if (diff < 3_600_000) return `${Math.max(1, Math.round(diff / 60_000))}m ago`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h ago`;
  if (diff < 7 * 86_400_000) return `${Math.round(diff / 86_400_000)}d ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function formatTokens(value?: number): string {
  if (value === undefined || value === null || Number.isNaN(value)) return "0";
  if (value < 1000) return String(Math.round(value));
  if (value < 1_000_000) {
    const thousands = value / 1000;
    return `${thousands >= 100 ? Math.round(thousands) : thousands.toFixed(1).replace(/\.0$/, "")}k`;
  }
  return `${(value / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`;
}

export function formatCost(value?: number): string {
  if (value === undefined || value === null || Number.isNaN(value)) return "$0.00";
  if (value <= 0) return "$0.00";
  if (value < 0.0001) return "<$0.0001";
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value < 1) return `$${value.toFixed(3)}`;
  return `$${value.toFixed(2)}`;
}

export function formatPrice(value?: number): string {
  if (value === undefined || value === null) return "";
  if (value === 0) return "Free";
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value < 1) return `$${value.toFixed(2)}`;
  return `$${value.toFixed(2)}`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0s";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m ${seconds}s`;
}

export function formatRunStats(stats: RunStats): string {
  return `${formatTokens(stats.totalTokens)} tokens · ${stats.tokensPerSecond.toFixed(1)} tok/s · ${formatDuration(stats.durationMs)}`;
}

export function runStatsDetail(stats: RunStats): string {
  const parts = [`Input ${stats.inputTokens.toLocaleString()} tokens`, `Output ${stats.outputTokens.toLocaleString()} tokens`];
  if (stats.reasoningTokens) parts.push(`Reasoning ${stats.reasoningTokens.toLocaleString()} tokens`);
  parts.push(`Average throughput ${stats.tokensPerSecond.toFixed(1)} tokens/second`);
  parts.push(`Wall time ${formatDuration(stats.durationMs)}`);
  return parts.join(" · ");
}

export function basename(filePath?: string): string {
  if (!filePath) return "";
  const trimmed = filePath.replace(/[\\/]+$/, "");
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
}

export function shortPath(filePath?: string, max = 44): string {
  if (!filePath) return "";
  if (filePath.length <= max) return filePath;
  const base = basename(filePath);
  if (base.length + 6 >= max) return `…${base.slice(-(max - 1))}`;
  const keep = max - base.length - 5;
  return `…${filePath.slice(-(keep + base.length + 1))}`;
}

export function hostOf(url?: string): string {
  if (!url) return "";
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  }
}

export function titleCase(value: string): string {
  if (!value) return "";
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function prettyJson(raw?: string): string {
  if (!raw) return "";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function compactJson(raw?: string, max = 120): string {
  if (!raw) return "";
  try {
    const parsed = JSON.parse(raw) as unknown;
    const text = JSON.stringify(parsed);
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  } catch {
    const text = raw.replace(/\s+/g, " ").trim();
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  }
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

export function stripMarkdownPreview(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/gm, " ")
    .replace(/^\s*[-*+•]\s+/gm, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
