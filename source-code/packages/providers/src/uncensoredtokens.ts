import {
  DEFAULT_UNCENSOREDTOKENS_BASE_URL,
  UNCENSOREDTOKENS_CATALOG_URL,
  type ModelInfo,
  type ModelListResult,
  type ProviderConfig,
  type ProviderTestResult,
  type UtEntitlements,
  type UtHandoffResult,
} from "@uncensoredcode/protocol";
import type { ChatRequest, ProviderAdapter, ProviderStreamEvent } from "./types";
import { ProviderError } from "./types";
import {
  decodeOpenAIHttpError,
  extractErrorPayload,
  MODELS_TIMEOUT_MS,
  streamOpenAICompatible,
} from "./openai";
import {
  DEFAULT_CONTEXT_WINDOW,
  describeFetchError,
  errorMessage,
  isRecord,
  normalizeBaseUrl,
  num,
  presetModelInfos,
  str,
} from "./util";

export const UT_CATALOG_LIMIT = 500;
export const UT_CATALOG_MAX_PAGES = 20;

export function uncensoredTokensCatalogUrl(config: ProviderConfig, offset = 0): string {
  const base = normalizeBaseUrl(config.baseUrl || DEFAULT_UNCENSOREDTOKENS_BASE_URL);
  const official = normalizeBaseUrl(DEFAULT_UNCENSOREDTOKENS_BASE_URL);
  const catalog = base === official ? UNCENSOREDTOKENS_CATALOG_URL : `${base}/catalog/models`;
  const pageOffset = Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0;
  return `${catalog}?limit=${UT_CATALOG_LIMIT}${pageOffset > 0 ? `&offset=${pageOffset}` : ""}`;
}

export function mapUtCatalogModel(raw: unknown, config: ProviderConfig): ModelInfo | undefined {
  if (!isRecord(raw)) return undefined;
  if (raw.available === false) return undefined;
  const id = str(raw.id);
  if (!id) return undefined;
  const supported = Array.isArray(raw.supported_parameters)
    ? raw.supported_parameters.filter((item): item is string => typeof item === "string")
    : [];
  let modalities: string[] = [];
  if (Array.isArray(raw.input_modalities)) {
    modalities = raw.input_modalities.filter((item): item is string => typeof item === "string");
  } else if (typeof raw.input_modalities === "string") {
    modalities = raw.input_modalities.split(/[,\s]+/).filter(Boolean);
  }
  const contextWindow =
    num(raw.context) ??
    num(raw.context_length) ??
    num(raw.context_window) ??
    num(raw.contextWindow) ??
    DEFAULT_CONTEXT_WINDOW;
  const maxOutputTokens =
    num(raw.max_completion_tokens) ?? num(raw.max_output_tokens) ?? num(raw.maxOutputTokens);
  const inputPrice = num(raw.prompt_per_million) ?? num(raw.input_price_per_million);
  const outputPrice = num(raw.completion_per_million) ?? num(raw.output_price_per_million);
  const truthy = (value: unknown) => value === true || value === 1 || value === "true";
  const privacy = {
    tee: truthy(raw.tee),
    zdr: truthy(raw.zdr),
    moderated: truthy(raw.moderated),
  };
  const capabilities = {
    tools: supported.includes("tools") && supported.includes("tool_choice"),
    reasoning: supported.includes("reasoning"),
    vision: modalities.includes("image"),
    streaming: true,
  };
  const isFree = truthy(raw.free) || (id.toLowerCase().endsWith(":free") && (inputPrice ?? 0) === 0 && (outputPrice ?? 0) === 0);
  const rawPrivacyTier = str(raw.privacy_tier)?.toLowerCase();
  const privacyTier: "tee" | "zdr" | "free" =
    rawPrivacyTier === "free" || isFree
      ? "free"
      : rawPrivacyTier === "tee" || privacy.tee
        ? "tee"
        : "zdr";
  const model: ModelInfo = {
    id,
    name: str(raw.name) ?? id,
    providerId: config.id,
    contextWindow,
    capabilities,
    privacy,
    isFree,
    privacyTier,
  };
  const providerLabel = str(raw.provider) ?? str(raw.provider_label);
  if (providerLabel) model.providerLabel = providerLabel;
  if (maxOutputTokens !== undefined) model.maxOutputTokens = maxOutputTokens;
  if (inputPrice !== undefined) model.inputPrice = inputPrice;
  if (outputPrice !== undefined) model.outputPrice = outputPrice;
  const description = str(raw.description);
  if (description) model.description = description;
  if (Array.isArray(raw.tags)) {
    const tags = raw.tags.filter((item): item is string => typeof item === "string");
    if (tags.length > 0) model.tags = tags;
  }
  return model;
}

