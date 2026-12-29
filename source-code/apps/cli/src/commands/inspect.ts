import { errorMessage } from "@uncensoredcode/client";
import type { ConfigResponse, HealthResponse, ModelInfo, ProviderSummary, SessionSummary, UncensoredCodeConnectionInfo } from "@uncensoredcode/protocol";
import { flagBool, flagString, parseArgs, type ParsedArgs } from "../args.ts";
import {
  colorEnabledFor,
  createPainter,
  formatContextWindow,
  formatDuration,
  formatPrice,
  formatRelativeTime,
  shortId,
  table,
  truncate,
  truncateKeepEnds,
} from "../format.ts";
import { requireDaemon, type CliError } from "../session-utils.ts";

function checkArgs(command: string, parsed: ParsedArgs): number | undefined {
  if (parsed.unknown.length > 0) {
    process.stderr.write(`uncensoredcode ${command}: unknown option ${parsed.unknown[0]}. Try \`uncensoredcode ${command} --help\`.\n`);
    return 1;
  }
  if (parsed.missing.length > 0) {
    process.stderr.write(`uncensoredcode ${command}: missing value for --${parsed.missing[0]}.\n`);
    return 1;
  }
  return undefined;
}

export async function sessionsCommand(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv, {
    boolean: ["json", "help"],
    value: ["server"],
    alias: { h: "help" },
  });
  if (flagBool(parsed.flags, "help")) {
    process.stdout.write("Usage: uncensoredcode sessions [--json] [--server url]\n\nLists sessions, newest first.\n");
    return 0;
  }
  const bad = checkArgs("sessions", parsed);
  if (bad !== undefined) return bad;
  const paint = createPainter(colorEnabledFor(process.stdout));
  const { client } = await requireDaemon(parsed.flags);
  const { sessions } = await client.listSessions();
  const sorted = [...sessions].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  if (flagBool(parsed.flags, "json")) {
    process.stdout.write(`${JSON.stringify({ sessions: sorted }, null, 2)}\n`);
    return 0;
  }
  if (sorted.length === 0) {
    process.stdout.write(`No sessions yet. Start one with ${paint.gold('uncensoredcode run "..."')} or launch ${paint.gold("uncensoredcode")}.\n`);
    return 0;
  }
  const statusPaint = (status: SessionSummary["status"]): string => {
    if (status === "running") return paint.gold(status);
    if (status === "waiting") return paint.goldBright(status);
    if (status === "error") return paint.red(status);
    return paint.dim(status);
  };
  const modePaint = (mode: SessionSummary["mode"]): string => (mode === "plan" ? paint.info(mode.toUpperCase()) : paint.gold(mode.toUpperCase()));
  const rows = sorted.map((session) => [
    paint.dim(shortId(session.id, 8)),
    truncate(session.title || "untitled", 46),
    modePaint(session.mode),
    statusPaint(session.status),
    formatRelativeTime(session.updatedAt),
  ]);
  process.stdout.write(
    `${table([paint.bold("ID"), paint.bold("TITLE"), paint.bold("MODE"), paint.bold("STATUS"), paint.bold("UPDATED")], rows)}\n`,
  );
  const running = sorted.filter((session) => session.status === "running").length;
  process.stdout.write(
    paint.dim(`\n${sorted.length} session${sorted.length === 1 ? "" : "s"}${running ? ` · ${running} running` : ""} · resume with uncensoredcode run --session <id> "..."\n`),
  );
  return 0;
}

