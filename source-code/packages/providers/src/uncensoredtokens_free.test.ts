import { describe, expect, test } from "bun:test";
import type { ProviderConfig, UtEntitlements } from "@uncensoredcode/protocol";
import {
  annotateModelsWithEntitlements,
  decodeUncensoredTokensError,
  mapUtCatalogModel,
} from "./uncensoredtokens";

const baseConfig: ProviderConfig = {
  id: "ut-1",
  name: "UncensoredTokens",
  kind: "uncensoredtokens",
  preset: "uncensoredtokens",
  baseUrl: "https://uncensoredtokens.com/api/v1",
  apiKey: "ut_live_test",
  models: [],
  createdAt: "2026-12-29T00:00:00Z",
  updatedAt: "2026-12-29T00:00:00Z",
};

const freeEntitlements: UtEntitlements = {
  accountId: "acc-1",
  username: "guest-12345678",
  authMethod: "token",
  tier: "free",
  walletBalanceUsd: 0,
  walletAvailableUsd: 0,
  hasPaidAccess: false,
  freeTierEnabled: true,
  subscription: null,
  freeQuota: {
    dailyTokenLimit: 250_000,
    tokensUsedToday: 10_000,
    tokensRemainingToday: 240_000,
    dailyRequestLimit: 40,
    requestsUsedToday: 2,
    resetsAt: "2026-12-30T00:00:00Z",
  },
  plans: [],
  links: {
    subscribeUrl: "https://uncensoredtokens.com/#/subscription",
    walletUrl: "https://uncensoredtokens.com/#/wallet",
    keysUrl: "https://uncensoredtokens.com/#/keys",
  },
};

describe("uncensoredtokens free-tier mapping", () => {
  test("maps free and privacy_tier flags accurately", () => {
    const freeModel = mapUtCatalogModel(
      {
        id: "qwen/qwen3-coder:free",
        name: "Qwen3 Coder Free",
        free: true,
        privacy_tier: "free",
        tee: false,
        zdr: false,
        prompt_per_million: 0,
        completion_per_million: 0,
      },
      baseConfig,
    );
    expect(freeModel?.isFree).toBe(true);
    expect(freeModel?.privacyTier).toBe("free");
    expect(freeModel?.privacy?.tee).toBe(false);
    expect(freeModel?.privacy?.zdr).toBe(false);

    const paidModel = mapUtCatalogModel(
      {
        id: "anthropic/claude-sonnet:tee",
        name: "Claude Sonnet",
        free: false,
        privacy_tier: "tee",
        tee: true,
        zdr: true,
        prompt_per_million: 3,
        completion_per_million: 15,
      },
      baseConfig,
    );
    expect(paidModel?.isFree).toBe(false);
    expect(paidModel?.privacyTier).toBe("tee");
  });

  test("locks paid models for free accounts and sorts free first", () => {
    const models = [
      mapUtCatalogModel({ id: "z/paid", name: "Paid", tee: true, zdr: true, prompt_per_million: 2, completion_per_million: 4 }, baseConfig)!,
      mapUtCatalogModel({ id: "a/model:free", name: "Free", free: true, privacy_tier: "free", prompt_per_million: 0, completion_per_million: 0 }, baseConfig)!,
    ];
    const annotated = annotateModelsWithEntitlements(models, freeEntitlements);
    expect(annotated[0]?.id).toBe("a/model:free");
    expect(annotated[0]?.locked).toBe(false);
    expect(annotated[1]?.id).toBe("z/paid");
    expect(annotated[1]?.locked).toBe(true);
    expect(annotated[1]?.lockReason).toBe("subscription_required");

    const unlocked = annotateModelsWithEntitlements(models, { ...freeEntitlements, hasPaidAccess: true });
    expect(unlocked.every((m) => !m.locked)).toBe(true);
  });

  test("locks free models when daily quota is exhausted", () => {
    const models = [
      mapUtCatalogModel({ id: "a/model:free", name: "Free", free: true, privacy_tier: "free", prompt_per_million: 0, completion_per_million: 0 }, baseConfig)!,
    ];
    const exhausted = {
      ...freeEntitlements,
      freeQuota: { ...freeEntitlements.freeQuota, tokensRemainingToday: 0 },
    };
    const annotated = annotateModelsWithEntitlements(models, exhausted);
    expect(annotated[0]?.locked).toBe(true);
    expect(annotated[0]?.lockReason).toBe("quota_exhausted");
  });

  test("decodes free_quota_exceeded and free_pool_exhausted errors", () => {
    const e1 = decodeUncensoredTokensError(
      baseConfig,
      402,
      JSON.stringify({ error: { code: "free_quota_exceeded", message: "Out of free tokens" } }),
    );
    expect(e1.code).toBe("free_quota_exceeded");
    expect(e1.status).toBe(402);

    const e2 = decodeUncensoredTokensError(
      baseConfig,
      429,
      JSON.stringify({ error: { code: "free_pool_exhausted", message: "Global pool full" } }),
    );
    expect(e2.code).toBe("free_pool_exhausted");
    expect(e2.status).toBe(429);
  });
});
