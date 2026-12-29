import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { UncensoredCodeEvent } from "@uncensoredcode/protocol";
import { UncensoredCodeEngine } from "../src";
import { forceRemoveDir } from "../src/checkpoints";
import { exchangeChatGptCode, verifyChatGptIdToken } from "../src/chatgpt";
import { PlanUsageStore } from "../src/usage";
import { MemorySecretStore, waitFor } from "./helpers";

let server: ReturnType<typeof Bun.serve>;
let issuer = "";
let keyPair: CryptoKeyPair;
let publicJwk: Record<string, unknown>;
let pendingNonce = "";
let authCalls = 0;
let refreshCalls = 0;
let revokeCalls = 0;
let responseCounter = 0;
let apiCalls: Array<{ auth: string | null; body: Record<string, unknown> }> = [];

function base64url(value: Uint8Array | string): string {
  return Buffer.from(value).toString("base64url");
}

async function signJwt(payload: Record<string, unknown>): Promise<string> {
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "test-key" }));
  const body = base64url(JSON.stringify(payload));
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keyPair.privateKey, Buffer.from(`${header}.${body}`));
  return `${header}.${body}.${base64url(new Uint8Array(signature))}`;
}

async function idToken(clientId: string, nonce: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return signJwt({
    iss: issuer,
    aud: clientId,
    sub: "user-1",
    email: "test@example.com",
    nonce,
    iat: now,
    exp: now + 3600,
  });
}

function sse(events: Record<string, unknown>[]): Response {
  return new Response(events.map((event) => `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`).join(""), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

beforeAll(async () => {
  keyPair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  publicJwk = { ...(await crypto.subtle.exportKey("jwk", keyPair.publicKey)), kid: "test-key", alg: "RS256", use: "sig" };
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/.well-known/jwks.json") return Response.json({ keys: [publicJwk] });
      if (url.pathname === "/api/accounts/authorize") {
        const clientId = url.searchParams.get("client_id");
        const redirect = url.searchParams.get("redirect_uri") ?? "";
        const state = url.searchParams.get("state") ?? "";
        if (clientId !== "dynamic_agent_client" || url.searchParams.get("agent_name_hint") !== "UncensoredCode") {
          return new Response("bad registration", { status: 400 });
        }
        if (!(url.searchParams.get("scope") ?? "").includes("chatgpt.tokens.use.direct")) return new Response("bad scope", { status: 400 });
        pendingNonce = url.searchParams.get("nonce") ?? "";
        const target = new URL(redirect);
        target.searchParams.set("code", "test-code");
        target.searchParams.set("state", state);
        target.searchParams.set("client_id", "oaiapp_test");
        return new Response(null, { status: 302, headers: { Location: target.toString() } });
      }
      if (url.pathname === "/api/accounts/oauth/token") {
        const form = new URLSearchParams(await request.text());
        const grant = form.get("grant_type");
        const clientId = form.get("client_id") ?? "";
        if (clientId !== "oaiapp_test") return Response.json({ error: "invalid_client" }, { status: 400 });
        if (grant === "authorization_code") {
          authCalls += 1;
          if (form.get("code") !== "test-code" || !form.get("code_verifier") || form.get("resource") !== "https://api.openai.com/v1") {
            return Response.json({ error: "invalid_grant" }, { status: 400 });
          }
          return Response.json({
            access_token: "access-1",
            refresh_token: "refresh-1",
            id_token: await idToken(clientId, pendingNonce),
            expires_in: 3600,
            scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
          });
        }
        if (grant === "refresh_token") {
          refreshCalls += 1;
          if (form.get("refresh_token") === "refresh-1") {
            return Response.json({
              access_token: "access-2",
              refresh_token: "refresh-2",
              id_token: await idToken(clientId, ""),
              expires_in: 3600,
              scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
            });
          }
          if (form.get("refresh_token") === "refresh-2") {
            return Response.json({
              access_token: "access-3",
              refresh_token: "refresh-3",
              expires_in: 3600,
              scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
            });
          }
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        }
      }
      if (url.pathname === "/api/accounts/oauth/revoke") {
        revokeCalls += 1;
        return new Response(null, { status: 200 });
      }
      if (url.pathname === "/v1/models") {
        return Response.json({
          models: [
            {
              slug: "gpt-6.1-sol",
              display_name: "GPT-6.1 Sol",
              visibility: "list",
              supported_in_api: true,
              context_window: 272000,
              input_modalities: ["text"],
              supported_reasoning_levels: [{ effort: "high" }],
            },
            {
              slug: "gpt-6.1-sol-fast",
              display_name: "GPT-6.1 Sol Fast",
              visibility: "list",
              supported_in_api: true,
              context_window: 272000,
              input_modalities: ["text"],
              supported_reasoning_levels: [{ effort: "high" }],
            },
          ],
        });
      }
      if (url.pathname === "/v1/responses") {
        responseCounter += 1;
        const body = JSON.parse((await request.text()) || "{}") as Record<string, unknown>;
        apiCalls.push({ auth: request.headers.get("authorization"), body });
        const id = `resp_${responseCounter}`;
        return sse([
          { type: "response.created", response: { id } },
          { type: "response.output_text.delta", delta: "Done." },
          {
            type: "response.completed",
            response: {
              id,
              usage: {
                input_tokens: 11,
                output_tokens: 4,
                total_tokens: 15,
                input_tokens_details: { cached_tokens: 3 },
                output_tokens_details: { reasoning_tokens: 2 },
              },
            },
          },
        ]);
      }
      return new Response("not found", { status: 404 });
    },
  });
  issuer = `http://127.0.0.1:${server.port}`;
});

