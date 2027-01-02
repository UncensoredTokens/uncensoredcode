import { realpathSync } from "node:fs";
import path from "node:path";
import type { Checkpoint, Plan, PlanTask, RunStats, SessionSummary, TaskStatus, Usage } from "@uncensoredcode/protocol";

export interface Painter {
  enabled: boolean;
  bold: (text: string) => string;
  dim: (text: string) => string;
  italic: (text: string) => string;
  gold: (text: string) => string;
  goldBright: (text: string) => string;
  leaf: (text: string) => string;
  red: (text: string) => string;
  info: (text: string) => string;
  cream: (text: string) => string;
}

const RESET = "\u001b[0m";

function wrap(enabled: boolean, open: string, close: string): (text: string) => string {
  if (!enabled) return (text: string) => text;
  return (text: string) => `\u001b[${open}m${text}\u001b[${close}m`;
}

export function createPainter(enabled: boolean): Painter {
  const dark = process.env.UNCENSOREDCODE_THEME?.toLowerCase() === "dark";
  return {
    enabled,
    bold: wrap(enabled, "1", "22"),
    dim: wrap(enabled, "2", "22"),
    italic: wrap(enabled, "3", "23"),
    gold: wrap(enabled, dark ? "38;2;85;112;210" : "38;2;59;87;198", "39"),
    goldBright: wrap(enabled, dark ? "38;2;157;178;247" : "38;2;50;73;174", "39"),
    leaf: wrap(enabled, dark ? "38;2;88;190;134" : "38;2;30;127;78", "39"),
    red: wrap(enabled, dark ? "38;2;224;112;112" : "38;2;196;60;66", "39"),
    info: wrap(enabled, dark ? "38;2;92;147;168" : "38;2;63;126;147", "39"),
    cream: wrap(enabled, dark ? "38;2;236;237;241" : "38;2;20;22;28", "39"),
  };
}

export function colorEnabledFor(stream: { isTTY?: boolean }): boolean {
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "") return false;
  if (process.env.TERM === "dumb") return false;
  return stream.isTTY === true;
}

