import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  PlanUsageCounters,
  PlanUsageModel,
  PlanUsageSummary,
  PlanUsageWindow,
  ProviderConfig,
  Usage,
} from "@uncensoredcode/protocol";

export interface PlanUsageRecordInput {
  providerId: string;
  accountLabel?: string;
  sessionId?: string;
  runId?: string;
  model: string;
  eventKey: string;
  requestId?: string;
  createdAt: string;
  usage: Usage;
}

interface CounterRow {
  requests: number;
  input_tokens: number | null;
  cached_input_tokens: number | null;
  output_tokens: number | null;
  reasoning_tokens: number | null;
  total_tokens: number | null;
}

interface ModelRow extends CounterRow {
  model: string;
}

function counters(row: CounterRow | null | undefined): PlanUsageCounters {
  return {
    requests: Number(row?.requests ?? 0),
    inputTokens: Number(row?.input_tokens ?? 0),
    cachedInputTokens: Number(row?.cached_input_tokens ?? 0),
    outputTokens: Number(row?.output_tokens ?? 0),
    reasoningTokens: Number(row?.reasoning_tokens ?? 0),
    totalTokens: Number(row?.total_tokens ?? 0),
  };
}

function startOfLocalDay(now: Date): Date {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  return date;
}

export class PlanUsageStore {
  private db: Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath, { create: true });
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS plan_usage_events (id INTEGER PRIMARY KEY AUTOINCREMENT, event_key TEXT NOT NULL UNIQUE, provider_id TEXT NOT NULL, account_label TEXT, session_id TEXT, run_id TEXT, model TEXT NOT NULL, request_id TEXT, created_at TEXT NOT NULL, input_tokens INTEGER NOT NULL DEFAULT 0, cached_input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, reasoning_tokens INTEGER NOT NULL DEFAULT 0, total_tokens INTEGER NOT NULL DEFAULT 0);",
    );
    this.db.exec("CREATE INDEX IF NOT EXISTS plan_usage_provider_time ON plan_usage_events (provider_id, created_at);");
  }

  record(input: PlanUsageRecordInput): boolean {
    const usage = input.usage;
    const result = this.db
      .query(
        "INSERT OR IGNORE INTO plan_usage_events (event_key, provider_id, account_label, session_id, run_id, model, request_id, created_at, input_tokens, cached_input_tokens, output_tokens, reasoning_tokens, total_tokens) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        input.eventKey,
        input.providerId,
        input.accountLabel ?? null,
        input.sessionId ?? null,
        input.runId ?? null,
        input.model,
        input.requestId ?? null,
        input.createdAt,
        Math.max(0, Math.round(usage.inputTokens ?? 0)),
        Math.max(0, Math.round(usage.cachedInputTokens ?? 0)),
        Math.max(0, Math.round(usage.outputTokens ?? 0)),
        Math.max(0, Math.round(usage.reasoningTokens ?? 0)),
        Math.max(0, Math.round(usage.totalTokens || (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0))),
      );
    return Number(result.changes ?? 0) > 0;
  }

  private window(providerId: string, key: PlanUsageWindow["key"], since?: Date): PlanUsageWindow {
    const sql =
      "SELECT COUNT(*) AS requests, COALESCE(SUM(input_tokens), 0) AS input_tokens, COALESCE(SUM(cached_input_tokens), 0) AS cached_input_tokens, COALESCE(SUM(output_tokens), 0) AS output_tokens, COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens, COALESCE(SUM(total_tokens), 0) AS total_tokens FROM plan_usage_events WHERE provider_id = ?" +
      (since ? " AND created_at >= ?" : "");
    const row = (
      since
        ? this.db.query(sql).get(providerId, since.toISOString())
        : this.db.query(sql).get(providerId)
    ) as CounterRow | null;
    const window: PlanUsageWindow = { key, ...counters(row) };
    if (since) window.since = since.toISOString();
    return window;
  }

  summary(provider: ProviderConfig, now = new Date()): PlanUsageSummary {
    const last = this.db
      .query("SELECT MAX(created_at) AS last_request_at FROM plan_usage_events WHERE provider_id = ?")
      .get(provider.id) as { last_request_at?: string | null } | null;
    const windows: PlanUsageWindow[] = [
      this.window(provider.id, "last5Hours", new Date(now.getTime() - 5 * 60 * 60 * 1000)),
      this.window(provider.id, "today", startOfLocalDay(now)),
      this.window(provider.id, "last7Days", new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)),
      this.window(provider.id, "last30Days", new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)),
      this.window(provider.id, "allTime"),
    ];
    const rows = this.db
      .query(
        "SELECT model, COUNT(*) AS requests, COALESCE(SUM(input_tokens), 0) AS input_tokens, COALESCE(SUM(cached_input_tokens), 0) AS cached_input_tokens, COALESCE(SUM(output_tokens), 0) AS output_tokens, COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens, COALESCE(SUM(total_tokens), 0) AS total_tokens FROM plan_usage_events WHERE provider_id = ? GROUP BY model ORDER BY SUM(total_tokens) DESC, model ASC",
      )
      .all(provider.id) as ModelRow[];
    const models: PlanUsageModel[] = rows.map((row) => ({ model: row.model, ...counters(row) }));
    const summary: PlanUsageSummary = {
      providerId: provider.id,
      providerName: provider.name,
      generatedAt: now.toISOString(),
      windows,
      models,
    };
    if (provider.accountLabel) summary.accountLabel = provider.accountLabel;
    if (last?.last_request_at) summary.lastRequestAt = last.last_request_at;
    return summary;
  }

  clear(providerId?: string): void {
    if (providerId) this.db.query("DELETE FROM plan_usage_events WHERE provider_id = ?").run(providerId);
    else this.db.query("DELETE FROM plan_usage_events").run();
  }

  close(): void {
    this.db.close();
  }
}
