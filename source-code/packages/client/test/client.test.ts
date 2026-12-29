import { describe, expect, test } from "bun:test";
import { DEFAULT_CONFIG } from "@uncensoredcode/protocol";
import {
  UncensoredCodeApiError,
  UncensoredCodeClient,
  baseUrlPort,
  isConfigResponse,
  isLocalBaseUrl,
  normalizeBaseUrl,
  parseSseEvent,
  unwrapConfig,
} from "../src/index.ts";
import { startFakeDaemon, type FakeDaemon } from "./fake-daemon.ts";

async function withDaemon(fn: (daemon: FakeDaemon) => Promise<void>, token?: string): Promise<void> {
  const daemon = startFakeDaemon(token);
  try {
    await fn(daemon);
  } finally {
    daemon.stop();
  }
}

describe("normalizeBaseUrl", () => {
  test("defaults to the local daemon port", () => {
    expect(normalizeBaseUrl()).toBe("http://127.0.0.1:4096");
    expect(normalizeBaseUrl("")).toBe("http://127.0.0.1:4096");
    expect(normalizeBaseUrl("   ")).toBe("http://127.0.0.1:4096");
  });

  test("strips trailing slashes and adds a scheme", () => {
    expect(normalizeBaseUrl("http://127.0.0.1:5000/")).toBe("http://127.0.0.1:5000");
    expect(normalizeBaseUrl("http://127.0.0.1:5000///")).toBe("http://127.0.0.1:5000");
    expect(normalizeBaseUrl("127.0.0.1:5000/")).toBe("http://127.0.0.1:5000");
    expect(normalizeBaseUrl("http://127.0.0.1:5000/api/")).toBe("http://127.0.0.1:5000/api");
    expect(normalizeBaseUrl("https://uncensoredcode.example.com/")).toBe("https://uncensoredcode.example.com");
  });

  test("derives ports and locality", () => {
    expect(baseUrlPort("http://127.0.0.1:4096")).toBe(4096);
    expect(baseUrlPort("https://uncensoredcode.example.com")).toBe(443);
    expect(isLocalBaseUrl("http://127.0.0.1:4096")).toBe(true);
    expect(isLocalBaseUrl("http://localhost:4096")).toBe(true);
    expect(isLocalBaseUrl("http://[::1]:4096")).toBe(true);
    expect(isLocalBaseUrl("https://uncensoredcode.example.com")).toBe(false);
  });

  test("parses SSE payloads defensively", () => {
    expect(parseSseEvent('{"type":"notice","message":"hi"}')?.type).toBe("notice");
    expect(parseSseEvent("not json")).toBeUndefined();
    expect(parseSseEvent("[]")).toBeUndefined();
    expect(parseSseEvent('{"no":"type"}')).toBeUndefined();
    expect(parseSseEvent("")).toBeUndefined();
  });
});