export function filterUtModels(
  models: ModelInfo[],
  filter: {
    query?: string;
    tee?: boolean;
    zdr?: boolean;
    moderated?: boolean;
    tools?: boolean;
    reasoning?: boolean;
    vision?: boolean;
  },
): ModelInfo[] {
  const query = filter.query?.trim().toLowerCase();
  return models.filter((model) => {
    if (query) {
      const haystack = `${model.id} ${model.name} ${model.providerLabel ?? ""} ${model.description ?? ""}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    if (filter.tee && !model.privacy?.tee) return false;
    if (filter.zdr && !model.privacy?.zdr) return false;
    if (filter.moderated !== undefined && Boolean(model.privacy?.moderated) !== filter.moderated) return false;
    if (filter.tools && !model.capabilities.tools) return false;
    if (filter.reasoning && !model.capabilities.reasoning) return false;
    if (filter.vision && !model.capabilities.vision) return false;
    return true;
  });
}

function parseUtCatalogPage(payload: unknown): { rawModels: unknown[]; total?: number } {
  if (Array.isArray(payload)) return { rawModels: payload };
  if (!isRecord(payload)) return { rawModels: [] };
  const rawModels = Array.isArray(payload.models) ? payload.models : Array.isArray(payload.data) ? payload.data : [];
  const total = num(payload.total);
  return total !== undefined ? { rawModels, total } : { rawModels };
}

async function fetchUtCatalogPage(config: ProviderConfig, offset: number): Promise<{ rawModels: unknown[]; total?: number }> {
  const url = uncensoredTokensCatalogUrl(config, offset);
  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    throw new ProviderError(
      timedOut
        ? `Timed out after ${MODELS_TIMEOUT_MS} ms while reaching the UncensoredTokens catalog at ${url}`
        : `Could not reach the UncensoredTokens catalog at ${url}: ${describeFetchError(err)}`,
      timedOut ? "timeout" : "catalog_unreachable",
      { cause: err },
    );
  }
  const text = await response.text().catch(() => "");
  if (!response.ok) {
    const { message } = extractErrorPayload(text);
    throw new ProviderError(
      `UncensoredTokens catalog request failed (HTTP ${response.status}): ${message.slice(0, 500)}`,
      "catalog_error",
      { status: response.status },
    );
  }
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new ProviderError("UncensoredTokens catalog returned invalid JSON", "invalid_response");
  }
  return parseUtCatalogPage(payload);
}

export async function fetchUtCatalog(config: ProviderConfig): Promise<ModelInfo[]> {
  const first = await fetchUtCatalogPage(config, 0);
  const rawModels = [...first.rawModels];
  const total = first.total;
  let offset = first.rawModels.length;
  if (total !== undefined) {
    for (let page = 1; page < UT_CATALOG_MAX_PAGES && offset > 0 && offset < total; page++) {
      let next: { rawModels: unknown[]; total?: number };
      try {
        next = await fetchUtCatalogPage(config, offset);
      } catch {
        break;
      }
      if (next.rawModels.length === 0) break;
      rawModels.push(...next.rawModels);
      offset += next.rawModels.length;
    }
  }
  const models: ModelInfo[] = [];
  const seen = new Set<string>();
  for (const raw of rawModels) {
    const mapped = mapUtCatalogModel(raw, config);
    if (!mapped || seen.has(mapped.id)) continue;
    seen.add(mapped.id);
    models.push(mapped);
  }
  return models;
}

export function decodeUncensoredTokensError(config: ProviderConfig, status: number, bodyText: string): ProviderError {
  const { message, code, type } = extractErrorPayload(bodyText);
  const label = config.name || "UncensoredTokens";
  const detail = message.length > 700 ? `${message.slice(0, 700)}...` : message;
  const haystack = `${code ?? ""} ${type ?? ""} ${message}`.toLowerCase();
  switch (status) {
    case 401:
      return new ProviderError(
        `${label} rejected the API key (HTTP 401): the key is invalid, revoked, or expired. Create a new key in the UncensoredTokens dashboard and update it in UncensoredCode. ${detail}`,
        "invalid_api_key",
        { status },
      );
    case 402: {
      if (/free[_\s-]?quota|free[_\s-]?requests/.test(haystack)) {
        return new ProviderError(
          `${label}: today's free token allowance is used up (HTTP 402). Subscribe starting at $12/mo to unlock 250+ private TEE/ZDR models. ${detail}`,
          "free_quota_exceeded",
          { status },
        );
      }
      if (/key[_\s-]?budget|budget[_\s-]?exceeded|per[_\s-]?key|key[_\s-]?limit/.test(haystack)) {
        return new ProviderError(
          `${label}: this API key has reached its spending limit (key_budget_exceeded, HTTP 402). Raise the key budget or use a different key. ${detail}`,
          "key_budget_exceeded",
          { status },
        );
      }
      if (/insufficient|balance|credit|funds|top[_\s-]?up/.test(haystack)) {
        return new ProviderError(
          `${label}: insufficient account balance (insufficient_balance, HTTP 402). Top up your balance to continue. ${detail}`,
          "insufficient_balance",
          { status },
        );
      }
      return new ProviderError(
        `${label}: payment required (HTTP 402). Your balance may be insufficient or the key budget may be exceeded. ${detail}`,
        code ?? "payment_required",
        { status },
      );
    }
    case 404:
      return new ProviderError(
        `${label}: model or endpoint not found (HTTP 404). ${detail} Check that the model id is in the UncensoredTokens catalog (keep any ":tee" style suffix) and refresh the model list.`,
        "not_found",
        { status },
      );
    case 413:
      return new ProviderError(
        `${label}: request is too large (HTTP 413). ${detail} Compact the session or start a new one to reduce the payload.`,
        "payload_too_large",
        { status },
      );
    case 422:
      return new ProviderError(
        `${label}: the request was rejected as invalid (HTTP 422). ${detail} Check the model id and parameters.`,
        "validation_error",
        { status },
      );
    case 429:
      if (/free[_\s-]?pool/.test(haystack)) {
        return new ProviderError(
          `${label}: free tier capacity is temporarily full for today (HTTP 429). Subscribe starting at $12/mo for uninterrupted access to 250+ private models. ${detail}`,
          "free_pool_exhausted",
          { status },
        );
      }
      return new ProviderError(
        `${label}: rate limited or quota exhausted (HTTP 429). ${detail} Wait a moment and try again.`,
        "rate_limited",
        { status },
      );
    default:
      return decodeOpenAIHttpError(status, bodyText, label);
  }
}

