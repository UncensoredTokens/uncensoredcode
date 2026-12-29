import type { Usage } from "@uncensoredcode/protocol";
import { isRecord } from "@uncensoredcode/providers";
import { EngineError } from "./types";

export function nowIso(): string {
  return new Date().toISOString();
}

export function newId(prefix: string): string {
  const raw = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID().replace(/-/g, "")
    : `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  return `${prefix}_${raw.slice(0, 12)}`;
}

export function deepClone<T>(value: T): T {
  return structuredClone(value);
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  return String(err);
}

export function errorCode(err: unknown): string | undefined {
  if (err instanceof EngineError) return err.code;
  if (isRecord(err) && typeof err.code === "string") return err.code;
  return undefined;
}

export function zeroUsage(): Usage {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
}

export function normalizeUsage(usage: Usage | undefined): Usage {
  if (!usage) return zeroUsage();
  const inputTokens = Number.isFinite(usage.inputTokens) ? usage.inputTokens : 0;
  const outputTokens = Number.isFinite(usage.outputTokens) ? usage.outputTokens : 0;
  const total = Number.isFinite(usage.totalTokens) ? usage.totalTokens : 0;
  const normalized: Usage = { inputTokens, outputTokens, totalTokens: Math.max(total, inputTokens + outputTokens) };
  if (usage.costUsd !== undefined) normalized.costUsd = usage.costUsd;
  if (usage.reasoningTokens !== undefined) normalized.reasoningTokens = usage.reasoningTokens;
  if (usage.cachedInputTokens !== undefined) normalized.cachedInputTokens = usage.cachedInputTokens;
  return normalized;
}

export function addUsageTotals(base: Usage | undefined, delta: Usage): Usage {
  const total = base ? normalizeUsage(base) : zeroUsage();
  total.inputTokens += delta.inputTokens ?? 0;
  total.outputTokens += delta.outputTokens ?? 0;
  total.totalTokens += delta.totalTokens || (delta.inputTokens ?? 0) + (delta.outputTokens ?? 0);
  if (delta.costUsd !== undefined) total.costUsd = Math.round(((total.costUsd ?? 0) + delta.costUsd) * 1e10) / 1e10;
  if (delta.reasoningTokens !== undefined) total.reasoningTokens = (total.reasoningTokens ?? 0) + delta.reasoningTokens;
  if (delta.cachedInputTokens !== undefined) total.cachedInputTokens = (total.cachedInputTokens ?? 0) + delta.cachedInputTokens;
  return total;
}

export function truncateText(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 3))}...`;
}

export function toStringArray(value: unknown): string[] {
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim()) out.push(item.trim());
    else if (typeof item === "number" && Number.isFinite(item)) out.push(String(item));
  }
  return out;
}

export function extractJson(text: string): unknown {
  if (!text) return undefined;
  let cleaned = text.trim();
  const fenced = /```(?:json|JSON)?\s*([\s\S]*?)```/.exec(cleaned);
  if (fenced && fenced[1]) cleaned = fenced[1].trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    void 0;
  }
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(cleaned.slice(start, end + 1));
    } catch {
      void 0;
    }
  }
  const arrStart = cleaned.indexOf("[");
  const arrEnd = cleaned.lastIndexOf("]");
  if (arrStart !== -1 && arrEnd > arrStart) {
    try {
      return JSON.parse(cleaned.slice(arrStart, arrEnd + 1));
    } catch {
      void 0;
    }
  }
  return undefined;
}

export function safeSegment(value: string): string {
  const cleaned = value.trim().replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 48) : "task";
}

export function isIgnoredWorkspacePath(relativePath: string): boolean {
  const parts = relativePath.split(/[\\/]+/);
  return parts.some((part) => part === "node_modules" || part === ".git" || part === ".uncensoredcode");
}

export function expandHome(input: string): string {
  if (input === "~") return process.env.USERPROFILE ?? process.env.HOME ?? input;
  if (input.startsWith("~/") || input.startsWith("~\\")) {
    const home = process.env.USERPROFILE ?? process.env.HOME;
    if (home) return `${home}${input.slice(1)}`;
  }
  return input;
}

export type SchemaLike<T> = {
  safeParse: (value: unknown) => { success: true; data: T } | { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } };
};

export function parseInput<T>(schema: SchemaLike<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value ?? {});
  if (result.success) return result.data;
  const detail = result.error.issues
    .map((issue) => `${issue.path.map((part) => String(part)).join(".") || label}: ${issue.message}`)
    .join("; ");
  throw new EngineError(`Invalid ${label}: ${detail}`, "validation_error", 400, result.error.issues);
}