export async function providersCommand(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv, {
    boolean: ["json", "help"],
    value: ["server"],
    alias: { h: "help" },
  });
  if (flagBool(parsed.flags, "help")) {
    process.stdout.write("Usage: uncensoredcode providers [--json] [--server url]\n\nLists configured providers.\n");
    return 0;
  }
  const bad = checkArgs("providers", parsed);
  if (bad !== undefined) return bad;
  const paint = createPainter(colorEnabledFor(process.stdout));
  const { client } = await requireDaemon(parsed.flags);
  const { providers } = await client.listProviders();
  let config: ConfigResponse | undefined;
  try {
    config = await client.getConfig();
  } catch {
    config = undefined;
  }
  if (flagBool(parsed.flags, "json")) {
    process.stdout.write(`${JSON.stringify({ providers, defaultProviderId: config?.config.defaultProviderId, defaultModelId: config?.config.defaultModelId }, null, 2)}\n`);
    return 0;
  }
  if (providers.length === 0) {
    process.stdout.write(
      `No providers configured yet. Launch ${paint.gold("uncensoredcode")} and run ${paint.gold("/connect")} to add Ollama, OpenAI, OpenRouter, uncensoredtokens.com or a custom endpoint.\n`,
    );
    return 0;
  }
  const defaultProvider = config?.config.defaultProviderId;
  const rows = providers.map((provider: ProviderSummary) => {
    const isDefault = defaultProvider === provider.id;
    const model = provider.defaultModel ?? (provider.models.length > 0 ? provider.models[0] : "—");
    return [
      paint.dim(shortId(provider.id, 14)),
      `${isDefault ? paint.gold("★ ") : ""}${provider.name}${isDefault ? paint.dim(" (default)") : ""}`,
      provider.kind,
      paint.dim(truncateKeepEnds(provider.baseUrl, 38)),
      provider.hasApiKey ? paint.leaf("set") : paint.dim("—"),
      truncate(model, 30),
    ];
  });
  process.stdout.write(
    `${table(
      [paint.bold("ID"), paint.bold("NAME"), paint.bold("KIND"), paint.bold("BASE URL"), paint.bold("KEY"), paint.bold("DEFAULT MODEL")],
      rows,
    )}\n`,
  );
  if (config?.config.defaultModelId) {
    process.stdout.write(paint.dim(`\ndefault: ${config.config.defaultProviderId ?? "auto"}/${config.config.defaultModelId}\n`));
  }
  return 0;
}

interface ProviderModelsEntry {
  providerId: string;
  providerName: string;
  models: ModelInfo[];
  source?: string;
  warning?: string;
  error?: string;
}

function capabilityBadges(model: ModelInfo, paint: ReturnType<typeof createPainter>): string {
  const badges: string[] = [];
  if (model.capabilities.tools) badges.push(paint.gold("tools"));
  if (model.capabilities.reasoning) badges.push(paint.info("reasoning"));
  if (model.capabilities.vision) badges.push(paint.cream("vision"));
  if (model.capabilities.streaming) badges.push(paint.dim("streaming"));
  return badges.length > 0 ? badges.join(" ") : paint.dim("—");
}

function printProviderModels(entry: ProviderModelsEntry, paint: ReturnType<typeof createPainter>): void {
  const heading = `${paint.gold("◆")} ${paint.bold(entry.providerId)} ${paint.dim(`· ${entry.providerName}${entry.source ? ` · source ${entry.source}` : ""}`)}`;
  process.stdout.write(`${heading}\n`);
  if (entry.error) {
    process.stdout.write(`  ${paint.red("✗")} ${entry.error}\n`);
    return;
  }
  if (entry.models.length === 0) {
    process.stdout.write(`  ${paint.dim("No models reported by this provider.")}\n`);
  } else {
    const rows = entry.models.map((model) => [
      model.id,
      formatContextWindow(model.contextWindow),
      formatPrice(model.inputPrice, model.outputPrice),
      capabilityBadges(model, paint),
    ]);
    const rendered = table([paint.bold("MODEL"), paint.bold("CONTEXT"), paint.bold("PRICE $in/$out"), paint.bold("CAPABILITIES")], rows, [
      "left",
      "right",
      "right",
      "left",
    ]);
    process.stdout.write(`${rendered.split("\n").map((line) => `  ${line}`).join("\n")}\n`);
  }
  if (entry.warning) process.stdout.write(`  ${paint.gold("!")} ${entry.warning}\n`);
  process.stdout.write("\n");
}

