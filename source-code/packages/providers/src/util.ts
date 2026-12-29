import type { ModelCapabilities, ModelInfo, ProviderConfig } from "@uncensoredcode/protocol";

export const DEFAULT_CONTEXT_WINDOW = 32768;
export const DEFAULT_MAX_OUTPUT_TOKENS = 16384;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

export function num(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  return String(err);
}

export function errorCode(err: unknown): string | undefined {
  const code = isRecord(err) ? err.code : undefined;
  return typeof code === "string" && code.length > 0 ? code : undefined;
}

export function describeFetchError(err: unknown): string {
  const message = errorMessage(err);
  const name = err instanceof Error ? err.name : "";
  if (name === "TimeoutError" || /timed? ?out/i.test(message)) return "the request timed out";
  if (/unable to connect|econnrefused|connection refused|failed to fetch|fetch failed|network/i.test(message)) {
    return "could not connect to the server";
  }
  return message;
}

export function makeModelInfo(id: string, config: ProviderConfig, overrides: Partial<ModelInfo> = {}): ModelInfo {
  const capabilities: ModelCapabilities = {
    tools: true,
    reasoning: false,
    vision: false,
    streaming: true,
    ...(overrides.capabilities ?? {}),
  };
  const info: ModelInfo = {
    id,
    name: overrides.name ?? id,
    providerId: config.id,
    providerLabel: overrides.providerLabel ?? config.name,
    contextWindow: overrides.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
    capabilities,
  };
  if (overrides.maxOutputTokens !== undefined) info.maxOutputTokens = overrides.maxOutputTokens;
  if (overrides.inputPrice !== undefined) info.inputPrice = overrides.inputPrice;
  if (overrides.outputPrice !== undefined) info.outputPrice = overrides.outputPrice;
  if (overrides.privacy !== undefined) info.privacy = overrides.privacy;
  if (overrides.description !== undefined) info.description = overrides.description;
  if (overrides.tags !== undefined) info.tags = overrides.tags;
  return info;
}

export function presetModelInfos(config: ProviderConfig): ModelInfo[] {
  return config.models.map((id) => makeModelInfo(id, config));
}