export function annotateModelsWithEntitlements(models: ModelInfo[], entitlements?: UtEntitlements): ModelInfo[] {
  const hasPaid = entitlements ? entitlements.hasPaidAccess : true;
  const freeQuotaExhausted = entitlements ? entitlements.freeQuota.tokensRemainingToday <= 0 && !hasPaid : false;
  const annotated = models.map((model) => {
    const isFree = Boolean(model.isFree);
    if (!isFree && !hasPaid) {
      return { ...model, locked: true, lockReason: "subscription_required" as const };
    }
    if (isFree && freeQuotaExhausted) {
      return { ...model, locked: true, lockReason: "quota_exhausted" as const };
    }
    return { ...model, locked: false, lockReason: undefined };
  });
  return annotated.sort((a, b) => {
    const af = a.isFree ? 0 : 1;
    const bf = b.isFree ? 0 : 1;
    if (af !== bf) return af - bf;
    return a.id.localeCompare(b.id);
  });
}

export function mapUtEntitlementsPayload(raw: unknown): UtEntitlements | undefined {
  if (!isRecord(raw)) return undefined;
  const fq = isRecord(raw.free_quota) ? raw.free_quota : {};
  const links = isRecord(raw.links) ? raw.links : {};
  const subRaw = isRecord(raw.subscription) ? raw.subscription : null;
  const plansRaw = Array.isArray(raw.plans) ? raw.plans : [];
  return {
    accountId: str(raw.account_id) ?? "",
    username: str(raw.username) ?? "",
    authMethod: str(raw.auth_method) ?? "token",
    tier: str(raw.tier) ?? "free",
    walletBalanceUsd: num(raw.wallet_balance_usd) ?? 0,
    walletAvailableUsd: num(raw.wallet_available_usd) ?? 0,
    hasPaidAccess: Boolean(raw.has_paid_access),
    freeTierEnabled: raw.free_tier_enabled !== false,
    subscription: subRaw
      ? {
          id: str(subRaw.id) ?? "",
          planCode: str(subRaw.plan_code) ?? "",
          planName: str(subRaw.plan_name) ?? "",
          price: num(subRaw.price) ?? 0,
          allowanceTokens: num(subRaw.allowance_tokens) ?? 0,
          usedTokens: num(subRaw.used_tokens) ?? 0,
          remainingTokens: num(subRaw.remaining_tokens) ?? 0,
          remainingPercent: num(subRaw.remaining_percent) ?? 0,
          periodEnd: str(subRaw.period_end) ?? "",
          active: subRaw.active !== false,
        }
      : null,
    freeQuota: {
      dailyTokenLimit: num(fq.daily_token_limit) ?? 0,
      tokensUsedToday: num(fq.tokens_used_today) ?? 0,
      tokensRemainingToday: num(fq.tokens_remaining_today) ?? 0,
      dailyRequestLimit: num(fq.daily_request_limit) ?? 0,
      requestsUsedToday: num(fq.requests_used_today) ?? 0,
      resetsAt: str(fq.resets_at) ?? "",
    },
    plans: plansRaw
      .filter((item): item is Record<string, unknown> => isRecord(item))
      .map((p) => ({
        code: str(p.code) ?? "",
        name: str(p.name) ?? "",
        tagline: str(p.tagline) ?? "",
        price: num(p.price) ?? 0,
        coveredUsd: num(p.covered_usd) ?? 0,
        allowanceTokens: num(p.allowance_tokens) ?? 0,
        features: Array.isArray(p.features) ? p.features.filter((f): f is string => typeof f === "string") : [],
      })),
    links: {
      subscribeUrl: str(links.subscribe_url) ?? "https://uncensoredtokens.com/#/subscription",
      walletUrl: str(links.wallet_url) ?? "https://uncensoredtokens.com/#/wallet",
      keysUrl: str(links.keys_url) ?? "https://uncensoredtokens.com/#/keys",
    },
  };
}