export async function modelsCommand(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv, {
    boolean: ["json", "help"],
    value: ["provider", "server"],
    alias: { h: "help", p: "provider" },
  });
  if (flagBool(parsed.flags, "help")) {
    process.stdout.write("Usage: uncensoredcode models [--provider id] [--json] [--server url]\n\nLists models with context window, price and capability badges.\n");
    return 0;
  }
  const bad = checkArgs("models", parsed);
  if (bad !== undefined) return bad;
  const paint = createPainter(colorEnabledFor(process.stdout));
  const json = flagBool(parsed.flags, "json");
  const { client } = await requireDaemon(parsed.flags);
  const requested = flagString(parsed.flags, "provider");

  if (requested) {
    const result = await client.listProviderModels(requested);
    if (json) {
      process.stdout.write(`${JSON.stringify({ providerId: requested, ...result }, null, 2)}\n`);
      return 0;
    }
    printProviderModels({ providerId: requested, providerName: requested, models: result.models, source: result.source, warning: result.warning }, paint);
    return 0;
  }

  const { providers } = await client.listProviders();
  if (providers.length === 0) {
    if (json) process.stdout.write(`${JSON.stringify({ providers: [] }, null, 2)}\n`);
    else process.stdout.write(`No providers configured yet. Launch ${paint.gold("uncensoredcode")} and run ${paint.gold("/connect")}.\n`);
    return 0;
  }
  let config: ConfigResponse | undefined;
  try {
    config = await client.getConfig();
  } catch {
    config = undefined;
  }
  const defaultProvider = config?.config.defaultProviderId;
  const ordered = [...providers].sort((a, b) => {
    if (a.id === defaultProvider) return -1;
    if (b.id === defaultProvider) return 1;
    return a.name.localeCompare(b.name);
  });
  const entries: ProviderModelsEntry[] = [];
  for (const provider of ordered) {
    try {
      const result = await client.listProviderModels(provider.id);
      entries.push({
        providerId: provider.id,
        providerName: provider.name,
        models: result.models,
        source: result.source,
        warning: result.warning,
      });
    } catch (error) {
      entries.push({ providerId: provider.id, providerName: provider.name, models: [], error: errorMessage(error) });
    }
  }
  if (json) {
    process.stdout.write(`${JSON.stringify({ providers: entries }, null, 2)}\n`);
    return entries.every((entry) => entry.error) ? 1 : 0;
  }
  for (const entry of entries) printProviderModels(entry, paint);
  return entries.every((entry) => entry.error) ? 1 : 0;
}

interface DoctorReport {
  ok: boolean;
  daemon: {
    baseUrl: string;
    spawned: boolean;
    info: UncensoredCodeConnectionInfo;
    health: HealthResponse;
  };
  config?: ConfigResponse;
  providers?: ProviderSummary[];
  sessions?: SessionSummary[];
  errors: string[];
}

