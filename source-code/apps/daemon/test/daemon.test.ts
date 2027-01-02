import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { UNCENSOREDCODE_VERSION, type UncensoredCodeEvent } from "@uncensoredcode/protocol";
import { UncensoredCodeEngine } from "@uncensoredcode/core";
import { createDaemon } from "../src/app.ts";
import { MemorySecretStore, closeAllTestDaemons, openSse, startTestDaemon, waitFor } from "./helpers.ts";

afterEach(async () => {
  await closeAllTestDaemons();
});

describe("health and authentication", () => {
  test("health endpoints are public, /v1 routes require the bearer token", async () => {
    const daemon = await startTestDaemon();
    expect(daemon.handle.token).toMatch(/^[0-9a-f]{64}$/);
    expect(daemon.handle.port).toBeGreaterThan(0);
    expect(daemon.handle.baseUrl).toBe(`http://127.0.0.1:${daemon.handle.port}`);

    for (const pathname of ["/health", "/v1/health"]) {
      const res = await daemon.request("GET", pathname, undefined, { token: null });
      expect(res.status).toBe(200);
      expect(res.json).toMatchObject({ ok: true, name: "uncensoredcode", version: UNCENSOREDCODE_VERSION });
      expect(typeof res.json.uptimeMs).toBe("number");
      expect(res.json.uptimeMs).toBeGreaterThanOrEqual(0);
      expect(res.json.home).toBe(path.resolve(daemon.home));
      expect(res.text).not.toContain(daemon.handle.token);
      expect(res.json).not.toHaveProperty("token");
      expect(res.headers.get("content-type")).toContain("application/json");
    }

    const missing = await daemon.request("GET", "/v1/providers", undefined, { token: null });
    expect(missing.status).toBe(401);
    expect(missing.json).toEqual({ error: { message: "Unauthorized", code: "unauthorized" } });

    const wrong = await daemon.request("GET", "/v1/providers", undefined, { token: "wrong-token" });
    expect(wrong.status).toBe(401);
    expect(wrong.json.error.code).toBe("unauthorized");

    const nonBearer = await daemon.request("GET", "/v1/providers", undefined, {
      token: null,
      headers: { Authorization: `Basic ${daemon.handle.token}` },
    });
    expect(nonBearer.status).toBe(401);

    const protectedRoutes: Array<[string, string]> = [
      ["GET", "/v1/config"],
      ["PATCH", "/v1/config"],
      ["POST", "/v1/providers"],
      ["GET", "/v1/sessions"],
      ["POST", "/v1/sessions"],
      ["GET", "/v1/events"],
      ["GET", "/v1/usage"],
      ["POST", "/v1/auth/chatgpt"],
      ["POST", "/v1/approvals/apr_x"],
      ["GET", "/v1/unknown"],
    ];
    for (const [method, pathname] of protectedRoutes) {
      const res = await daemon.request(method, pathname, method === "GET" ? undefined : {}, { token: null });
      expect(res.status).toBe(401);
      expect(res.json.error.code).toBe("unauthorized");
    }

    const ok = await daemon.request("GET", "/v1/providers");
    expect(ok.status).toBe(200);
    expect(ok.json.providers.some((provider: any) => provider.id === "demo")).toBe(true);
    expect(ok.json.presets.length).toBeGreaterThan(0);
    expect(ok.json.presets.some((preset: any) => preset.id === "ollama" && preset.allowBlankKey === true)).toBe(true);
  });

  test("exposes plan usage and scopes ChatGPT sign-in routes", async () => {
    const daemon = await startTestDaemon();
    const usage = await daemon.request("GET", "/v1/usage");
    expect(usage.status).toBe(200);
    expect(usage.json).toEqual({ providers: [] });
    const missing = await daemon.request("GET", "/v1/auth/chatgpt/flow_missing");
    expect(missing.status).toBe(404);
    expect(missing.json.error.code).toBe("chatgpt_auth_not_found");
    const wrongProvider = await daemon.request("POST", "/v1/auth/chatgpt", { providerId: "demo" });
    expect(wrongProvider.status).toBe(400);
    expect(wrongProvider.json.error.code).toBe("invalid_provider");
  });

  test("uses an explicitly provided token", async () => {
    const daemon = await startTestDaemon({ token: "explicit-test-token-0123456789abcdef" });
    expect(daemon.handle.token).toBe("explicit-test-token-0123456789abcdef");
    const ok = await daemon.request("GET", "/v1/config");
    expect(ok.status).toBe(200);
    const wrong = await daemon.request("GET", "/v1/config", undefined, { token: "other" });
    expect(wrong.status).toBe(401);
  });
});