afterAll(() => {
  server.stop(true);
});

describe("ChatGPT sign-in, Responses routing and usage ledger", () => {
  test("signs in through loopback OAuth, uses the plan without cost, persists and counts usage", async () => {
    authCalls = 0;
    refreshCalls = 0;
    revokeCalls = 0;
    responseCounter = 0;
    apiCalls = [];
    const root = mkdtempSync(path.join(os.tmpdir(), "uncensoredcode-chatgpt-"));
    const home = path.join(root, "home");
    const workspace = path.join(root, "workspace");
    mkdirSync(home, { recursive: true });
    mkdirSync(workspace, { recursive: true });
    const secrets = new MemorySecretStore();
    const events: UncensoredCodeEvent[] = [];
    const endpoints = {
      authorizeUrl: `${issuer}/api/accounts/authorize`,
      tokenUrl: `${issuer}/api/accounts/oauth/token`,
      revokeUrl: `${issuer}/api/accounts/oauth/revoke`,
      jwksUrl: `${issuer}/.well-known/jwks.json`,
      issuer,
      apiBaseUrl: `${issuer}/v1`,
    };
    const engine = new UncensoredCodeEngine({
      homeDir: home,
      secretStore: secrets,
      chatGptEndpoints: endpoints,
      chatGptFetch: (input, init) => globalThis.fetch(input, init),
    });
    engine.onEvent((event) => events.push(event));
    await engine.init();
    try {
      const started = await engine.startChatGptAuth();
      const authUrl = new URL(started.url);
      expect(authUrl.searchParams.get("client_id")).toBe("dynamic_agent_client");
      expect(authUrl.searchParams.get("agent_name_hint")).toBe("UncensoredCode");
      expect(authUrl.searchParams.get("ext_agent_host_id")).toMatch(/^urn:uuid:/);
      expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
      expect(authUrl.searchParams.get("scope")).toContain("chatgpt.tokens.use.direct");
      await expect(
        engine.completeChatGptAuth(started.flowId, { redirectUrl: "http://127.0.0.1/callback?code=wrong&state=wrong" }),
      ).rejects.toMatchObject({ code: "chatgpt_auth_state_mismatch", status: 400 });
      expect(engine.getChatGptAuth(started.flowId).status).toBe("pending");

      const authorize = await fetch(authUrl, { redirect: "manual" });
      expect(authorize.status).toBe(302);
      const callback = authorize.headers.get("location");
      expect(callback).toBeTruthy();
      const page = await fetch(callback!);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain("You&#39;re signed in".replace("&#39;", "'"));

      const flow = await engine.getChatGptAuth(started.flowId);
      expect(flow.status).toBe("completed");
      expect(flow.provider).toMatchObject({
        id: "chatgpt",
        kind: "openai-chatgpt",
        preset: "chatgpt",
        accountLabel: "test@example.com",
        defaultModel: "gpt-6.1-sol",
      });
      expect(flow.provider?.models).toEqual(["gpt-6.1-sol", "gpt-6.1-sol-fast"]);
      expect(authCalls).toBe(1);
      const stored = secrets.values.get("chatgpt-oauth:chatgpt");
      expect(stored).toBeTruthy();
      const credential = JSON.parse(stored!) as Record<string, unknown>;
      expect(credential.clientId).toBe("oaiapp_test");
      expect(credential.refreshToken).toBe("refresh-1");
      expect(credential.accessToken).toBe("access-1");
      expect(secrets.values.get("chatgpt")).toBeUndefined();

      const session = await engine.createSession({ workspace, providerId: "chatgpt", modelId: "gpt-6.1-sol" });
      await engine.sendMessage(session.id, { text: "hello", autoApprove: true });
      await waitFor(() => events.some((event) => event.type === "run.completed" && event.sessionId === session.id), 8000, "run completion");
      const completed = engine.getSession(session.id);
      expect(completed.usage).toMatchObject({ inputTokens: 11, outputTokens: 4, totalTokens: 15, costUsd: 0 });
      expect(apiCalls).toHaveLength(1);
      expect(apiCalls[0]?.auth).toBe("Bearer access-1");
      expect(apiCalls[0]?.body).toMatchObject({ store: false, stream: true, model: "gpt-6.1-sol" });
      const usageEvent = events.find((event) => event.type === "plan.usage.updated");
      expect(usageEvent?.type).toBe("plan.usage.updated");
      const summary = await engine.getUsage("chatgpt");
      expect(summary.providers[0]?.windows.find((window) => window.key === "today")).toMatchObject({
        requests: 1,
        inputTokens: 11,
        cachedInputTokens: 3,
        outputTokens: 4,
        reasoningTokens: 2,
        totalTokens: 15,
      });
      expect(summary.providers[0]?.models[0]).toMatchObject({ model: "gpt-6.1-sol", totalTokens: 15 });

      const expired = { ...credential, expiresAt: new Date(Date.now() - 1000).toISOString() };
      secrets.values.set("chatgpt-oauth:chatgpt", JSON.stringify(expired));
      await engine.sendMessage(session.id, { text: "again", autoApprove: true });
      await waitFor(
        () => events.filter((event) => event.type === "run.completed" && event.sessionId === session.id).length >= 2,
        8000,
        "second run completion",
      );
      expect(refreshCalls).toBe(1);
      expect(apiCalls[1]?.auth).toBe("Bearer access-2");
      const refreshed = JSON.parse(secrets.values.get("chatgpt-oauth:chatgpt")!) as Record<string, unknown>;
      expect(refreshed.refreshToken).toBe("refresh-2");
      const after = await engine.getUsage("chatgpt");
      expect(after.providers[0]?.windows.find((window) => window.key === "today")?.requests).toBe(2);
      expect(after.providers[0]?.windows.find((window) => window.key === "today")?.totalTokens).toBe(30);
    } finally {
      await engine.close();
    }

    const restarted = new UncensoredCodeEngine({
      homeDir: home,
      secretStore: secrets,
      chatGptEndpoints: endpoints,
      chatGptFetch: (input, init) => globalThis.fetch(input, init),
    });
    await restarted.init();
    try {
      const providers = restarted.listProviders();
      expect(providers).toHaveLength(1);
      expect(providers[0]).toMatchObject({ id: "chatgpt", kind: "openai-chatgpt", accountLabel: "test@example.com", hasApiKey: false });
      const persisted = await restarted.getUsage("chatgpt");
      expect(persisted.providers[0]?.windows.find((window) => window.key === "allTime")).toMatchObject({ requests: 2, totalTokens: 30 });
      await restarted.deleteProvider("chatgpt");
      expect(revokeCalls).toBe(1);
      expect(secrets.values.has("chatgpt-oauth:chatgpt")).toBe(false);
      expect(restarted.listProviders()).toHaveLength(0);
    } finally {
      await restarted.close();
      forceRemoveDir(root);
    }
  });

  test("records ledger entries idempotently and keeps cached and reasoning tokens as subsets", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "uncensoredcode-usage-"));
    const store = new PlanUsageStore(path.join(root, "usage.db"));
    try {
      const provider = {
        id: "chatgpt",
        name: "ChatGPT Plan",
        kind: "openai-chatgpt" as const,
        preset: "chatgpt" as const,
        baseUrl: "https://api.openai.com/v1",
        models: ["gpt-6.1-sol"],
        createdAt: "",
        updatedAt: "",
      };
      const usage = { inputTokens: 100, cachedInputTokens: 40, outputTokens: 20, reasoningTokens: 10, totalTokens: 120 };
      expect(store.record({ providerId: "chatgpt", model: "gpt-6.1-sol", eventKey: "response:resp_1", createdAt: new Date().toISOString(), usage })).toBe(true);
      expect(store.record({ providerId: "chatgpt", model: "gpt-6.1-sol", eventKey: "response:resp_1", createdAt: new Date().toISOString(), usage })).toBe(false);
      const summary = store.summary(provider);
      expect(summary.windows.find((window) => window.key === "allTime")).toMatchObject({
        requests: 1,
        inputTokens: 100,
        cachedInputTokens: 40,
        outputTokens: 20,
        reasoningTokens: 10,
        totalTokens: 120,
      });
    } finally {
      store.close();
      rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    }
  });

  test("validates identity tokens against provider time when the local clock is ahead", async () => {
    const skewMs = 3 * 60 * 60 * 1000;
    const serverDate = new Date(Date.now() - skewMs);
    const serverEpoch = Math.floor(serverDate.getTime() / 1000);
    const origin = `https://clock-skew.test/${Date.now()}`;
    const token = await signJwt({
      iss: origin,
      aud: "oaiapp_test",
      sub: "user-skew",
      email: "skew@example.com",
      nonce: "nonce-skew",
      iat: serverEpoch,
      exp: serverEpoch + 3600,
    });
    expect(serverEpoch * 1000 + 3600 * 1000).toBeLessThan(Date.now() - 60_000);
    const fakeFetch = async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = { "Content-Type": "application/json", Date: serverDate.toUTCString() };
      if (url === `${origin}/jwks`) return new Response(JSON.stringify({ keys: [publicJwk] }), { headers });
      if (url === `${origin}/token`) {
        return new Response(
          JSON.stringify({
            access_token: "access-skew",
            refresh_token: "refresh-skew",
            id_token: token,
            expires_in: 3600,
            scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
          }),
          { headers },
        );
      }
      return new Response("not found", { status: 404 });
    };
    const endpoints = {
      authorizeUrl: `${origin}/authorize`,
      tokenUrl: `${origin}/token`,
      revokeUrl: `${origin}/revoke`,
      jwksUrl: `${origin}/jwks`,
      issuer: origin,
      apiBaseUrl: `${origin}/v1`,
    };
    const tokens = await exchangeChatGptCode(endpoints, fakeFetch, {
      code: "code-skew",
      clientId: "oaiapp_test",
      redirectUri: "http://127.0.0.1/callback",
      verifier: "verifier",
    });
    expect(tokens.serverNow).toBeDefined();
    expect(Math.abs((tokens.serverNow ?? 0) - serverDate.getTime())).toBeLessThan(5000);
    const claims = await verifyChatGptIdToken(fakeFetch, endpoints, {
      idToken: tokens.idToken ?? "",
      clientId: "oaiapp_test",
      nonce: "nonce-skew",
      now: new Date(tokens.serverNow ?? 0),
    });
    expect(claims).toMatchObject({ subject: "user-skew", email: "skew@example.com", issuer: origin });
    const fallbackClaims = await verifyChatGptIdToken(fakeFetch, endpoints, {
      idToken: tokens.idToken ?? "",
      clientId: "oaiapp_test",
      nonce: "nonce-skew",
    });
    expect(fallbackClaims.subject).toBe("user-skew");
  });
});