export async function doctorCommand(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv, {
    boolean: ["json", "help"],
    value: ["server"],
    alias: { h: "help" },
  });
  if (flagBool(parsed.flags, "help")) {
    process.stdout.write("Usage: uncensoredcode doctor [--json] [--server url]\n\nChecks the daemon, home directory, config, providers and sessions.\n");
    return 0;
  }
  const bad = checkArgs("doctor", parsed);
  if (bad !== undefined) return bad;
  const paint = createPainter(colorEnabledFor(process.stdout));
  const json = flagBool(parsed.flags, "json");

  let ensured;
  try {
    ensured = await requireDaemon(parsed.flags);
  } catch (error) {
    const failure = error as CliError;
    if (json) {
      process.stdout.write(`${JSON.stringify({ ok: false, error: failure.message }, null, 2)}\n`);
    } else {
      process.stdout.write(`${paint.red("✗")} ${paint.bold("daemon")}   ${failure.message.split("\n")[0]}\n`);
      const hintLine = failure.message.split("\n").find((line) => line.trim().startsWith("hint:"));
      if (hintLine) process.stdout.write(paint.dim(`  ${hintLine.trim()}\n`));
    }
    return 1;
  }

  const { client, info, health, spawned } = ensured;
  const errors: string[] = [];
  const [configResult, providersResult, sessionsResult] = await Promise.allSettled([
    client.getConfig(),
    client.listProviders(),
    client.listSessions(),
  ]);
  const config = configResult.status === "fulfilled" ? configResult.value : undefined;
  if (configResult.status === "rejected") errors.push(`config: ${errorMessage(configResult.reason)}`);
  const providers = providersResult.status === "fulfilled" ? providersResult.value.providers : undefined;
  if (providersResult.status === "rejected") errors.push(`providers: ${errorMessage(providersResult.reason)}`);
  const sessions = sessionsResult.status === "fulfilled" ? sessionsResult.value.sessions : undefined;
  if (sessionsResult.status === "rejected") errors.push(`sessions: ${errorMessage(sessionsResult.reason)}`);

  const report: DoctorReport = {
    ok: errors.length === 0,
    daemon: { baseUrl: info.baseUrl, spawned, info, health },
    config,
    providers,
    sessions,
    errors,
  };
  if (json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return report.ok ? 0 : 1;
  }

  const ok = paint.leaf("✓");
  const badMark = paint.red("✗");
  const label = (text: string) => paint.bold(text.padEnd(11));
  const lines: string[] = [];
  lines.push(`${paint.gold("◆")} ${paint.bold("UncensoredCode doctor")}`);
  lines.push("");
  lines.push(
    `${ok} ${label("daemon")} ${info.baseUrl} ${paint.dim(`· ${spawned ? "started now" : "existing"} · v${health.version} · up ${formatDuration(health.uptimeMs)}`)}`,
  );
  lines.push(`${ok} ${label("home")} ${health.home}`);
  if (config) {
    const defaultModel = config.config.defaultModelId ?? "auto";
    lines.push(
      `${ok} ${label("config")} ${paint.dim("default")} ${config.config.defaultProviderId ?? "auto"}/${defaultModel} ${paint.dim(`· swarm ${config.config.swarmConcurrency} · permissions write=${config.config.permissions.write} edit=${config.config.permissions.edit} bash=${config.config.permissions.bash}`)}`,
    );
  } else {
    lines.push(`${badMark} ${label("config")} ${paint.red(errors.find((entry) => entry.startsWith("config:")) ?? "unavailable")}`);
  }
  if (providers) {
    if (providers.length === 0) {
      lines.push(`${ok} ${label("providers")} ${paint.gold("none configured yet")} ${paint.dim("· run /connect in the TUI")}`);
    } else {
      const names = providers
        .map((provider) => `${provider.id}${provider.hasApiKey ? paint.dim(" (key set)") : ""} [${provider.kind}]`)
        .join(", ");
      lines.push(`${ok} ${label("providers")} ${providers.length} configured: ${truncate(names, 110)}`);
    }
  } else {
    lines.push(`${badMark} ${label("providers")} ${paint.red(errors.find((entry) => entry.startsWith("providers:")) ?? "unavailable")}`);
  }
  if (sessions) {
    const running = sessions.filter((session) => session.status === "running").length;
    const waiting = sessions.filter((session) => session.status === "waiting").length;
    const failed = sessions.filter((session) => session.status === "error").length;
    const detail = [running ? `${running} running` : "", waiting ? `${waiting} waiting` : "", failed ? `${failed} error` : ""].filter(Boolean).join(", ");
    lines.push(`${ok} ${label("sessions")} ${sessions.length} total${detail ? paint.dim(` · ${detail}`) : ""}`);
  } else {
    lines.push(`${badMark} ${label("sessions")} ${paint.red(errors.find((entry) => entry.startsWith("sessions:")) ?? "unavailable")}`);
  }
  lines.push(`${ok} ${label("client")} @uncensoredcode/client ready ${paint.dim(`· token ${info.token ? "present" : "missing"}`)}`);
  if (errors.length > 0) {
    lines.push("");
    for (const error of errors) lines.push(`${badMark} ${paint.red(error)}`);
  }
  process.stdout.write(`${lines.join("\n")}\n`);
  return report.ok ? 0 : 1;
}