describe("CORS", () => {
  test("answers preflight and echoes allowed origins only", async () => {
    const daemon = await startTestDaemon();
    const preflight = await fetch(`${daemon.handle.baseUrl}/v1/sessions`, {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:1420",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type",
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("http://localhost:1420");
    expect(preflight.headers.get("access-control-allow-methods")).toBe("GET,POST,PATCH,DELETE,OPTIONS");
    const allowHeaders = preflight.headers.get("access-control-allow-headers")?.toLowerCase() ?? "";
    expect(allowHeaders).toContain("authorization");
    expect(allowHeaders).toContain("content-type");
    await preflight.text();

    const allowedOrigins = [
      "http://localhost:5173",
      "http://127.0.0.1:1420",
      "http://localhost",
      "tauri://localhost",
      "http://tauri.localhost",
      "https://tauri.localhost",
      "null",
    ];
    for (const origin of allowedOrigins) {
      const res = await fetch(`${daemon.handle.baseUrl}/health`, { headers: { Origin: origin } });
      expect(res.headers.get("access-control-allow-origin")).toBe(origin);
      await res.text();
    }

    const evil = await fetch(`${daemon.handle.baseUrl}/health`, { headers: { Origin: "http://evil.example" } });
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();
    await evil.text();

    const authenticated = await daemon.request("GET", "/v1/sessions", undefined, {
      headers: { Origin: "http://localhost:1420" },
    });
    expect(authenticated.headers.get("access-control-allow-origin")).toBe("http://localhost:1420");

    const errorCors = await daemon.request("GET", "/v1/sessions/missing", undefined, {
      token: null,
      headers: { Origin: "tauri://localhost" },
    });
    expect(errorCors.status).toBe(401);
    expect(errorCors.headers.get("access-control-allow-origin")).toBe("tauri://localhost");
  });
});

describe("config", () => {
  test("reads and patches configuration", async () => {
    const daemon = await startTestDaemon();
    const initial = await daemon.request("GET", "/v1/config");
    expect(initial.status).toBe(200);
    expect(initial.json.home).toBe(path.resolve(daemon.home));
    expect(initial.json.version).toBe(UNCENSOREDCODE_VERSION);
    expect(initial.json.config.version).toBe(1);
    expect(initial.json.config.permissions).toMatchObject({ read: "allow", write: "ask" });

    const patched = await daemon.request("PATCH", "/v1/config", {
      theme: "dark",
      permissions: { write: "allow", bash: "deny" },
      swarmConcurrency: 4,
      compaction: { threshold: 0.6 },
    });
    expect(patched.status).toBe(200);
    expect(patched.json.config.theme).toBe("dark");
    expect(patched.json.config.permissions).toMatchObject({ read: "allow", write: "allow", bash: "deny", edit: "ask" });
    expect(patched.json.config.swarmConcurrency).toBe(4);
    expect(patched.json.config.compaction.threshold).toBe(0.6);
    expect(patched.json.config.compaction.enabled).toBe(true);

    const home = daemon.home;
    const token = daemon.handle.token;
    await daemon.close();
    const restarted = await startTestDaemon({ homeDir: home, token });
    const afterRestart = await restarted.request("GET", "/v1/config");
    expect(afterRestart.status).toBe(200);
    expect(afterRestart.json.config.theme).toBe("dark");
    expect(patched.json.home).toBe(path.resolve(home));

    const reread = await restarted.request("GET", "/v1/config");
    expect(reread.json.config.swarmConcurrency).toBe(4);
    expect(reread.json.config.permissions.write).toBe("allow");

    const invalid = await restarted.request("PATCH", "/v1/config", { permissions: { write: "sometimes" } });
    expect(invalid.status).toBe(400);
    expect(invalid.json.error.code).toBe("validation_error");
    expect(typeof invalid.json.error.message).toBe("string");
    expect(Array.isArray(invalid.json.error.details)).toBe(true);

    const malformed = await restarted.request("PATCH", "/v1/config", undefined, { rawBody: "{not json" });
    expect(malformed.status).toBe(400);
    expect(malformed.json).toEqual({ error: { message: "Invalid JSON", code: "invalid_json" } });
  });
});

describe("providers", () => {
  test("CRUD keeps API keys private and maps engine validation errors", async () => {
    const daemon = await startTestDaemon();
    const list = await daemon.request("GET", "/v1/providers");
    const demo = list.json.providers.find((provider: any) => provider.id === "demo");
    expect(demo).toMatchObject({ kind: "mock", preset: "mock", hasApiKey: false });
    expect(demo).not.toHaveProperty("apiKey");

    const created = await daemon.request("POST", "/v1/providers", {
      id: "local-llm",
      preset: "ollama",
      name: "Local model",
      models: ["llama3"],
      defaultModel: "llama3",
    });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({
      id: "local-llm",
      name: "Local model",
      preset: "ollama",
      kind: "openai-compatible",
      baseUrl: "http://127.0.0.1:11434/v1",
      hasApiKey: false,
      models: ["llama3"],
      defaultModel: "llama3",
    });
    expect(created.json).not.toHaveProperty("apiKey");
    expect(created.text).not.toContain("apiKey");

    const withKey = await daemon.request("POST", "/v1/providers", {
      id: "keyed",
      preset: "custom",
      baseUrl: "http://127.0.0.1:9999/v1",
      apiKey: "sk-secret-value-123",
      models: ["m1"],
    });
    expect(withKey.status).toBe(201);
    expect(withKey.json.hasApiKey).toBe(true);
    expect(withKey.json).not.toHaveProperty("apiKey");
    expect(withKey.text).not.toContain("sk-secret-value-123");
    expect(withKey.text).not.toContain("apiKey");
    expect(daemon.secrets.values.get("keyed")).toBe("sk-secret-value-123");

    const listAfter = await daemon.request("GET", "/v1/providers");
    expect(listAfter.text).not.toContain("sk-secret-value-123");
    expect(listAfter.text).not.toContain("apiKey");
    const keyed = listAfter.json.providers.find((provider: any) => provider.id === "keyed");
    expect(keyed.hasApiKey).toBe(true);

    const renamed = await daemon.request("PATCH", "/v1/providers/keyed", {
      name: "Renamed",
      removeApiKey: true,
      models: ["m2"],
      defaultModel: "m2",
    });
    expect(renamed.status).toBe(200);
    expect(renamed.json).toMatchObject({ id: "keyed", name: "Renamed", hasApiKey: false, models: ["m2"], defaultModel: "m2" });
    expect(daemon.secrets.values.has("keyed")).toBe(false);

    const rekeyed = await daemon.request("PATCH", "/v1/providers/keyed", { apiKey: "sk-new-key-value" });
    expect(rekeyed.status).toBe(200);
    expect(rekeyed.json.hasApiKey).toBe(true);
    expect(rekeyed.text).not.toContain("sk-new-key-value");
    expect(daemon.secrets.values.get("keyed")).toBe("sk-new-key-value");

    const tested = await daemon.request("POST", "/v1/providers/demo/test");
    expect(tested.status).toBe(200);
    expect(tested.json.ok).toBe(true);
    expect(typeof tested.json.message).toBe("string");

    const models = await daemon.request("GET", "/v1/providers/demo/models");
    expect(models.status).toBe(200);
    expect(models.json.source).toBe("mock");
    expect(models.json.models.map((model: any) => model.id)).toContain("uncensoredcode-demo");

    const deleted = await daemon.request("DELETE", "/v1/providers/keyed");
    expect(deleted.status).toBe(200);
    expect(deleted.json).toEqual({ ok: true });
    expect(daemon.secrets.values.has("keyed")).toBe(false);

    const deletedAgain = await daemon.request("DELETE", "/v1/providers/keyed");
    expect(deletedAgain.status).toBe(404);
    expect(deletedAgain.json.error.code).toBe("provider_not_found");
    expect(typeof deletedAgain.json.error.message).toBe("string");

    const missingTest = await daemon.request("POST", "/v1/providers/missing/test");
    expect(missingTest.status).toBe(404);
    expect(missingTest.json.error.code).toBe("provider_not_found");

    const invalidCreate = await daemon.request("POST", "/v1/providers", { id: "Bad ID!" });
    expect(invalidCreate.status).toBe(400);
    expect(invalidCreate.json.error.code).toBe("validation_error");
    expect(typeof invalidCreate.json.error.message).toBe("string");

    const conflict = await daemon.request("POST", "/v1/providers", { id: "demo", name: "Duplicate" });
    expect(conflict.status).toBe(409);
    expect(conflict.json.error.code).toBe("provider_exists");

    const invalidUpdate = await daemon.request("PATCH", "/v1/providers/local-llm", { name: "" });
    expect(invalidUpdate.status).toBe(400);
    expect(invalidUpdate.json.error.code).toBe("validation_error");

    const malformed = await daemon.request("POST", "/v1/providers", undefined, { rawBody: '{"id":' });
    expect(malformed.status).toBe(400);
    expect(malformed.json).toEqual({ error: { message: "Invalid JSON", code: "invalid_json" } });

    const arrayBody = await daemon.request("POST", "/v1/providers", undefined, { rawBody: "[]" });
    expect(arrayBody.status).toBe(400);
    expect(arrayBody.json.error.code).toBe("validation_error");
  });
});

describe("sessions and SSE", () => {
  test("CRUD, streaming run events, tool execution, and persistence across restarts", async () => {
    const daemon = await startTestDaemon();
    const created = await daemon.request("POST", "/v1/sessions", { workspace: daemon.workspace, title: "HTTP chat" });
    expect(created.status).toBe(201);
    const session = created.json;
    expect(session).toMatchObject({
      title: "HTTP chat",
      workspace: path.resolve(daemon.workspace),
      mode: "build",
      status: "idle",
      providerId: "demo",
      modelId: "uncensoredcode-demo",
      messageCount: 0,
    });
    expect(session.id).toMatch(/^ses_/);
    expect(session.messages).toEqual([]);
    expect(session.compactions).toEqual([]);

    const list = await daemon.request("GET", "/v1/sessions");
    expect(list.status).toBe(200);
    expect(list.json.sessions.map((item: any) => item.id)).toContain(session.id);

    const fetched = await daemon.request("GET", `/v1/sessions/${encodeURIComponent(session.id)}`);
    expect(fetched.status).toBe(200);
    expect(fetched.json.id).toBe(session.id);

    const patched = await daemon.request("PATCH", `/v1/sessions/${session.id}`, { title: "Renamed over HTTP", pinnedFacts: ["fact one"] });
    expect(patched.status).toBe(200);
    expect(patched.json.title).toBe("Renamed over HTTP");
    expect(patched.json.pinnedFacts).toEqual(["fact one"]);

    const accessPatch = await daemon.request("PATCH", `/v1/sessions/${session.id}`, { access: "full", approvedTools: ["bash"] });
    expect(accessPatch.status).toBe(200);
    expect(accessPatch.json.access).toBe("full");
    expect(accessPatch.json.approvedTools).toEqual(["bash"]);
    const resetAccess = await daemon.request("PATCH", `/v1/sessions/${session.id}`, { access: "ask", approvedTools: [] });
    expect(resetAccess.status).toBe(200);
    expect(resetAccess.json.access).toBe("ask");
    expect(resetAccess.json.approvedTools).toEqual([]);
    const invalidAccess = await daemon.request("PATCH", `/v1/sessions/${session.id}`, { access: "root" });
    expect(invalidAccess.status).toBe(400);
    expect(invalidAccess.json.error.code).toBe("validation_error");
    const invalidGrant = await daemon.request("PATCH", `/v1/sessions/${session.id}`, { approvedTools: ["everything"] });
    expect(invalidGrant.status).toBe(400);
    expect(invalidGrant.json.error.code).toBe("validation_error");

    const invalidPatch = await daemon.request("PATCH", `/v1/sessions/${session.id}`, { mode: "swarm" });
    expect(invalidPatch.status).toBe(400);
    expect(invalidPatch.json.error.code).toBe("validation_error");

    const sse = await openSse(daemon);
    try {
      await sse.waitForComment("connected");
      const send = await daemon.request("POST", `/v1/sessions/${session.id}/messages`, { text: "hello there" });
      expect(send.status).toBe(200);
      expect(send.json.sessionId).toBe(session.id);
      expect(send.json.runId).toMatch(/^run_/);

      const completed = await sse.waitForEvent("run.completed", (event) => event.runId === send.json.runId, 15000);
      expect(completed.status).toBe("completed");
      expect(completed.sessionId).toBe(session.id);

      expect(sse.events.some((event) => event.type === "run.started" && event.runId === send.json.runId)).toBe(true);
      const messageStarted = sse.events.find(
        (event): event is Extract<UncensoredCodeEvent, { type: "message.started" }> =>
          event.type === "message.started" && event.runId === send.json.runId,
      );
      expect(messageStarted).toBeDefined();
      const deltas = sse.events.filter(
        (event): event is Extract<UncensoredCodeEvent, { type: "message.delta" }> =>
          event.type === "message.delta" && event.runId === send.json.runId,
      );
      expect(deltas.length).toBeGreaterThan(0);
      expect(deltas.every((event) => event.messageId === messageStarted?.messageId)).toBe(true);

      const messageCompleted = sse.events.find(
        (event): event is Extract<UncensoredCodeEvent, { type: "message.completed" }> =>
          event.type === "message.completed" && event.runId === send.json.runId,
      );
      expect(messageCompleted).toBeDefined();
      expect(messageCompleted?.message.role).toBe("assistant");
      expect(messageCompleted?.message.content).toBe(deltas.map((event) => event.delta).join(""));
      expect(sse.events.some((event) => event.type === "usage.updated" && event.sessionId === session.id)).toBe(true);
      expect(sse.events.some((event) => event.type === "session.updated" && event.sessionId === session.id)).toBe(true);

      const seqs = sse.events.map((event) => event.seq);
      expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
      expect(new Set(seqs).size).toBe(seqs.length);
      expect(sse.ids).toEqual(sse.events.map((event) => String(event.seq)));
      for (const event of sse.events) {
        expect(typeof event.id).toBe("string");
        expect(typeof event.ts).toBe("string");
        expect(event.sessionId === session.id || event.type === "run.completed").toBe(true);
      }
    } finally {
      await sse.close();
    }

    const after = await daemon.request("GET", `/v1/sessions/${session.id}`);
    expect(after.json.messages.map((message: any) => message.role)).toEqual(["user", "assistant"]);
    expect(after.json.messages[0].content).toBe("hello there");
    expect(after.json.messages[1].content.length).toBeGreaterThan(0);
    expect(after.json.messageCount).toBe(2);
    expect(after.json.usage.totalTokens).toBeGreaterThan(0);
    expect(after.json.pinnedFacts).toEqual(["fact one"]);

    const root = daemon.root;
    const homeDir = daemon.home;
    const workspace = daemon.workspace;
    await daemon.handle.close();

    const restarted = await startTestDaemon({ root, homeDir, workspace });
    const persisted = await restarted.request("GET", `/v1/sessions/${session.id}`);
    expect(persisted.status).toBe(200);
    expect(persisted.json.title).toBe("Renamed over HTTP");
    expect(persisted.json.messages).toHaveLength(2);
    expect(persisted.json.messages[0].content).toBe("hello there");
    expect(persisted.json.messages[1].content).toBe(after.json.messages[1].content);
  }, 30000);

  test("edits and retracts user messages over HTTP and emits session.rewound", async () => {
    const daemon = await startTestDaemon();
    const created = await daemon.request("POST", "/v1/sessions", { workspace: daemon.workspace });
    const sessionId = created.json.id as string;
    const sse = await openSse(daemon);
    try {
      await sse.waitForComment("connected");
      const first = await daemon.request("POST", `/v1/sessions/${sessionId}/messages`, { text: "first prompt" });
      expect(first.status).toBe(200);
      await sse.waitForEvent("run.completed", (event) => event.runId === first.json.runId, 15000);
      let session = (await daemon.request("GET", `/v1/sessions/${sessionId}`)).json;
      expect(session.messages).toHaveLength(2);
      const original = session.messages[0];

      const edited = await daemon.request("POST", `/v1/sessions/${sessionId}/edit`, { messageId: original.id, text: "edited prompt" });
      expect(edited.status).toBe(200);
      expect(edited.json.runId).toMatch(/^run_/);
      expect(edited.json.session.messages[0]).toMatchObject({ role: "user", content: "edited prompt" });
      await sse.waitForEvent("run.completed", (event) => event.runId === edited.json.runId, 15000);
      session = (await daemon.request("GET", `/v1/sessions/${sessionId}`)).json;
      expect(session.title).toBe("edited prompt");
      expect(session.messages.map((message: any) => message.role)).toEqual(["user", "assistant"]);
      expect(session.messages[0].content).toBe("edited prompt");
      expect(sse.events.some((event) => event.type === "session.rewound" && event.sessionId === sessionId)).toBe(true);

      const retracted = await daemon.request("POST", `/v1/sessions/${sessionId}/retract`, { messageId: session.messages[0].id });
      expect(retracted.status).toBe(200);
      expect(retracted.json.session.messages).toEqual([]);
      expect(retracted.json.session.messageCount).toBe(0);
      expect(retracted.json.session.title).toBe("New session");

      const invalidEdit = await daemon.request("POST", `/v1/sessions/${sessionId}/edit`, { messageId: original.id, text: "" });
      expect(invalidEdit.status).toBe(400);
      expect(invalidEdit.json.error.code).toBe("validation_error");
      const missing = await daemon.request("POST", `/v1/sessions/${sessionId}/retract`, { messageId: "msg_missing" });
      expect(missing.status).toBe(404);
      expect(missing.json.error.code).toBe("message_not_found");
    } finally {
      await sse.close();
    }
  });

  test("lists and creates skills over HTTP and enables them on a session", async () => {
    const daemon = await startTestDaemon();
    const created = await daemon.request("POST", "/v1/sessions", { workspace: daemon.workspace });
    const sessionId = created.json.id as string;
    const skill = await daemon.request("POST", "/v1/skills", {
      name: "Release Checklist",
      description: "Check release steps",
      instructions: "Run the full checks before tagging.",
      scope: "project",
      workspace: daemon.workspace,
    });
    expect(skill.status).toBe(201);
    expect(skill.json).toMatchObject({ id: "release-checklist", name: "Release Checklist", scope: "project" });
    expect(existsSync(skill.json.path)).toBe(true);

    const listed = await daemon.request("GET", `/v1/skills?workspace=${encodeURIComponent(daemon.workspace)}`);
    expect(listed.status).toBe(200);
    expect(listed.json.skills).toEqual([expect.objectContaining({ id: "release-checklist", name: "Release Checklist" })]);
    expect(listed.json.projectDir).toContain(path.join(".uncensoredcode", "skills"));

    const duplicate = await daemon.request("POST", "/v1/skills", { name: "Release Checklist", scope: "project", workspace: daemon.workspace });
    expect(duplicate.status).toBe(409);
    expect(duplicate.json.error.code).toBe("skill_exists");

    const patched = await daemon.request("PATCH", `/v1/sessions/${sessionId}`, { enabledSkills: ["release-checklist"] });
    expect(patched.status).toBe(200);
    expect(patched.json.enabledSkills).toEqual(["release-checklist"]);
  });

  test("lists folders for the desktop directory picker", async () => {
    const daemon = await startTestDaemon({ files: { "notes.txt": "hello" } });
    const project = path.join(daemon.workspace, "project-a");
    const nested = path.join(project, "src");
    await Bun.write(path.join(nested, "index.ts"), "export {};\n");
    const listed = await daemon.request("GET", `/v1/fs/directories?path=${encodeURIComponent(project)}`);
    expect(listed.status).toBe(200);
    expect(listed.json.path).toBe(project);
    expect(listed.json.parent).toBe(path.resolve(daemon.workspace));
    expect(listed.json.directories).toEqual([{ name: "src", path: nested }]);
    expect(listed.json.home).toBe(os.homedir());
    expect(listed.json.roots.length).toBeGreaterThan(0);
    const file = await daemon.request("GET", `/v1/fs/directories?path=${encodeURIComponent(path.join(daemon.workspace, "notes.txt"))}`);
    expect(file.status).toBe(400);
    expect(file.json.error.code).toBe("not_a_directory");
    const missing = await daemon.request("GET", `/v1/fs/directories?path=${encodeURIComponent(path.join(daemon.workspace, "nope"))}`);
    expect(missing.status).toBe(404);
    expect(missing.json.error.code).toBe("directory_not_found");
    const unauthorized = await daemon.request("GET", `/v1/fs/directories?path=${encodeURIComponent(project)}`, undefined, { token: null });
    expect(unauthorized.status).toBe(401);
  });

  test("creates a skill from pasted SKILL.md content over HTTP", async () => {
    const daemon = await startTestDaemon();
    const created = await daemon.request("POST", "/v1/skills", {
      content: "---\nname: Release Check\ndescription: Verify a release\n---\n\n# Release Check\n\nRun the checks.",
      scope: "user",
    });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ id: "release-check", name: "Release Check", description: "Verify a release" });
    expect(readFileSync(created.json.path, "utf8")).toContain("Run the checks.");
    const invalid = await daemon.request("POST", "/v1/skills", { content: "Plain steps without a heading." });
    expect(invalid.status).toBe(400);
  });

  test("queues, clears, and retries messages over HTTP with queue.updated events", async () => {
    const daemon = await startTestDaemon();
    const created = await daemon.request("POST", "/v1/sessions", { workspace: daemon.workspace, title: "Queue run" });
    const sessionId = created.json.id as string;
    const sse = await openSse(daemon);
    try {
      await sse.waitForComment("connected");
      const enqueued = await daemon.request("POST", `/v1/sessions/${sessionId}/queue`, { text: "queued over http", mode: "build" });
      expect(enqueued.status).toBe(201);
      expect(enqueued.json.item).toMatchObject({ text: "queued over http", status: "queued", mode: "build" });
      await sse.waitForEvent("queue.updated", (event) => event.queue?.some((item: any) => item.id === enqueued.json.item.id && item.status === "sent"), 12000);
      const poll = async (predicate: (session: any) => boolean, label: string, timeoutMs = 12000) => {
        const deadline = Date.now() + timeoutMs;
        let latest: any;
        while (Date.now() < deadline) {
          latest = (await daemon.request("GET", `/v1/sessions/${sessionId}`)).json;
          if (predicate(latest)) return latest;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(latest?.queue)}`);
      };
      const current = await poll((session) => session.status === "idle" && session.queue[0]?.status === "sent", "queued run sent and idle");
      expect(current.queue[0]).toMatchObject({ text: "queued over http", status: "sent" });
      expect(typeof current.queue[0].runId).toBe("string");
      expect(current.messages.some((message: any) => message.role === "user" && message.content === "queued over http")).toBe(true);

      const cleared = await daemon.request("POST", `/v1/sessions/${sessionId}/queue/clear`, { scope: "finished" });
      expect(cleared.status).toBe(200);
      expect(cleared.json.queue).toEqual([]);

      const second = await daemon.request("POST", `/v1/sessions/${sessionId}/queue`, { text: "will be cancelled", mode: "build" });
      expect(second.status).toBe(201);
      const cancelled = await daemon.request("POST", `/v1/sessions/${sessionId}/cancel`, {});
      expect(cancelled.status).toBe(200);
      await poll(
        (session) => session.status === "idle" && session.queue.some((item: any) => item.id === second.json.item.id && item.status === "cancelled"),
        "cancelled queue item",
      );
      const retried = await daemon.request("POST", `/v1/sessions/${sessionId}/queue/${second.json.item.id}/retry`, {});
      expect(retried.status).toBe(200);
      expect(retried.json.item.text).toBe("will be cancelled");
      await poll(
        (session) => session.status === "idle" && session.queue.some((item: any) => item.text === "will be cancelled" && item.status === "sent"),
        "retried queue item sent",
      );
      const removed = await daemon.request("DELETE", `/v1/sessions/${sessionId}/queue/${enqueued.json.item.id}`);
      expect(removed.status).toBe(404);
      const invalid = await daemon.request("POST", `/v1/sessions/${sessionId}/queue`, { text: "" });
      expect(invalid.status).toBe(400);
    } finally {
      await sse.close();
    }
  }, 30000);

  test("starts, lists, inspects, and cancels subagents over HTTP", async () => {
    const daemon = await startTestDaemon();
    const created = await daemon.request("POST", "/v1/sessions", { workspace: daemon.workspace, title: "Agent run" });
    const sessionId = created.json.id as string;
    const sse = await openSse(daemon);
    try {
      await sse.waitForComment("connected");
      const started = await daemon.request("POST", `/v1/sessions/${sessionId}/agents`, { title: "Research", task: "Inspect the workspace.", access: "workspace" });
      expect(started.status).toBe(201);
      expect(started.json.subagent).toMatchObject({ title: "Research", task: "Inspect the workspace.", access: "workspace" });
      await sse.waitForEvent("subagent.updated", (event) => event.subagent?.id === started.json.subagent.id && event.subagent.status === "done", 12000);
      await sse.waitForEvent("run.completed", (event) => event.runId === started.json.runId, 12000);
      const pollIdle = async (label: string) => {
        const deadline = Date.now() + 12000;
        let latest: any;
        while (Date.now() < deadline) {
          latest = (await daemon.request("GET", `/v1/sessions/${sessionId}`)).json;
          if (latest.status === "idle") return latest;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        throw new Error(`Timed out waiting for ${label}: ${latest?.status}`);
      };
      await pollIdle("subagent session idle");
      const listed = await daemon.request("GET", `/v1/sessions/${sessionId}/agents`);
      expect(listed.status).toBe(200);
      expect(listed.json.subagents).toHaveLength(1);
      expect(listed.json.subagents[0]).toMatchObject({ id: started.json.subagent.id, status: "done" });
      const detail = await daemon.request("GET", `/v1/sessions/${sessionId}/agents/${started.json.subagent.id}`);
      expect(detail.status).toBe(200);
      expect(Array.isArray(detail.json.messages)).toBe(true);
      const cancelled = await daemon.request("POST", `/v1/sessions/${sessionId}/agents/${started.json.subagent.id}/cancel`, {});
      expect(cancelled.status).toBe(200);
      expect(cancelled.json.subagent.status).toBe("done");
      const retried = await daemon.request("POST", `/v1/sessions/${sessionId}/agents/${started.json.subagent.id}/retry`, {});
      expect(retried.status).toBe(200);
      expect(retried.json.subagent.id).not.toBe(started.json.subagent.id);
      await sse.waitForEvent("run.completed", (event) => event.runId === retried.json.runId, 12000);
      await pollIdle("retried subagent idle");
      const missing = await daemon.request("GET", `/v1/sessions/${sessionId}/agents/sub_missing`);
      expect(missing.status).toBe(404);
      expect(missing.json.error.code).toBe("subagent_not_found");
      const empty = await daemon.request("POST", `/v1/sessions/${sessionId}/agents`, { task: "   " });
      expect(empty.status).toBe(400);
    } finally {
      await sse.close();
    }
  }, 30000);

  test("tool calls run over HTTP when auto-approved and cancel returns ok", async () => {
    const daemon = await startTestDaemon();
    const created = await daemon.request("POST", "/v1/sessions", { workspace: daemon.workspace, title: "Tool run" });
    const session = created.json;
    const sse = await openSse(daemon);
    try {
      await sse.waitForComment("connected");
      const send = await daemon.request("POST", `/v1/sessions/${session.id}/messages`, {
        text: "create hello.ts",
        autoApprove: true,
      });
      expect(send.status).toBe(200);

      const started = await sse.waitForEvent("tool.started", (event) => event.runId === send.json.runId, 8000);
      expect(started.name).toBe("write");
      expect(JSON.parse(started.arguments).path).toBe("hello.ts");

      const completed = await sse.waitForEvent("tool.completed", (event) => event.runId === send.json.runId, 8000);
      expect(completed.name).toBe("write");
      expect(completed.isError).toBe(false);
      expect(completed.result).toContain("hello.ts");

      const done = await sse.waitForEvent("run.completed", (event) => event.runId === send.json.runId, 15000);
      expect(done.status).toBe("completed");

      const cancel = await daemon.request("POST", `/v1/sessions/${session.id}/cancel`, {});
      expect(cancel.status).toBe(200);
      expect(cancel.json).toEqual({ ok: true });
    } finally {
      await sse.close();
    }

    const file = path.join(daemon.workspace, "hello.ts");
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toContain("export function greet");

    const final = await daemon.request("GET", `/v1/sessions/${session.id}`);
    expect(final.json.status).toBe("idle");
    expect(final.json.messages.map((message: any) => message.role)).toEqual(["user", "assistant", "tool", "assistant"]);
    expect(final.json.checkpoints.length).toBe(1);
  }, 20000);

  test("returns structured errors for invalid ids, malformed encoding, and unknown routes", async () => {
    const daemon = await startTestDaemon();
    const missing = await daemon.request("GET", "/v1/sessions/ses_missing");
    expect(missing.status).toBe(404);
    expect(missing.json.error.code).toBe("session_not_found");
    expect(missing.json.error.message).toContain("ses_missing");

    const missingMessage = await daemon.request("POST", "/v1/sessions/ses_missing/messages", { text: "hi" });
    expect(missingMessage.status).toBe(404);
    expect(missingMessage.json.error.code).toBe("session_not_found");

    const invalidBody = await daemon.request("POST", "/v1/sessions/ses_missing/messages", { text: "" });
    expect(invalidBody.status).toBe(400);
    expect(invalidBody.json.error.code).toBe("validation_error");

    const encodedSpace = await daemon.request("GET", "/v1/sessions/ses%20missing");
    expect(encodedSpace.status).toBe(404);
    expect(encodedSpace.json.error.code).toBe("session_not_found");
    expect(encodedSpace.json.error.message).toContain("ses missing");

    const malformed = await daemon.request("GET", "/v1/sessions/%E0%A4%A");
    expect(malformed.status).toBe(400);
    expect(malformed.json.error.code).toBe("invalid_url");
    expect(typeof malformed.json.error.message).toBe("string");

    const unknown = await daemon.request("GET", "/v1/does-not-exist");
    expect(unknown.status).toBe(404);
    expect(unknown.json.error.code).toBe("not_found");
    expect(typeof unknown.json.error.message).toBe("string");

    const unknownNoAuth = await daemon.request("GET", "/v1/does-not-exist", undefined, { token: null });
    expect(unknownNoAuth.status).toBe(401);
    expect(unknownNoAuth.json.error.code).toBe("unauthorized");

    const rootUnknown = await daemon.request("GET", "/nope", undefined, { token: null });
    expect(rootUnknown.status).toBe(404);
    expect(rootUnknown.json.error.code).toBe("not_found");

    const wrongMethod = await daemon.request("PUT", "/v1/sessions", {});
    expect(wrongMethod.status).toBe(404);
    expect(wrongMethod.json.error.code).toBe("not_found");

    const trailingSlash = await daemon.request("GET", "/v1/sessions/");
    expect(trailingSlash.status).toBe(200);
    expect(Array.isArray(trailingSlash.json.sessions)).toBe(true);

    const malformedJson = await daemon.request("POST", "/v1/sessions", undefined, { rawBody: "{oops" });
    expect(malformedJson.status).toBe(400);
    expect(malformedJson.json).toEqual({ error: { message: "Invalid JSON", code: "invalid_json" } });

    const emptyBody = await daemon.request("POST", "/v1/sessions", undefined, { rawBody: "" });
    expect(emptyBody.status).toBe(201);
    expect(emptyBody.json.workspace).toBeTruthy();

    const deleted = await daemon.request("DELETE", `/v1/sessions/${emptyBody.json.id}`);
    expect(deleted.status).toBe(200);
    expect(deleted.json).toEqual({ ok: true });
    const deletedAgain = await daemon.request("DELETE", `/v1/sessions/${emptyBody.json.id}`);
    expect(deletedAgain.status).toBe(404);
    expect(deletedAgain.json.error.code).toBe("session_not_found");
  }, 15000);
});

describe("SSE transport", () => {
  test("requires auth, accepts a query token, sends headers, and pings", async () => {
    const daemon = await startTestDaemon({ heartbeatMs: 40 });
    const noAuth = await daemon.request("GET", "/v1/events", undefined, { token: null });
    expect(noAuth.status).toBe(401);
    expect(noAuth.json).toEqual({ error: { message: "Unauthorized", code: "unauthorized" } });

    const wrongHeader = await daemon.request("GET", "/v1/events", undefined, { token: "nope" });
    expect(wrongHeader.status).toBe(401);

    const wrongQuery = await fetch(`${daemon.handle.baseUrl}/v1/events?token=nope`);
    expect(wrongQuery.status).toBe(401);
    expect(wrongQuery.headers.get("content-type")).toContain("application/json");
    await wrongQuery.text();

    const headerWins = await fetch(
      `${daemon.handle.baseUrl}/v1/events?token=${encodeURIComponent(daemon.handle.token)}`,
      { headers: { Authorization: "Bearer wrong-token" } },
    );
    expect(headerWins.status).toBe(401);
    await headerWins.text();

    const sse = await openSse(daemon, {
      token: null,
      query: `token=${encodeURIComponent(daemon.handle.token)}`,
      headers: { Origin: "tauri://localhost" },
    });
    try {
      expect(sse.response.status).toBe(200);
      expect(sse.response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
      expect(sse.response.headers.get("cache-control")).toBe("no-cache, no-transform");
      expect(sse.response.headers.get("x-accel-buffering")).toBe("no");
      expect(sse.response.headers.get("access-control-allow-origin")).toBe("tauri://localhost");

      await sse.waitForComment("connected");
      await sse.waitForComment("ping", 2000);

      const created = await daemon.request("POST", "/v1/sessions", { workspace: daemon.workspace });
      const event = await sse.waitForEvent("session.created", (item) => item.session.id === created.json.id, 5000);
      expect(event.session.title).toBe("New session");
      expect(event.sessionId).toBe(created.json.id);
      expect(sse.ids[0]).toBe(String(event.seq));
      expect(sse.comments.filter((comment) => comment === "ping").length).toBeGreaterThan(0);
    } finally {
      await sse.close();
    }
  }, 15000);

  test("closes active SSE streams and the engine when the daemon closes", async () => {
    const daemon = await startTestDaemon();
    const sse = await openSse(daemon);
    await sse.waitForComment("connected");
    await daemon.handle.close();
    await daemon.handle.close();
    await waitFor(() => sse.closed, 5000, "SSE stream to close after daemon close");
    expect(() => daemon.handle.engine.getConfig()).toThrow();
    await sse.close();
  }, 15000);
});

describe("approvals", () => {
  test("streams approval requests and resolves decisions over HTTP", async () => {
    const daemon = await startTestDaemon();
    const config = await daemon.request("PATCH", "/v1/config", {
      permissions: { write: "ask", edit: "ask", bash: "ask" },
    });
    expect(config.status).toBe(200);
    const created = await daemon.request("POST", "/v1/sessions", { workspace: daemon.workspace, title: "Approval flow" });
    const session = created.json;
    const ask = await daemon.request("PATCH", `/v1/sessions/${session.id}`, { access: "ask" });
    expect(ask.status).toBe(200);
    const sse = await openSse(daemon);
    let allowed = false;
    try {
      await sse.waitForComment("connected");
      const send = await daemon.request("POST", `/v1/sessions/${session.id}/messages`, {
        text: "create approved.txt",
        autoApprove: false,
      });
      expect(send.status).toBe(200);

      const requested = await sse.waitForEvent("approval.requested", (event) => event.sessionId === session.id, 8000);
      expect(requested.approval.id).toMatch(/^apr_/);
      expect(requested.approval.toolName).toBe("write");
      expect(requested.approval.summary).toContain("approved.txt");
      expect(JSON.parse(requested.approval.arguments).path).toBe("approved.txt");
      expect(existsSync(path.join(daemon.workspace, "approved.txt"))).toBe(false);

      const waiting = await daemon.request("GET", `/v1/sessions/${session.id}`);
      expect(waiting.json.status).toBe("waiting");

      const unauth = await daemon.request(
        "POST",
        `/v1/approvals/${requested.approval.id}`,
        { decision: "allow_once" },
        { token: null },
      );
      expect(unauth.status).toBe(401);

      const invalid = await daemon.request("POST", `/v1/approvals/${requested.approval.id}`, { decision: "maybe" });
      expect(invalid.status).toBe(400);
      expect(invalid.json.error.code).toBe("validation_error");

      const resolved = await daemon.request("POST", `/v1/approvals/${requested.approval.id}`, { decision: "allow_once" });
      expect(resolved.status).toBe(200);
      expect(resolved.json).toEqual({ ok: true });
      allowed = true;

      const resolvedEvent = await sse.waitForEvent(
        "approval.resolved",
        (event) => event.approvalId === requested.approval.id,
        5000,
      );
      expect(resolvedEvent.decision).toBe("allow_once");

      const toolCompleted = await sse.waitForEvent("tool.completed", (event) => event.runId === send.json.runId, 8000);
      expect(toolCompleted.name).toBe("write");
      expect(toolCompleted.isError).toBe(false);

      const done = await sse.waitForEvent("run.completed", (event) => event.runId === send.json.runId, 15000);
      expect(done.status).toBe("completed");

      const again = await daemon.request("POST", `/v1/approvals/${requested.approval.id}`, { decision: "allow_once" });
      expect(again.status).toBe(404);
      expect(again.json.error.code).toBe("approval_not_found");

      const deniedSend = await daemon.request("POST", `/v1/sessions/${session.id}/messages`, {
        text: "create denied.txt",
        autoApprove: false,
      });
      const deniedRequest = await sse.waitForEvent(
        "approval.requested",
        (event) => event.runId === deniedSend.json.runId,
        8000,
      );
      const denied = await daemon.request("POST", `/v1/approvals/${deniedRequest.approval.id}`, { decision: "deny" });
      expect(denied.status).toBe(200);
      const deniedTool = await sse.waitForEvent("tool.completed", (event) => event.runId === deniedSend.json.runId, 8000);
      expect(deniedTool.isError).toBe(true);
      const deniedDone = await sse.waitForEvent("run.completed", (event) => event.runId === deniedSend.json.runId, 15000);
      expect(deniedDone.status).toBe("completed");
      expect(existsSync(path.join(daemon.workspace, "denied.txt"))).toBe(false);
    } finally {
      await sse.close();
    }
    expect(allowed).toBe(true);
    const file = path.join(daemon.workspace, "approved.txt");
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toContain("UncensoredCode Demo");
  }, 30000);
});

describe("plan, compaction, undo and redo", () => {
  test("presents a plan, then builds from the next message and supports history endpoints", async () => {
    const daemon = await startTestDaemon({ git: true, files: { "README.md": "# Repo\n" } });
    const config = await daemon.request("PATCH", "/v1/config", { permissions: { write: "allow" } });
    expect(config.status).toBe(200);
    const created = await daemon.request("POST", "/v1/sessions", { workspace: daemon.workspace, title: "Plan session" });
    const session = created.json;
    const sse = await openSse(daemon);
    try {
      await sse.waitForComment("connected");
      const planRun = await daemon.request("POST", `/v1/sessions/${session.id}/messages`, {
        text: "Add a greeting helper in hello.ts",
        mode: "plan",
      });
      expect(planRun.status).toBe(200);

      const planEvent = await sse.waitForEvent("plan.updated", (event) => event.sessionId === session.id, 15000);
      expect(planEvent.plan.tasks).toHaveLength(3);
      expect(planEvent.plan.tasks.map((task) => task.id)).toEqual(["t1", "t2", "t3"]);
      expect("approved" in planEvent.plan).toBe(false);

      const planDone = await sse.waitForEvent("run.completed", (event) => event.runId === planRun.json.runId, 15000);
      expect(planDone.status).toBe("completed");

      const planned = await daemon.request("GET", `/v1/sessions/${session.id}`);
      expect(planned.json.status).toBe("idle");
      expect(planned.json.mode).toBe("plan");
      expect(planned.json.plan.goal).toContain("greeting helper");
      expect(existsSync(path.join(daemon.workspace, "hello.ts"))).toBe(false);

      const removedApproval = await daemon.request("POST", `/v1/sessions/${session.id}/plan/approve`, { approved: true });
      expect(removedApproval.status).toBe(404);

      const buildRun = await daemon.request("POST", `/v1/sessions/${session.id}/messages`, {
        text: "Implement the current plan and create hello.ts with a greeting helper",
        mode: "build",
      });
      expect(buildRun.status).toBe(200);
      const execDone = await sse.waitForEvent("run.completed", (event) => event.runId === buildRun.json.runId, 20000);
      expect(execDone.status).toBe("completed");

      const after = await daemon.request("GET", `/v1/sessions/${session.id}`);
      expect(after.json.status).toBe("idle");
      expect(after.json.mode).toBe("build");
      expect(after.json.plan.goal).toContain("greeting helper");
      expect(existsSync(path.join(daemon.workspace, "hello.ts"))).toBe(true);
      expect(after.json.messages.length).toBeGreaterThanOrEqual(7);

      const undone = await daemon.request("POST", `/v1/sessions/${session.id}/undo`, {});
      expect(undone.status).toBe(200);
      expect(undone.json.restored).toBe(true);
      expect(undone.json.session.messages.length).toBeLessThan(after.json.messages.length);
      expect(existsSync(path.join(daemon.workspace, "hello.ts"))).toBe(false);

      const redone = await daemon.request("POST", `/v1/sessions/${session.id}/redo`, {});
      expect(redone.status).toBe(200);
      expect(redone.json.restored).toBe(true);
      expect(redone.json.session.messages.length).toBe(after.json.messages.length);
      expect(existsSync(path.join(daemon.workspace, "hello.ts"))).toBe(true);

      const compacted = await daemon.request("POST", `/v1/sessions/${session.id}/compact`, {
        instructions: "Focus on files and tests",
      });
      expect(compacted.status).toBe(200);
      expect(compacted.json.compaction.reason).toBe("manual");
      expect(compacted.json.compaction.removedMessageCount).toBeGreaterThan(0);
      expect(compacted.json.compaction.beforeTokens).toBeGreaterThan(0);
      expect(compacted.json.compaction.summary).toBeDefined();
      expect(compacted.json.session.compactions).toHaveLength(1);
      expect(compacted.json.session.id).toBe(session.id);

      const compactionEvent = await sse.waitForEvent(
        "compaction.completed",
        (event) => event.sessionId === session.id,
        5000,
      );
      expect(compactionEvent.compaction.id).toBe(compacted.json.compaction.id);
      expect(sse.events.some((event) => event.type === "compaction.started" && event.sessionId === session.id)).toBe(true);

      const cancel = await daemon.request("POST", `/v1/sessions/${session.id}/cancel`, {});
      expect(cancel.status).toBe(200);
      expect(cancel.json).toEqual({ ok: true });
    } finally {
      await sse.close();
    }
  }, 30000);

  test("plan mode never waits for approval and the old approval route is gone", async () => {
    const daemon = await startTestDaemon();
    const created = await daemon.request("POST", "/v1/sessions", { workspace: daemon.workspace });
    const session = created.json;
    const sse = await openSse(daemon);
    try {
      await sse.waitForComment("connected");
      const planRun = await daemon.request("POST", `/v1/sessions/${session.id}/messages`, {
        text: "Plan a greeting module",
        mode: "plan",
      });
      await sse.waitForEvent("run.completed", (event) => event.runId === planRun.json.runId, 15000);
      const planned = await daemon.request("GET", `/v1/sessions/${session.id}`);
      expect(planned.json.mode).toBe("plan");
      expect(planned.json.status).toBe("idle");
      expect(planned.json.plan.goal).toContain("greeting");
      expect(sse.events.some((event) => event.type === "session.updated" && event.sessionId === session.id && event.session.status === "waiting")).toBe(false);
    } finally {
      await sse.close();
    }

    for (const body of [{ approved: true }, { approved: false, feedback: "change" }, { approved: "yes" }]) {
      const removed = await daemon.request("POST", `/v1/sessions/${session.id}/plan/approve`, body);
      expect(removed.status).toBe(404);
    }

    const noPlan = await daemon.request("POST", `/v1/sessions/${session.id}/compact`, {});
    expect(noPlan.status).toBe(400);
    expect(noPlan.json.error.code).toBe("nothing_to_compact");

    const noPlanSession = await daemon.request("POST", "/v1/sessions", { workspace: daemon.workspace });
    const next = await daemon.request("POST", `/v1/sessions/${noPlanSession.json.id}/messages`, { text: "hello", mode: "build" });
    expect(next.status).toBe(200);
  }, 20000);
});

describe("swarm", () => {
  test("runs a swarm over HTTP in a git workspace and streams swarm.updated events", async () => {
    const daemon = await startTestDaemon({ git: true, files: { "README.md": "# Repo\n" } });
    const created = await daemon.request("POST", "/v1/sessions", { workspace: daemon.workspace });
    const session = created.json;
    const sse = await openSse(daemon);
    try {
      await sse.waitForComment("connected");
      const invalid = await daemon.request("POST", `/v1/sessions/${session.id}/swarm`, { goal: "", concurrency: 99 });
      expect(invalid.status).toBe(400);
      expect(invalid.json.error.code).toBe("validation_error");

      const swarm = await daemon.request("POST", `/v1/sessions/${session.id}/swarm`, {
        goal: "Build a hello module with tests",
        concurrency: 2,
      });
      expect(swarm.status).toBe(200);
      expect(swarm.json.sessionId).toBe(session.id);
      expect(swarm.json.runId).toMatch(/^run_/);

      const done = await sse.waitForEvent("run.completed", (event) => event.runId === swarm.json.runId, 30000);
      expect(done.status).toBe("completed");

      const updates = sse.events.filter(
        (event): event is Extract<UncensoredCodeEvent, { type: "swarm.updated" }> =>
          event.type === "swarm.updated" && event.sessionId === session.id,
      );
      expect(updates.length).toBeGreaterThan(3);
      const statuses = updates.map((event) => event.swarm.status);
      expect(statuses).toContain("planning");
      expect(statuses).toContain("running");
      expect(statuses).toContain("integrating");
      expect(statuses[statuses.length - 1]).toBe("done");
      expect(updates.some((event) => event.swarm.workers.some((worker) => worker.status === "done"))).toBe(true);

      const summary = sse.events.find(
        (event): event is Extract<UncensoredCodeEvent, { type: "message.completed" }> =>
          event.type === "message.completed" && event.runId === swarm.json.runId,
      );
      expect(summary).toBeDefined();
      expect(summary?.message.content).toContain("Swarm complete");
    } finally {
      await sse.close();
    }

    expect(existsSync(path.join(daemon.workspace, "hello.ts"))).toBe(true);
    expect(existsSync(path.join(daemon.workspace, "hello.test.ts"))).toBe(true);
    expect(readFileSync(path.join(daemon.workspace, "hello.ts"), "utf8")).toContain("export function greet");

    const final = await daemon.request("GET", `/v1/sessions/${session.id}`);
    expect(final.json.status).toBe("idle");
    expect(final.json.mode).toBe("swarm");
    expect(final.json.swarm.status).toBe("done");
    expect(final.json.swarm.workers).toHaveLength(2);
    expect(final.json.swarm.workers.every((worker: any) => worker.status === "done")).toBe(true);
    expect(final.json.messages).toHaveLength(2);
    expect(final.json.messages[1].content).toContain("Swarm complete");
  }, 40000);
});

describe("lifecycle", () => {
  test("does not close an externally supplied engine", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "uncensoredcode-daemon-external-"));
    const home = path.join(root, "home");
    const engine = new UncensoredCodeEngine({ homeDir: home, secretStore: new MemorySecretStore() });
    await engine.init();
    const handle = await createDaemon({ engine, token: "external-token" });
    try {
      expect(handle.token).toBe("external-token");
      expect(handle.port).toBeGreaterThan(0);
      expect(handle.baseUrl).toBe(`http://127.0.0.1:${handle.port}`);
      const health = await fetch(`${handle.baseUrl}/health`);
      expect(health.status).toBe(200);
      const body: any = await health.json();
      expect(body.home).toBe(path.resolve(home));
      const unauthUpdate = await fetch(`${handle.baseUrl}/v1/update/check`);
      expect(unauthUpdate.status).toBe(401);
      const authUpdate = await fetch(`${handle.baseUrl}/v1/update/check`, {
        headers: { Authorization: "Bearer external-token" },
      });
      expect(authUpdate.status).toBe(200);
      const updateBody: any = await authUpdate.json();
      expect(typeof updateBody.currentVersion).toBe("string");
      expect(typeof updateBody.available).toBe("boolean");
      expect(Array.isArray(updateBody.assets)).toBe(true);
      await handle.close();
      await handle.close();
      expect(engine.getConfig().home).toBe(path.resolve(home));
      expect(() => handle.engine.getConfig()).not.toThrow();
    } finally {
      await engine.close();
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