describe("UncensoredCodeClient routes", () => {
  test("health does not send auth while /v1/health does", async () => {
    await withDaemon(async (daemon) => {
      const client = new UncensoredCodeClient({ baseUrl: daemon.baseUrl, token: daemon.token });
      const publicHealth = await client.health();
      expect(publicHealth.ok).toBe(true);
      expect(publicHealth.name).toBe("uncensoredcode");
      expect(publicHealth.version).toBe("0.1.0-test");
      expect(daemon.requests[0].path).toBe("/health");
      expect(daemon.requests[0].authorization).toBeNull();

      const authHealth = await client.health({ auth: true });
      expect(authHealth.version).toBe("0.1.0-test");
      expect(daemon.requests[1].path).toBe("/v1/health");
      expect(daemon.requests[1].authorization).toBe(`Bearer ${daemon.token}`);
    });
  });

  test("config routes", async () => {
    await withDaemon(async (daemon) => {
      const client = new UncensoredCodeClient({ baseUrl: daemon.baseUrl, token: daemon.token });
      const config = await client.getConfig();
      expect(config.config.version).toBe(1);
      expect(config.home).toBe("/tmp/uncensoredcode-home");
      expect(config.version).toBe("0.1.0-test");

      const updated = await client.updateConfig({ swarmConcurrency: 4, defaultProviderId: "mock" });
      const last = daemon.requests.at(-1)!;
      expect(last.method).toBe("PATCH");
      expect(last.path).toBe("/v1/config");
      expect(last.contentType).toContain("application/json");
      expect(last.json).toEqual({ swarmConcurrency: 4, defaultProviderId: "mock" });

      expect(isConfigResponse(updated)).toBe(true);
      expect(unwrapConfig(updated).swarmConcurrency).toBe(4);
      expect(unwrapConfig(DEFAULT_CONFIG).version).toBe(1);
      expect(isConfigResponse(DEFAULT_CONFIG)).toBe(false);
    });
  });

  test("provider routes encode ids and serialize bodies", async () => {
    await withDaemon(async (daemon) => {
      const client = new UncensoredCodeClient({ baseUrl: daemon.baseUrl, token: daemon.token });
      const listed = await client.listProviders();
      expect(listed.providers).toEqual([]);

      const created = await client.createProvider({
        id: "custom",
        name: "My Server",
        kind: "openai-compatible",
        preset: "custom",
        baseUrl: "http://127.0.0.1:8000/v1",
        apiKey: "sk-test",
      });
      expect(created.id).toBe("custom");
      expect(daemon.requests.at(-1)!.json).toMatchObject({ id: "custom", apiKey: "sk-test", preset: "custom" });

      const updated = await client.updateProvider("my/prov id", { name: "Updated" });
      expect(updated.name).toBe("Updated");
      const updateReq = daemon.requests.at(-1)!;
      expect(updateReq.method).toBe("PATCH");
      expect(updateReq.path).toBe("/v1/providers/my%2Fprov%20id");
      expect(updateReq.json).toEqual({ name: "Updated" });

      const deleted = await client.deleteProvider("p 1");
      expect(deleted).toBeUndefined();
      expect(daemon.requests.at(-1)!.method).toBe("DELETE");
      expect(daemon.requests.at(-1)!.path).toBe("/v1/providers/p%201");

      const tested = await client.testProvider("p/1");
      expect(tested.ok).toBe(true);
      expect(daemon.requests.at(-1)!.path).toBe("/v1/providers/p%2F1/test");
      expect(daemon.requests.at(-1)!.method).toBe("POST");

      const models = await client.listProviderModels("p/1");
      expect(models.source).toBe("preset");
      expect(models.models[0].id).toBe("p/1-model");
      expect(daemon.requests.at(-1)!.path).toBe("/v1/providers/p%2F1/models");

      for (const request of daemon.requests) {
        expect(request.authorization).toBe(`Bearer ${daemon.token}`);
      }
    });
  });

  test("session routes", async () => {
    await withDaemon(async (daemon) => {
      const client = new UncensoredCodeClient({ baseUrl: daemon.baseUrl, token: daemon.token });
      const listed = await client.listSessions();
      expect(listed.sessions).toEqual([]);

      const created = await client.createSession({
        workspace: "C:\\work\\demo",
        title: "Hello",
        providerId: "mock",
        modelId: "demo",
        mode: "plan",
      });
      expect(created.id).toBe("sess-new");
      expect(created.mode).toBe("plan");
      expect(daemon.requests.at(-1)!.json).toEqual({
        workspace: "C:\\work\\demo",
        title: "Hello",
        providerId: "mock",
        modelId: "demo",
        mode: "plan",
      });

      const fetched = await client.getSession("sess/1");
      expect(fetched.messages).toHaveLength(1);
      expect(daemon.requests.at(-1)!.path).toBe("/v1/sessions/sess%2F1");

      const patched = await client.updateSession("sess 1", { title: "New title", mode: "build" });
      expect(patched.title).toBe("New title");
      expect(daemon.requests.at(-1)!.method).toBe("PATCH");
      expect(daemon.requests.at(-1)!.path).toBe("/v1/sessions/sess%201");
      expect(daemon.requests.at(-1)!.json).toEqual({ title: "New title", mode: "build" });

      expect(await client.deleteSession("sess 1")).toBeUndefined();
      expect(daemon.requests.at(-1)!.method).toBe("DELETE");
      expect(daemon.requests.at(-1)!.path).toBe("/v1/sessions/sess%201");
    });
  });

  test("run control routes", async () => {
    await withDaemon(async (daemon) => {
      const client = new UncensoredCodeClient({ baseUrl: daemon.baseUrl, token: daemon.token });

      const sent = await client.sendMessage("s1", { text: "fix it", mode: "plan", autoApprove: true });
      expect(sent).toEqual({ sessionId: "s1", runId: "run-1" });
      expect(daemon.requests.at(-1)!.path).toBe("/v1/sessions/s1/messages");
      expect(daemon.requests.at(-1)!.json).toEqual({ text: "fix it", mode: "plan", autoApprove: true });

      const compacted = await client.compact("s1", { instructions: "focus on tests" });
      expect(compacted.compaction.id).toBe("cmp-1");
      expect(daemon.requests.at(-1)!.path).toBe("/v1/sessions/s1/compact");
      expect(daemon.requests.at(-1)!.json).toEqual({ instructions: "focus on tests" });

      const undone = await client.undo("s1");
      expect(undone.restored).toBe(true);
      expect(daemon.requests.at(-1)!.path).toBe("/v1/sessions/s1/undo");

      const redone = await client.redo("s1");
      expect(redone.restored).toBe(false);
      expect(daemon.requests.at(-1)!.path).toBe("/v1/sessions/s1/redo");

      const cancelled = await client.cancel("s1");
      expect(cancelled.ok).toBe(true);
      expect(daemon.requests.at(-1)!.path).toBe("/v1/sessions/s1/cancel");

      const swarm = await client.runSwarm("s1", { goal: "do many things", concurrency: 2 });
      expect(swarm.runId).toBe("swarm-run-1");
      expect(daemon.requests.at(-1)!.path).toBe("/v1/sessions/s1/swarm");
      expect(daemon.requests.at(-1)!.json).toEqual({ goal: "do many things", concurrency: 2 });

      const swarmString = await client.runSwarm("s1", "plain goal");
      expect(swarmString.runId).toBe("swarm-run-1");
      expect(daemon.requests.at(-1)!.json).toEqual({ goal: "plain goal" });
    });
  });

  test("approval decisions", async () => {
    await withDaemon(async (daemon) => {
      const client = new UncensoredCodeClient({ baseUrl: daemon.baseUrl, token: daemon.token });
      const first = await client.resolveApproval("appr/1", "allow_session");
      expect(first.ok).toBe(true);
      expect(daemon.requests.at(-1)!.path).toBe("/v1/approvals/appr%2F1");
      expect(daemon.requests.at(-1)!.json).toEqual({ decision: "allow_session" });

      await client.resolveApproval("a 2", { decision: "deny" });
      expect(daemon.requests.at(-1)!.path).toBe("/v1/approvals/a%202");
      expect(daemon.requests.at(-1)!.json).toEqual({ decision: "deny" });
    });
  });
});