export async function fetchUtEntitlements(config: ProviderConfig): Promise<UtEntitlements> {
  if (!config.apiKey || !config.apiKey.trim()) {
    throw new ProviderError("No UncensoredTokens API key is configured.", "invalid_api_key", { status: 401 });
  }
  const base = normalizeBaseUrl(config.baseUrl || DEFAULT_UNCENSOREDTOKENS_BASE_URL);
  const res = await fetch(`${base}/account/entitlements`, {
    method: "GET",
    headers: { Authorization: `Bearer ${config.apiKey.trim()}` },
    redirect: "error",
    signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) {
    throw decodeUncensoredTokensError(config, res.status, text);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ProviderError("UncensoredTokens returned invalid JSON for entitlements.", "provider_error", { status: 502 });
  }
  const parsed = mapUtEntitlementsPayload(json);
  if (!parsed) {
    throw new ProviderError("UncensoredTokens returned an unexpected entitlements payload.", "provider_error", { status: 502 });
  }
  return parsed;
}

export async function createUtHandoffUrl(
  config: ProviderConfig,
  target: "subscription" | "wallet" | "keys" | "dashboard",
  model?: string,
): Promise<UtHandoffResult> {
  if (!config.apiKey || !config.apiKey.trim()) {
    throw new ProviderError("No UncensoredTokens API key is configured.", "invalid_api_key", { status: 401 });
  }
  const base = normalizeBaseUrl(config.baseUrl || DEFAULT_UNCENSOREDTOKENS_BASE_URL);
  const res = await fetch(`${base}/account/handoff`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey.trim()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ target, model: model ?? "" }),
    redirect: "error",
    signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) {
    throw decodeUncensoredTokensError(config, res.status, text);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ProviderError("UncensoredTokens returned invalid JSON for handoff.", "provider_error", { status: 502 });
  }
  if (!isRecord(parsed) || !str(parsed.url) || !str(parsed.expires_at)) {
    throw new ProviderError("UncensoredTokens returned an invalid handoff link.", "provider_error", { status: 502 });
  }
  return { url: str(parsed.url)!, expiresAt: str(parsed.expires_at)! };
}