export function stripAnsi(text: string): string {
  return text.replace(/\u001b\[[0-9;]*m/g, "");
}

export function visibleLength(text: string): number {
  return Array.from(stripAnsi(text)).length;
}

export function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  const chars = Array.from(clean);
  if (chars.length <= max) return clean;
  if (max <= 1) return chars.slice(0, Math.max(0, max)).join("");
  return `${chars.slice(0, max - 1).join("")}…`;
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

export function truncateKeepEnds(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  const chars = Array.from(clean);
  if (chars.length <= max) return clean;
  if (max <= 5) return truncate(clean, max);
  const head = Math.ceil((max - 1) / 2);
  const tail = Math.floor((max - 1) / 2);
  return `${chars.slice(0, head).join("")}…${chars.slice(chars.length - tail).join("")}`;
}

export function shortId(id: string, length = 8): string {
  const clean = id.trim();
  if (clean.length <= length) return clean;
  return clean.slice(0, length);
}

export function formatRelativeTime(iso: string | undefined, nowMs = Date.now()): string {
  if (!iso) return "—";
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "—";
  const diff = nowMs - time;
  if (diff < 0 && diff > -60_000) return "just now";
  if (diff < 0) return new Date(time).toISOString().slice(0, 10);
  const seconds = Math.floor(diff / 1000);
  if (seconds < 10) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(time).toISOString().slice(0, 10);
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0s";
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const restSeconds = seconds % 60;
  if (minutes < 60) return restSeconds ? `${minutes}m ${restSeconds}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes ? `${hours}h ${restMinutes}m` : `${hours}h`;
}

export function formatTokens(count: number | undefined): string {
  if (count === undefined || !Number.isFinite(count)) return "0";
  const abs = Math.abs(count);
  if (abs < 1000) return String(Math.round(count));
  if (abs < 1_000_000) {
    const value = count / 1000;
    return `${value >= 100 ? Math.round(value) : value.toFixed(1)}k`;
  }
  const value = count / 1_000_000;
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)}M`;
}

export function formatExactTokens(count: number | undefined): string {
  if (count === undefined || !Number.isFinite(count)) return "0";
  return Math.round(count).toLocaleString("en-US");
}

export function formatClockTime(iso: string | undefined): string {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  const date = new Date(time);
  const hours24 = date.getHours();
  const suffix = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 || 12;
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours12}:${minutes} ${suffix}`;
}

export function formatElapsedMs(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return formatDuration(ms);
}

export function toolGlyph(name: string): string {
  switch (name) {
    case "read":
      return "→";
    case "grep":
    case "glob":
      return "*";
    case "write":
    case "edit":
      return "✎";
    case "bash":
    case "bash_job":
      return "$";
    case "web_search":
    case "web_fetch":
      return "↗";
    case "subagent":
      return "◇";
    case "submit_plan":
    case "update_task":
      return "▣";
    default:
      return "·";
  }
}

export function displayToolLabel(name: string): string {
  switch (name) {
    case "read":
      return "Read";
    case "write":
      return "Write";
    case "edit":
      return "Edit";
    case "glob":
      return "Glob";
    case "grep":
      return "Grep";
    case "bash":
      return "Bash";
    case "bash_job":
      return "Job";
    case "web_search":
      return "Search";
    case "web_fetch":
      return "Fetch";
    case "subagent":
      return "Subagent";
    case "submit_plan":
      return "Plan";
    case "update_task":
      return "Task";
    default:
      return name;
  }
}

export function compactToolResultHint(name: string, result: string | undefined, status: string): string {
  if (status === "error") return "failed";
  if (status === "cancelled") return "stopped";
  if (!result) return "";
  const trimmed = result.trim();
  if (!trimmed) return "";
  if (name === "grep" || name === "glob") {
    const matchCount = trimmed.match(/\b(\d+)\s+match(?:es)?\b/i) ?? trimmed.match(/\b(\d+)\s+file(?:s)?\b/i);
    if (matchCount) {
      const n = Number(matchCount[1]);
      return name === "grep" ? `${n} ${n === 1 ? "match" : "matches"}` : `${n} ${n === 1 ? "file" : "files"}`;
    }
    const lines = trimmed.split(/\r?\n/).filter((line) => line.trim().length > 0);
    if (lines.length === 1 && /no matches|none found|0 files/i.test(lines[0])) return "0 matches";
    if (lines.length > 0) return `${lines.length} ${lines.length === 1 ? "match" : "matches"}`;
  }
  if (name === "read") {
    const lines = trimmed.split(/\r?\n/);
    if (lines.length > 1) return `${lines.length} lines`;
  }
  if (name === "write" || name === "edit") {
    const bytes = trimmed.match(/\b(\d+)\s+bytes?\b/i);
    if (bytes) return `${bytes[1]}B`;
  }
  return "";
}

export function displayModelName(model: string | undefined, fallback?: string): string {
  const raw = (model ?? "").trim() || (fallback ?? "").trim() || "model";
  const tail = raw.includes("/") ? raw.slice(raw.lastIndexOf("/") + 1) : raw;
  return tail.replace(/:free$/i, "").replace(/[_-]+/g, " ").trim() || raw;
}

export function formatRunStatsLine(stats: RunStats): string {
  const seconds = stats.durationMs < 60_000 ? `${(stats.durationMs / 1000).toFixed(1)}s` : formatDuration(stats.durationMs);
  return `${formatTokens(stats.totalTokens)} tokens · ${stats.tokensPerSecond.toFixed(1)} tok/s · ${seconds}`;
}

export function formatContextWindow(tokens: number | undefined): string {
  if (tokens === undefined || !Number.isFinite(tokens) || tokens <= 0) return "—";
  if (tokens >= 1_000_000) {
    const value = tokens / 1_000_000;
    return `${Number.isInteger(value) ? value : value.toFixed(1)}M`;
  }
  if (tokens >= 1000) {
    const value = tokens / 1000;
    return `${Number.isInteger(value) ? value : value.toFixed(1)}k`;
  }
  return String(tokens);
}

export function formatCost(usd: number | undefined): string | undefined {
  if (usd === undefined || !Number.isFinite(usd)) return undefined;
  if (usd === 0) return "$0";
  if (Math.abs(usd) < 0.01) return `$${usd.toFixed(4)}`;
  if (Math.abs(usd) < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

export function formatPrice(inputPrice: number | undefined, outputPrice: number | undefined): string {
  const one = (value: number | undefined): string => {
    if (value === undefined || !Number.isFinite(value)) return "?";
    if (value === 0) return "0";
    if (value < 1) return value.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
    return value.toFixed(2);
  };
  if (inputPrice === undefined && outputPrice === undefined) return "—";
  return `$${one(inputPrice)}/$${one(outputPrice)}`;
}

export function formatUsageLine(usage: Usage | undefined, model?: string): string {
  if (!usage) return "";
  const parts: string[] = [];
  parts.push(`${formatTokens(usage.inputTokens)} in`);
  parts.push(`${formatTokens(usage.outputTokens)} out`);
  if (usage.reasoningTokens) parts.push(`${formatTokens(usage.reasoningTokens)} reasoning`);
  const cost = formatCost(usage.costUsd);
  if (cost) parts.push(cost);
  const head = `tokens ${parts.join(" · ")}`;
  return model ? `${head} · ${model}` : head;
}

export function table(headers: string[], rows: string[][], align: Array<"left" | "right"> = []): string {
  const widths = headers.map((header, column) => {
    let width = visibleLength(header);
    for (const row of rows) {
      const cell = row[column] ?? "";
      width = Math.max(width, visibleLength(cell));
    }
    return width;
  });
  const renderRow = (cells: string[]): string => {
    const parts = widths.map((width, column) => {
      const cell = cells[column] ?? "";
      const pad = Math.max(0, width - visibleLength(cell));
      if (align[column] === "right") return `${" ".repeat(pad)}${cell}`;
      return `${cell}${" ".repeat(pad)}`;
    });
    return parts.join("  ").replace(/\s+$/, "");
  };
  const lines = [renderRow(headers)];
  lines.push(widths.map((width) => "─".repeat(width)).join("  "));
  for (const row of rows) lines.push(renderRow(row));
  return lines.join("\n");
}

export function summarizeToolArgs(name: string, rawArgs: string): string {
  let parsed: Record<string, unknown> | undefined;
  try {
    const candidate = JSON.parse(rawArgs);
    if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
      parsed = candidate as Record<string, unknown>;
    }
  } catch {
    parsed = undefined;
  }
  const pick = (...keys: string[]): string | undefined => {
    if (!parsed) return undefined;
    for (const key of keys) {
      const value = parsed[key];
      if (typeof value === "string" && value.trim()) return value;
      if (typeof value === "number" || typeof value === "boolean") return String(value);
    }
    return undefined;
  };
  let summary: string | undefined;
  switch (name) {
    case "read":
    case "write":
    case "edit":
      summary = pick("path", "file_path", "file", "filename");
      break;
    case "bash":
      summary = pick("command", "cmd", "script");
      break;
    case "bash_job": {
      const action = pick("action");
      const job = pick("jobId", "job_id", "id");
      summary = [action, job].filter(Boolean).join(" ") || "background job";
      break;
    }
    case "glob":
      summary = pick("pattern", "glob", "path");
      break;
    case "grep": {
      const pattern = pick("pattern", "query", "regex");
      const scope = pick("path", "glob", "include");
      summary = pattern ? `${pattern}${scope ? ` in ${scope}` : ""}` : scope;
      break;
    }
    case "web_search":
      summary = pick("query", "search", "q");
      break;
    case "web_fetch":
      summary = pick("url", "href", "link");
      break;
    case "submit_plan":
      summary = pick("summary", "goal", "title") ?? "plan";
      break;
    case "update_task": {
      const task = pick("taskId", "task_id", "id", "title");
      const status = pick("status");
      summary = [task, status].filter(Boolean).join(" → ") || undefined;
      break;
    }
    default:
      summary = pick("path", "file_path", "command", "pattern", "title", "summary", "description", "query");
      break;
  }
  const text = (summary ?? rawArgs ?? "").replace(/\s+/g, " ").trim();
  return truncate(text, 88);
}

export function firstLine(text: string, max = 120): string {
  const line = text.split(/\r?\n/).find((entry) => entry.trim().length > 0) ?? "";
  return truncate(line, max);
}

export function taskStatusGlyph(status: TaskStatus): string {
  switch (status) {
    case "pending":
      return "○";
    case "in_progress":
      return "◐";
    case "done":
      return "●";
    case "blocked":
      return "!";
    case "cancelled":
      return "×";
  }
}

export function formatPlanLines(plan: Plan): string[] {
  const lines: string[] = [];
  lines.push(`Plan · ${plan.goal}`);
  if (plan.summary) lines.push(`  ${truncate(plan.summary, 160)}`);
  const done = plan.tasks.filter((task) => task.status === "done").length;
  lines.push(`  ${done}/${plan.tasks.length} tasks · current plan`);
  plan.tasks.forEach((task: PlanTask, index) => {
    const owner = task.owner ? ` @${task.owner}` : "";
    lines.push(`  ${String(index + 1).padStart(2)}. ${taskStatusGlyph(task.status)} ${task.title}${owner}`);
    if (task.description && task.description !== task.title) {
      lines.push(`      ${truncate(task.description, 140)}`);
    }
  });
  if (plan.risks.length > 0) {
    lines.push("  Risks:");
    for (const risk of plan.risks) lines.push(`   - ${truncate(risk, 140)}`);
  }
  return lines;
}

export function formatCheckpoint(checkpoint: Checkpoint | undefined): string {
  if (!checkpoint) return "";
  return `${checkpoint.label || "checkpoint"} (${checkpoint.beforeSha.slice(0, 8)})`;
}

export function normalizeWorkspace(workspace: string): string {
  let resolved = workspace.trim();
  if (!resolved) return "";
  try {
    resolved = realpathSync.native(resolved);
  } catch {
    try {
      resolved = path.resolve(resolved);
    } catch {
      undefined;
    }
  }
  resolved = resolved.replace(/[\\/]+$/, "");
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function pickLastSession(sessions: SessionSummary[], workspace: string, fallbackToAny = true): SessionSummary | undefined {
  const sorted = [...sessions].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const target = normalizeWorkspace(workspace);
  const inWorkspace = sorted.find((session) => normalizeWorkspace(session.workspace) === target);
  if (inWorkspace) return inWorkspace;
  return fallbackToAny ? sorted[0] : undefined;
}

export { RESET };