describe("UncensoredCodeClient errors", () => {
  test("surfaces structured API errors", async () => {
    await withDaemon(async (daemon) => {
      const client = new UncensoredCodeClient({ baseUrl: daemon.baseUrl, token: "wrong-token" });
      const publicHealth = await client.health();
      expect(publicHealth.ok).toBe(true);

      let caught: unknown;
      try {
        await client.getConfig();
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(UncensoredCodeApiError);
      const apiError = caught as UncensoredCodeApiError;
      expect(apiError.status).toBe(401);
      expect(apiError.code).toBe("UNAUTHORIZED");
      expect(apiError.message).toBe("Invalid or missing token");
      expect(apiError.isUnauthorized).toBe(true);

      const right = new UncensoredCodeClient({ baseUrl: daemon.baseUrl, token: daemon.token });
      try {
        await right.getSession("missing");
        throw new Error("expected failure");
      } catch (error) {
        expect(error).toBeInstanceOf(UncensoredCodeApiError);
        const notFound = error as UncensoredCodeApiError;
        expect(notFound.status).toBe(404);
        expect(notFound.code).toBe("SESSION_NOT_FOUND");
        expect(notFound.message).toBe("Session not found");
        expect(notFound.details).toEqual({ id: "missing" });
        expect(notFound.isNotFound).toBe(true);
      }
    });
  });

  test("handles plain text errors, string errors, invalid JSON and empty bodies", async () => {
    await withDaemon(async (daemon) => {
      const client = new UncensoredCodeClient({ baseUrl: daemon.baseUrl, token: daemon.token });

      await expect(client.getSession("text-error")).rejects.toMatchObject({
        name: "UncensoredCodeApiError",
        status: 500,
        message: "boom",
      });

      let stringError: UncensoredCodeApiError | undefined;
      try {
        await client.getSession("string-error");
      } catch (error) {
        stringError = error as UncensoredCodeApiError;
      }
      expect(stringError?.status).toBe(400);
      expect(stringError?.message).toContain("plain error string");

      let badJson: UncensoredCodeApiError | undefined;
      try {
        await client.getSession("bad-json");
      } catch (error) {
        badJson = error as UncensoredCodeApiError;
      }
      expect(badJson?.code).toBe("INVALID_RESPONSE");
      expect(badJson?.status).toBe(200);

      const empty = await client.getSession("empty");
      expect(empty).toBeUndefined();
    });
  });

  test("wraps network failures and preserves aborts", async () => {
    const failing = new UncensoredCodeClient({
      baseUrl: "http://127.0.0.1:9",
      token: "t",
      fetch: async () => {
        throw new TypeError("connection refused");
      },
    });
    let networkError: UncensoredCodeApiError | undefined;
    try {
      await failing.getConfig();
    } catch (error) {
      networkError = error as UncensoredCodeApiError;
    }
    expect(networkError).toBeInstanceOf(UncensoredCodeApiError);
    expect(networkError?.status).toBe(0);
    expect(networkError?.code).toBe("DAEMON_UNREACHABLE");
    expect(networkError?.isNetworkError).toBe(true);
    expect(networkError?.message).toContain("Could not reach the UncensoredCode daemon at http://127.0.0.1:9");
    expect(networkError?.message).toContain("connection refused");

    const aborting = new UncensoredCodeClient({
      baseUrl: "http://127.0.0.1:9",
      token: "t",
      fetch: async () => {
        throw new DOMException("The operation was aborted", "AbortError");
      },
    });
    try {
      await aborting.getConfig();
      throw new Error("expected abort");
    } catch (error) {
      expect(error).not.toBeInstanceOf(UncensoredCodeApiError);
      expect((error as Error).name).toBe("AbortError");
    }

    const nullBody = new UncensoredCodeClient({
      baseUrl: "http://127.0.0.1:9",
      fetch: async () => new Response(null, { status: 200 }),
    });
    expect(await nullBody.deleteProvider("x")).toBeUndefined();
  });
});

describe("UncensoredCodeClient base URLs", () => {
  test("handles leading and trailing slashes, missing scheme, and path prefixes", async () => {
    await withDaemon(async (daemon) => {
      const variants = [
        `${daemon.baseUrl}/`,
        `${daemon.baseUrl}///`,
        daemon.baseUrl.replace("http://", ""),
        `  ${daemon.baseUrl}/  `,
      ];
      for (const variant of variants) {
        const client = new UncensoredCodeClient({ baseUrl: variant, token: daemon.token });
        const config = await client.getConfig();
        expect(config.config.version).toBe(1);
        expect(daemon.requests.at(-1)!.path).toBe("/v1/config");
      }

      const prefixed = new UncensoredCodeClient({ baseUrl: `${daemon.baseUrl}/prefix/`, token: daemon.token });
      prefixed.url("v1/config");
      prefixed.url("/v1/config");
      await prefixed.getConfig().catch(() => undefined);
      expect(daemon.requests.at(-1)!.path).toBe("/prefix/v1/config");
    });
  });
});