export async function testUncensoredTokens(config: ProviderConfig): Promise<ProviderTestResult> {
  const started = performance.now();
  const hasKey = Boolean(config.apiKey && config.apiKey.trim());
  try {
    const models = await fetchUtCatalog(config);
    const latencyMs = Math.max(0, Math.round(performance.now() - started));
    if (!hasKey) {
      return {
        ok: false,
        message: `Catalog reachable in ${latencyMs} ms (${models.length} models). No API key is set. Add an UncensoredTokens key to start chatting. No paid request was made.`,
        latencyMs,
        models,
      };
    }
    return {
      ok: true,
      message: `Catalog reachable in ${latencyMs} ms (${models.length} models). API key is configured. No paid request was made.`,
      latencyMs,
      models,
    };
  } catch (err) {
    const latencyMs = Math.max(0, Math.round(performance.now() - started));
    return {
      ok: false,
      message: hasKey
        ? `API key is configured, but the UncensoredTokens catalog is unreachable: ${errorMessage(err)}`
        : `UncensoredTokens catalog is unreachable and no API key is set: ${errorMessage(err)}`,
      latencyMs,
    };
  }
}

export function createUncensoredTokensAdapter(config: ProviderConfig): ProviderAdapter {
  return {
    config,
    async listModels(): Promise<ModelListResult> {
      try {
        const models = await fetchUtCatalog(config);
        const result: ModelListResult = { models, source: "catalog" };
        if (models.length === 0) result.warning = "The UncensoredTokens catalog returned no available models.";
        return result;
      } catch (err) {
        if (config.models.length > 0) {
          return {
            models: presetModelInfos(config),
            source: "preset",
            warning: `Could not load the UncensoredTokens catalog (${errorMessage(err)}). Showing ${config.models.length} configured model${config.models.length === 1 ? "" : "s"} instead.`,
          };
        }
        throw err instanceof ProviderError
          ? err
          : new ProviderError(`Could not load the UncensoredTokens catalog: ${errorMessage(err)}`, "catalog_error", { cause: err });
      }
    },
    async test(): Promise<ProviderTestResult> {
      return testUncensoredTokens(config);
    },
    stream(request: ChatRequest, signal?: AbortSignal): AsyncIterable<ProviderStreamEvent> {
      return streamUncensoredTokens(config, request, signal);
    },
  };
}

export async function* streamUncensoredTokens(
  config: ProviderConfig,
  request: ChatRequest,
  signal?: AbortSignal,
): AsyncGenerator<ProviderStreamEvent> {
  const key = config.apiKey?.trim();
  if (!key) {
    throw new ProviderError(
      "UncensoredTokens API key is missing. Add your key (ut_live_...) in the provider settings before chatting.",
      "missing_api_key",
    );
  }
  yield* streamOpenAICompatible(config, request, signal, {
    utMetadata: true,
    reasoningDialect: "uncensoredtokens",
    decodeError: (status, bodyText) => decodeUncensoredTokensError(config, status, bodyText),
  });
}
