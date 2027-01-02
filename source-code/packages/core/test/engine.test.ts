import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { DEFAULT_CONFIG, UNCENSOREDCODE_VERSION, type ProviderConfig, type UncensoredCodeEvent } from "@uncensoredcode/protocol";
import { UncensoredCodeEngine, type CreateProviderInput, type StepLimits } from "../src";
import { forceRemoveDir } from "../src/checkpoints";
import { normalizeSessionRecord } from "../src/store";
import {
  MemorySecretStore,
  addFakeProvider,
  createFakeAdapter,
  eventsOfType,
  setupEngine,
  waitFor,
  waitForEventType,
  type FakeAdapter,
  type FakeAdapterOptions,
} from "./helpers";

setDefaultTimeout(20000);

function fakeConfig(id: string): ProviderConfig {
  return {
    id,
    name: "Fake Provider",
    kind: "openai-compatible",
    preset: "custom",
    baseUrl: "http://fake.local/v1",
    models: ["fake-model"],
    defaultModel: "fake-model",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

async function setupFake(options: FakeAdapterOptions, id = "fake", stepLimits?: Partial<StepLimits>) {
  const adapters = new Map<string, FakeAdapter>();
  adapters.set(id, createFakeAdapter(fakeConfig(id), options));
  const context = await setupEngine({
    providerFactory: (config) => adapters.get(config.id) ?? createFakeAdapter(config, { steps: [] }),
    ...(stepLimits ? { stepLimits } : {}),
  });
  await addFakeProvider(context.engine, "Fake Provider", { id });
  return { ...context, adapters, adapter: adapters.get(id)! };
}

describe("engine init, config, and providers", () => {
  test("initializes a fresh home with defaults and no seeded provider", async () => {
    const ctx = await setupEngine({ seedMock: false });
    try {
      const config = ctx.engine.getConfig();
      expect(config.version).toBe(UNCENSOREDCODE_VERSION);
      expect(config.home).toBe(ctx.home);
      expect(config.config.permissions).toEqual(DEFAULT_CONFIG.permissions);
      expect(config.config.compaction).toEqual(DEFAULT_CONFIG.compaction);
      expect(config.config.swarmConcurrency).toBe(3);
      expect("maxSteps" in config.config).toBe(false);
      expect(ctx.engine.listSessions()).toEqual([]);
      expect(ctx.engine.listProviders()).toEqual([]);
      expect(JSON.parse(readFileSync(path.join(ctx.home, "providers.json"), "utf8"))).toEqual([]);
      expect(existsSync(path.join(ctx.home, "config.json"))).toBe(false);
      await expect(ctx.engine.testProvider("demo")).rejects.toMatchObject({ code: "provider_not_found", status: 404 });
      await expect(ctx.engine.createSession({ workspace: ctx.workspace })).rejects.toMatchObject({ code: "no_providers", status: 400 });
    } finally {
      await ctx.cleanup();
    }
  });

  test("removes a legacy auto-seeded demo provider when loading an existing home", async () => {
    const ctx = await setupEngine({ seedMock: false });
    try {
      const legacy = {
        id: "demo",
        name: "UncensoredCode Demo",
        kind: "mock",
        preset: "mock",
        baseUrl: "mock://demo",
        models: ["uncensoredcode-demo"],
        defaultModel: "uncensoredcode-demo",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      };
      writeFileSync(path.join(ctx.home, "providers.json"), JSON.stringify([legacy], null, 2), "utf8");
      const { UncensoredCodeEngine } = await import("../src");
      const reloaded = new UncensoredCodeEngine({ homeDir: ctx.home, secretStore: new MemorySecretStore() });
      await reloaded.init();
      try {
        expect(reloaded.listProviders()).toEqual([]);
        expect(JSON.parse(readFileSync(path.join(ctx.home, "providers.json"), "utf8"))).toEqual([]);
      } finally {
        await reloaded.close();
      }
    } finally {
      await ctx.cleanup();
    }
  });

  test("keeps API keys out of providers.json and the summary shape", async () => {
    const ctx = await setupEngine();
    try {
      const created = await ctx.engine.createProvider({
        name: "My UncensoredTokens",
        kind: "uncensoredtokens",
        apiKey: "ut_live_super_secret",
        models: ["acme/alpha:tee"],
        defaultModel: "acme/alpha:tee",
      });
      expect(created.id).toBe("my-uncensoredtokens");
      expect(created.hasApiKey).toBe(true);
      expect(created.preset).toBe("uncensoredtokens");
      expect(created.baseUrl).toBe("https://uncensoredtokens.com/api/v1");
      expect("apiKey" in (created as unknown as Record<string, unknown>)).toBe(false);
      expect(JSON.stringify(ctx.engine.listProviders())).not.toContain("ut_live_super_secret");
      const providersJson = readFileSync(path.join(ctx.home, "providers.json"), "utf8");
      expect(providersJson).not.toContain("ut_live_super_secret");
      expect(providersJson).not.toContain("apiKey");
      expect(ctx.secrets.values.get(created.id)).toBe("ut_live_super_secret");

      const updatedKey = await ctx.engine.updateProvider(created.id, { apiKey: "ut_live_rotated" });
      expect(updatedKey.hasApiKey).toBe(true);
      expect(ctx.secrets.values.get(created.id)).toBe("ut_live_rotated");
      const renamed = await ctx.engine.updateProvider(created.id, { name: "Renamed", defaultModel: "other/model", models: ["other/model", "other/model"] });
      expect(renamed.name).toBe("Renamed");
      expect(renamed.defaultModel).toBe("other/model");
      expect(renamed.models).toEqual(["other/model"]);
      const removed = await ctx.engine.updateProvider(created.id, { removeApiKey: true });
      expect(removed.hasApiKey).toBe(false);
      expect(ctx.secrets.values.has(created.id)).toBe(false);
      const kept = await ctx.engine.updateProvider(created.id, { apiKey: "" });
      expect(kept.hasApiKey).toBe(false);

      await ctx.engine.deleteProvider(created.id);
      expect(ctx.engine.listProviders().map((p) => p.id)).toEqual(["demo"]);
      await expect(ctx.engine.deleteProvider(created.id)).rejects.toMatchObject({ code: "provider_not_found" });
    } finally {
      await ctx.cleanup();
    }
  });

  test("validates provider input and rejects duplicate ids", async () => {
    const ctx = await setupEngine();
    try {
      await expect(ctx.engine.createProvider({ id: "demo" } as CreateProviderInput)).rejects.toMatchObject({ code: "provider_exists", status: 409 });
      await expect(ctx.engine.createProvider({ id: "Bad Id!" } as CreateProviderInput)).rejects.toMatchObject({ code: "validation_error", status: 400 });
      const presetBased = await ctx.engine.createProvider({ preset: "ollama" });
      expect(presetBased.kind).toBe("openai-compatible");
      expect(presetBased.baseUrl).toBe("http://127.0.0.1:11434/v1");
      expect(presetBased.name).toBe("Ollama");
      const second = await ctx.engine.createProvider({ preset: "ollama" });
      expect(second.id).toBe("ollama-2");
      const mock2 = await ctx.engine.createProvider({ kind: "mock" });
      expect(mock2.id).toBe("demo-2");
      expect(mock2.defaultModel).toBe("uncensoredcode-demo");
      const custom = await ctx.engine.createProvider({ name: "My Server", baseUrl: "http://localhost:9000/v1/", apiKey: "local-key" });
      expect(custom.kind).toBe("openai-compatible");
      expect(custom.baseUrl).toBe("http://localhost:9000/v1");
      expect(custom.hasApiKey).toBe(true);
      expect(ctx.engine.listProviders().every((p) => !("apiKey" in (p as unknown as Record<string, unknown>)))).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  });

  test("updates and persists config", async () => {
    const ctx = await setupEngine();
    try {
      const updated = ctx.engine.updateConfig({
        defaultProviderId: "demo",
        defaultModelId: "uncensoredcode-demo",
        permissions: { write: "allow", bash: "deny" },
        compaction: { threshold: 0.6, reservedOutputTokens: 1024 },
        swarmConcurrency: 2,
      });
      expect(updated.permissions).toEqual({ ...DEFAULT_CONFIG.permissions, write: "allow", bash: "deny" });
      expect(updated.compaction).toEqual({ enabled: true, threshold: 0.6, reservedOutputTokens: 1024 });
      expect(updated.swarmConcurrency).toBe(2);
      expect("maxSteps" in updated).toBe(false);
      expect(updated.defaultProviderId).toBe("demo");
      expect(ctx.engine.getConfig().config.swarmConcurrency).toBe(2);
      expect(() => ctx.engine.updateConfig({ compaction: { threshold: 0.99 } })).toThrow("Invalid config");
      const stored = JSON.parse(readFileSync(path.join(ctx.home, "config.json"), "utf8")) as Record<string, unknown>;
      expect(stored.swarmConcurrency).toBe(2);
      expect("maxSteps" in stored).toBe(false);
    } finally {
      await ctx.cleanup();
    }
  });

  test("testProvider and listProviderModels delegate to the adapter", async () => {
    const ctx = await setupFake({ steps: [{ text: "unused" }], contextWindow: 4096 });
    try {
      const tested = await ctx.engine.testProvider("fake");
      expect(tested.ok).toBe(true);
      expect(tested.message).toBe("fake provider ok");
      const models = await ctx.engine.listProviderModels("fake");
      expect(models.source).toBe("api");
      expect(models.models[0].contextWindow).toBe(4096);
    } finally {
      await ctx.cleanup();
    }
  });
});

describe("engine sessions and agent loop", () => {
  test("creates, updates, lists, and deletes sessions", async () => {
    const ctx = await setupEngine();
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, title: "First session" });
      expect(session.providerId).toBe("demo");
      expect(session.modelId).toBe("uncensoredcode-demo");
      expect(session.workspace).toBe(ctx.workspace);
      expect(session.title).toBe("First session");
      expect(session.mode).toBe("build");
      expect(session.status).toBe("idle");
      expect(session.messages).toEqual([]);
      expect(session.checkpoints).toEqual([]);
      expect(session.compactions).toEqual([]);
      expect(session.undoneCount).toBe(0);
      expect(session.usage).toEqual({ inputTokens: 0, outputTokens: 0, totalTokens: 0 });
      expect(ctx.engine.listSessions().map((s) => s.id)).toEqual([session.id]);
      expect(existsSync(ctx.workspace)).toBe(true);

      const updated = await ctx.engine.updateSession(session.id, { title: "Renamed", mode: "plan", pinnedFacts: ["Use Bun", "Use Bun", "No new deps"] });
      expect(updated.title).toBe("Renamed");
      expect(updated.mode).toBe("plan");
      expect(updated.pinnedFacts).toEqual(["Use Bun", "No new deps"]);
      expect(ctx.engine.getSession(session.id).pinnedFacts).toEqual(["Use Bun", "No new deps"]);
      await expect(ctx.engine.updateSession(session.id, { providerId: "nope" })).rejects.toMatchObject({ code: "provider_not_found" });
      expect(() => ctx.engine.getSession("missing")).toThrow("Session not found");
      try {
        ctx.engine.getSession("missing");
      } catch (err) {
        expect(err).toMatchObject({ code: "session_not_found", status: 404 });
      }
      await expect(ctx.engine.createSession({ providerId: "nope", workspace: ctx.workspace })).rejects.toMatchObject({ code: "provider_not_found" });

      await ctx.engine.deleteSession(session.id);
      expect(ctx.engine.listSessions()).toEqual([]);
      expect(() => ctx.engine.getSession(session.id)).toThrow("Session not found");
      const deleted = eventsOfType(ctx.events, "session.deleted");
      expect(deleted.length).toBe(1);
      expect(deleted[0].sessionId).toBe(session.id);
      const created = eventsOfType(ctx.events, "session.created");
      expect(created.length).toBe(1);
      expect(eventsOfType(ctx.events, "session.updated").length).toBe(1);
    } finally {
      await ctx.cleanup();
    }
  });

  test("createSession throws when no providers exist", async () => {
    const ctx = await setupEngine();
    try {
      await ctx.engine.deleteProvider("demo");
      await expect(ctx.engine.createSession({ workspace: ctx.workspace })).rejects.toMatchObject({ code: "no_providers" });
    } finally {
      await ctx.cleanup();
    }
  });

  test("runs the mock provider end to end: writes a file, streams events, updates usage", async () => {
    const ctx = await setupEngine();
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace });
      const response = await ctx.engine.sendMessage(session.id, { text: "Create hello.ts with a greet function", autoApprove: true });
      expect(response.sessionId).toBe(session.id);
      expect(response.runId).toMatch(/^run_/);
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(final.title).toBe("Create hello.ts with a greet function");
      expect(final.mode).toBe("build");
      const helloPath = path.join(ctx.workspace, "hello.ts");
      expect(existsSync(helloPath)).toBe(true);
      const content = readFileSync(helloPath, "utf8");
      expect(content).toContain("export function greet");
      expect(final.messages.map((m) => m.role)).toEqual(["user", "assistant", "tool", "assistant"]);
      const firstAssistant = final.messages[1];
      expect(firstAssistant.toolCalls?.length).toBe(1);
      expect(firstAssistant.toolCalls?.[0].name).toBe("write");
      expect(JSON.parse(firstAssistant.toolCalls?.[0].arguments ?? "{}").path).toBe("hello.ts");
      expect(firstAssistant.reasoning).toBeTruthy();
      expect(firstAssistant.model).toBe("uncensoredcode-demo");
      expect(firstAssistant.usage?.totalTokens ?? 0).toBeGreaterThan(0);
      expect(firstAssistant.providerMeta?.provider).toBe("uncensoredcode-demo");
      const toolMessage = final.messages[2];
      expect(toolMessage.toolName).toBe("write");
      expect(toolMessage.toolCallId).toBe(firstAssistant.toolCalls?.[0].id);
      expect(toolMessage.isError).toBeUndefined();
      expect(toolMessage.content).toContain("hello.ts");
      const finalAssistant = final.messages[3];
      expect(finalAssistant.content).toContain("hello.ts");
      expect(finalAssistant.toolCalls).toBeUndefined();
      expect(final.usage.totalTokens).toBeGreaterThan(0);
      expect(final.usage.inputTokens).toBeGreaterThan(0);
      expect(final.usage.outputTokens).toBeGreaterThan(0);
      expect(final.usage.costUsd).toBeUndefined();
      expect(final.checkpoints.length).toBe(1);
      expect(final.checkpoints[0].beforeSha).toBeTruthy();
      expect(final.checkpoints[0].afterSha).toBeTruthy();
      expect(final.checkpoints[0].afterSha).not.toBe(final.checkpoints[0].beforeSha);
      expect(final.checkpoints[0].messageIndex).toBe(0);
      expect(final.checkpoints[0].runId).toBe(response.runId);

      const runStarted = eventsOfType(ctx.events, "run.started");
      expect(runStarted.length).toBe(1);
      expect(runStarted[0].mode).toBe("build");
      expect(runStarted[0].runId).toBe(response.runId);
      expect(runStarted[0].sessionId).toBe(session.id);
      const started = eventsOfType(ctx.events, "message.started");
      expect(started.length).toBe(2);
      const deltas = eventsOfType(ctx.events, "message.delta");
      expect(deltas.length).toBeGreaterThan(3);
      expect(deltas.every((e) => e.messageId === started[1].messageId)).toBe(true);
      expect(deltas.map((e) => e.delta).join("")).toBe(finalAssistant.content);
      expect(eventsOfType(ctx.events, "reasoning.delta").length).toBeGreaterThan(0);
      const toolStarted = eventsOfType(ctx.events, "tool.started");
      expect(toolStarted.length).toBe(1);
      expect(toolStarted[0].name).toBe("write");
      expect(toolStarted[0].summary).toContain("Write hello.ts");
      const toolCompleted = eventsOfType(ctx.events, "tool.completed");
      expect(toolCompleted.length).toBe(1);
      expect(toolCompleted[0].isError).toBe(false);
      expect(eventsOfType(ctx.events, "message.completed").length).toBe(2);
      expect(eventsOfType(ctx.events, "usage.updated").length).toBeGreaterThanOrEqual(2);
      const completed = eventsOfType(ctx.events, "run.completed");
      expect(completed.length).toBe(1);
      expect(completed[0].status).toBe("completed");
      expect(completed[0].runId).toBe(response.runId);
      expect(eventsOfType(ctx.events, "approval.requested").length).toBe(0);

      const sessionUpdated = eventsOfType(ctx.events, "session.updated");
      expect(sessionUpdated.some((e) => e.session.status === "running")).toBe(true);
      expect(sessionUpdated.some((e) => e.session.status === "idle" && e.session.messageCount === 4)).toBe(true);
      const seqs = ctx.events.map((e) => e.seq);
      expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
      expect(new Set(seqs).size).toBe(seqs.length);
      expect(ctx.events.every((e) => typeof e.id === "string" && typeof e.ts === "string")).toBe(true);
      expect(ctx.events.filter((e) => e.sessionId === session.id && e.type !== "session.created").every((e) => typeof e.runId === "string")).toBe(true);

      const second = await ctx.engine.sendMessage(session.id, { text: "Now read README.md and explain it", autoApprove: true });
      expect(second.runId).not.toBe(response.runId);
      await ctx.engine.waitForIdle(session.id);
      const afterSecond = ctx.engine.getSession(session.id);
      expect(afterSecond.title).toBe("Create hello.ts with a greet function");
      expect(afterSecond.checkpoints.length).toBe(2);
      expect(afterSecond.messages.filter((m) => m.role === "tool").length).toBe(2);
      const readResult = afterSecond.messages.filter((m) => m.role === "tool")[1];
      expect(readResult.toolName).toBe("read");
      expect(readResult.isError).toBe(true);
      expect(readResult.content).toContain("File not found");
    } finally {
      await ctx.cleanup();
    }
  });

  test("streams reasoning, text, and fragmented tool call arguments from a fake provider", async () => {
    let call = 0;
    const ctx = await setupFake({
      info: { inputPrice: 2, outputPrice: 4 },
      steps: () => {
        call += 1;
        if (call === 1) {
          return {
            reasoning: "Let me think about this carefully.",
            text: "Writing the file now.",
            toolCalls: [{ id: "call_write_1", name: "write", arguments: '{"path":"notes/deep/dir/file.txt","content":"hello from fake"}' }],
            usage: { inputTokens: 1000, outputTokens: 500, totalTokens: 1500 },
            chunkSize: 6,
          };
        }
        return { text: "All done. The file was written.", usage: { inputTokens: 200, outputTokens: 50, totalTokens: 250 } };
      },
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Write a file", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      const target = path.join(ctx.workspace, "notes", "deep", "dir", "file.txt");
      expect(readFileSync(target, "utf8")).toBe("hello from fake");
      expect(final.messages.length).toBe(4);
      expect(final.messages[1].content).toBe("Writing the file now.");
      expect(final.messages[1].reasoning).toBe("Let me think about this carefully.");
      expect(final.messages[1].toolCalls).toEqual([
        { id: "call_write_1", name: "write", arguments: '{"path":"notes/deep/dir/file.txt","content":"hello from fake"}' },
      ]);
      expect(final.messages[1].usage).toEqual({ inputTokens: 1000, outputTokens: 500, totalTokens: 1500, costUsd: 0.004 });
      expect(final.messages[3].usage?.costUsd).toBeCloseTo(0.0006, 10);
      expect(final.usage.inputTokens).toBe(1200);
      expect(final.usage.outputTokens).toBe(550);
      expect(final.usage.totalTokens).toBe(1750);
      expect(final.usage.costUsd).toBeCloseTo(0.0046, 10);
      expect(ctx.adapter.callCount()).toBe(2);
      const secondRequest = ctx.adapter.requests[1];
      expect(secondRequest.messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "tool"]);
      const assistantWire = secondRequest.messages[2];
      expect(assistantWire.toolCalls?.length).toBe(1);
      expect(assistantWire.toolCalls?.[0].arguments).toContain("hello from fake");
      const toolWire = secondRequest.messages[3];
      expect(toolWire.toolCallId).toBe("call_write_1");
      expect(toolWire.toolName).toBe("write");
      expect(toolWire.content).toContain("Wrote 15 bytes to notes/deep/dir/file.txt");
      const systemPrompt = secondRequest.messages[0].content;
      expect(systemPrompt).toContain("Build mode");
      expect(systemPrompt).toContain(ctx.workspace);
      expect(systemPrompt).not.toContain("[UNCENSOREDCODE_PLAN_MODE]");
      expect(secondRequest.tools.map((t) => t.name)).toEqual([
        "read",
        "write",
        "edit",
        "glob",
        "grep",
        "bash",
        "bash_job",
        "web_search",
        "web_fetch",
        "subagent",
        "update_task",
      ]);
      const deltas = eventsOfType(ctx.events, "message.delta").filter((e) => e.messageId === final.messages[1].id);
      expect(deltas.map((d) => d.delta).join("")).toBe("Writing the file now.");
      expect(deltas.length).toBeGreaterThan(1);
      const reasoningDeltas = eventsOfType(ctx.events, "reasoning.delta");
      expect(reasoningDeltas.map((d) => d.delta).join("")).toBe("Let me think about this carefully.");
    } finally {
      await ctx.cleanup();
    }
  });

  test("uses providerMeta billed cost over estimated pricing and always sets totalTokens", async () => {
    const ctx = await setupFake({
      info: { inputPrice: 100, outputPrice: 100 },
      steps: [
        {
          text: "ok",
          usage: { inputTokens: 10, outputTokens: 5, totalTokens: 0 },
          providerMeta: { provider: "ut", billedCostUsd: 0.0123, balanceUsd: 9.5, privacyTier: "tee", generationId: "gen_1" },
        },
      ],
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "hi" });
      await ctx.engine.waitForIdle(session.id);
      const message = ctx.engine.getSession(session.id).messages[1];
      expect(message.usage).toEqual({ inputTokens: 10, outputTokens: 5, totalTokens: 15, costUsd: 0.0123 });
      expect(message.providerMeta?.billedCostUsd).toBe(0.0123);
      expect(message.providerMeta?.generationId).toBe("gen_1");
    } finally {
      await ctx.cleanup();
    }
  });

  test("approval flow: allow_once, deny, and unknown approval errors", async () => {
    const ctx = await setupFake({
      steps: (request) => {
        const last = request.messages[request.messages.length - 1];
        if (last.role === "tool") return { text: `Finished after tool: ${last.content.slice(0, 40)}` };
        const user = request.messages.filter((m) => m.role === "user").pop();
        const target = user?.content.includes("second") ? "second.txt" : "first.txt";
        return { toolCalls: [{ id: `call_${target}`, name: "write", arguments: JSON.stringify({ path: target, content: "data" }) }] };
      },
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.updateSession(session.id, { access: "ask" });

      const firstRun = ctx.engine.sendMessage(session.id, { text: "write first.txt" });
      await waitForEventType(ctx.events, "approval.requested", 1);
      const approval = eventsOfType(ctx.events, "approval.requested")[0].approval;
      expect(approval.toolName).toBe("write");
      expect(approval.toolCallId).toBe("call_first.txt");
      expect(JSON.parse(approval.arguments).path).toBe("first.txt");
      expect(approval.summary).toBe("Write first.txt (4 bytes)");
      expect(ctx.engine.getSession(session.id).status).toBe("waiting");
      expect(eventsOfType(ctx.events, "tool.started").length).toBe(1);
      expect(existsSync(path.join(ctx.workspace, "first.txt"))).toBe(false);
      await expect(ctx.engine.sendMessage(session.id, { text: "another" })).rejects.toMatchObject({ code: "session_busy", status: 409 });
      await ctx.engine.resolveApproval(approval.id, "allow_once");
      await firstRun;
      await ctx.engine.waitForIdle(session.id);
      expect(readFileSync(path.join(ctx.workspace, "first.txt"), "utf8")).toBe("data");
      expect(ctx.engine.getSession(session.id).status).toBe("idle");
      const resolved = eventsOfType(ctx.events, "approval.resolved");
      expect(resolved.length).toBe(1);
      expect(resolved[0]).toMatchObject({ approvalId: approval.id, decision: "allow_once" });
      await expect(ctx.engine.resolveApproval(approval.id, "allow_once")).rejects.toMatchObject({ code: "approval_not_found", status: 404 });
      await expect(ctx.engine.resolveApproval("apr_missing", "deny")).rejects.toMatchObject({ code: "approval_not_found", status: 404 });
      const toolCompleted = eventsOfType(ctx.events, "tool.completed");
      expect(toolCompleted[0].isError).toBe(false);

      const deniedRun = ctx.engine.sendMessage(session.id, { text: "write second.txt" });
      await waitForEventType(ctx.events, "approval.requested", 2);
      const secondApproval = eventsOfType(ctx.events, "approval.requested")[1].approval;
      await ctx.engine.resolveApproval(secondApproval.id, "deny");
      await deniedRun;
      await ctx.engine.waitForIdle(session.id);
      expect(existsSync(path.join(ctx.workspace, "second.txt"))).toBe(false);
      const afterDeny = ctx.engine.getSession(session.id);
      expect(afterDeny.status).toBe("idle");
      const toolMessages = afterDeny.messages.filter((m) => m.role === "tool");
      expect(toolMessages[toolMessages.length - 1].isError).toBe(true);
      expect(toolMessages[toolMessages.length - 1].content).toContain("denied");
      const completedEvents = eventsOfType(ctx.events, "tool.completed");
      expect(completedEvents[completedEvents.length - 1].isError).toBe(true);
      const lastRequest = ctx.adapter.requests[ctx.adapter.requests.length - 1];
      expect(lastRequest.messages[lastRequest.messages.length - 1].content).toContain("denied");
    } finally {
      await ctx.cleanup();
    }
  });

  test("allow_session grants a tool for the rest of the session, not other sessions", async () => {
    let phase: "first" | "again" | "fresh" = "first";
    const ctx = await setupFake({
      steps: (request) => {
        const lastUserIndex = request.messages.map((m) => m.role).lastIndexOf("user");
        const toolCount = request.messages.slice(lastUserIndex + 1).filter((m) => m.role === "tool").length;
        if (phase === "first") {
          if (toolCount < 2) {
            return { toolCalls: [{ id: `call_${toolCount}`, name: "write", arguments: JSON.stringify({ path: `file-${toolCount}.txt`, content: "x" }) }] };
          }
          return { text: "Both files written." };
        }
        if (phase === "again") {
          if (toolCount < 1) {
            return { toolCalls: [{ id: "call_again", name: "write", arguments: JSON.stringify({ path: "file-again.txt", content: "x" }) }] };
          }
          return { text: "Second run write done." };
        }
        if (toolCount < 1) {
          return { toolCalls: [{ id: "call_fresh", name: "write", arguments: JSON.stringify({ path: "file-fresh.txt", content: "x" }) }] };
        }
        return { text: "Fresh session write done." };
      },
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.updateSession(session.id, { access: "ask" });
      const run = ctx.engine.sendMessage(session.id, { text: "write two files" });
      await waitForEventType(ctx.events, "approval.requested", 1);
      await ctx.engine.resolveApproval(eventsOfType(ctx.events, "approval.requested")[0].approval.id, "allow_session");
      await run;
      await ctx.engine.waitForIdle(session.id);
      expect(existsSync(path.join(ctx.workspace, "file-0.txt"))).toBe(true);
      expect(existsSync(path.join(ctx.workspace, "file-1.txt"))).toBe(true);
      expect(eventsOfType(ctx.events, "approval.requested").length).toBe(1);
      expect(eventsOfType(ctx.events, "approval.resolved")[0].decision).toBe("allow_session");
      expect(ctx.engine.getSession(session.id).messages.filter((m) => m.role === "tool").length).toBe(2);
      expect(ctx.engine.getSession(session.id).approvedTools).toEqual(["write"]);

      // The grant survives into a later run of the same session without asking again.
      phase = "again";
      await ctx.engine.sendMessage(session.id, { text: "write again" });
      await ctx.engine.waitForIdle(session.id);
      expect(existsSync(path.join(ctx.workspace, "file-again.txt"))).toBe(true);
      expect(eventsOfType(ctx.events, "approval.requested").length).toBe(1);

      // Another session starts fresh and still asks.
      phase = "fresh";
      const otherSession = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.updateSession(otherSession.id, { access: "ask" });
      expect(otherSession.approvedTools).toEqual([]);
      const otherRun = ctx.engine.sendMessage(otherSession.id, { text: "write in a fresh session" });
      await waitForEventType(ctx.events, "approval.requested", 2);
      expect(eventsOfType(ctx.events, "approval.requested")[1].approval.toolName).toBe("write");
      await ctx.engine.resolveApproval(eventsOfType(ctx.events, "approval.requested")[1].approval.id, "allow_once");
      await otherRun;
      await ctx.engine.waitForIdle(otherSession.id);
      expect(existsSync(path.join(ctx.workspace, "file-fresh.txt"))).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  });

  test("revoking a session grant asks again, and access plus grants persist across restarts", async () => {
    let phase: "first" | "second" | "third" = "first";
    const ctx = await setupFake({
      steps: (request) => {
        const lastUserIndex = request.messages.map((m) => m.role).lastIndexOf("user");
        const toolCount = request.messages.slice(lastUserIndex + 1).filter((m) => m.role === "tool").length;
        const name = phase === "first" ? "one" : phase === "second" ? "two" : "three";
        if (toolCount < 1) return { toolCalls: [{ id: `call_${name}`, name: "write", arguments: JSON.stringify({ path: `${name}.txt`, content: "x" }) }] };
        return { text: `Wrote ${name}.txt` };
      },
    });
    try {
      const legacy = normalizeSessionRecord({ id: "ses-legacy", workspace: ctx.workspace, messages: [] });
      expect(legacy?.access).toBe("full");
      expect(legacy?.approvedTools).toEqual([]);
      expect(legacy?.outsideDirectories).toEqual([]);
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.updateSession(session.id, { access: "ask" });
      const firstRun = ctx.engine.sendMessage(session.id, { text: "write one" });
      await waitForEventType(ctx.events, "approval.requested", 1);
      await ctx.engine.resolveApproval(eventsOfType(ctx.events, "approval.requested")[0].approval.id, "allow_session");
      await firstRun;
      await ctx.engine.waitForIdle(session.id);
      expect(ctx.engine.getSession(session.id).approvedTools).toEqual(["write"]);

      phase = "second";
      await ctx.engine.sendMessage(session.id, { text: "write two" });
      await ctx.engine.waitForIdle(session.id);
      expect(existsSync(path.join(ctx.workspace, "two.txt"))).toBe(true);
      expect(eventsOfType(ctx.events, "approval.requested").length).toBe(1);

      // Revoking the grant makes the next write ask again.
      const revoked = await ctx.engine.updateSession(session.id, { approvedTools: [] });
      expect(revoked.approvedTools).toEqual([]);
      phase = "third";
      const thirdRun = ctx.engine.sendMessage(session.id, { text: "write three" });
      await waitForEventType(ctx.events, "approval.requested", 2);
      expect(eventsOfType(ctx.events, "approval.requested")[1].approval.toolName).toBe("write");
      await ctx.engine.resolveApproval(eventsOfType(ctx.events, "approval.requested")[1].approval.id, "allow_once");
      await thirdRun;
      await ctx.engine.waitForIdle(session.id);

      const updated = await ctx.engine.updateSession(session.id, { access: "full", approvedTools: ["write"] });
      expect(updated.access).toBe("full");
      expect(updated.approvedTools).toEqual(["write"]);
      await ctx.engine.close();

      const reloaded = new UncensoredCodeEngine({
        homeDir: ctx.home,
        secretStore: ctx.secrets,
        providerFactory: (config) => ctx.adapters.get(config.id) ?? createFakeAdapter(config, { steps: [] }),
      });
      await reloaded.init();
      try {
        const restored = reloaded.getSession(session.id);
        expect(restored.access).toBe("full");
        expect(restored.approvedTools).toEqual(["write"]);
      } finally {
        await reloaded.close();
      }
    } finally {
      await ctx.cleanup();
    }
  });

  test("Full Access auto-allows, resolves a waiting approval, applies to workspace subagents, and never overrides deny", async () => {
    let bashCalls = 0;
    const ctx = await setupFake({
      steps: (request) => {
        const last = request.messages[request.messages.length - 1];
        if (last.role === "tool") return { text: "done" };
        const user = request.messages.filter((m) => m.role === "user").pop()?.content ?? "";
        if (user.includes("subagent")) {
          if (last.role === "user" && !request.messages.some((m) => m.role === "tool")) {
            return { toolCalls: [{ id: "call_sub", name: "write", arguments: JSON.stringify({ path: "sub.txt", content: "sub" }) }] };
          }
          return { text: "subagent report" };
        }
        if (user.includes("bash")) {
          bashCalls += 1;
          return { toolCalls: [{ id: `call_bash_${bashCalls}`, name: "bash", arguments: JSON.stringify({ command: "echo full-access-ok" }) }] };
        }
        return { toolCalls: [{ id: "call_write", name: "write", arguments: JSON.stringify({ path: "auto.txt", content: "auto" }) }] };
      },
    });
    try {
      const created = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      expect(created.access).toBe("full");
      const session = await ctx.engine.updateSession(created.id, { access: "ask" });
      expect(session.access).toBe("ask");
      expect(session.approvedTools).toEqual([]);

      const waitingRun = ctx.engine.sendMessage(session.id, { text: "run bash" });
      await waitForEventType(ctx.events, "approval.requested", 1);
      expect(ctx.engine.getSession(session.id).status).toBe("waiting");
      // Other session edits are still rejected while a run is active.
      await expect(ctx.engine.updateSession(session.id, { access: "full", title: "Renamed" })).rejects.toMatchObject({ code: "session_busy", status: 409 });
      // Switching to Full Access while waiting approves the pending request and lets the run continue.
      const full = await ctx.engine.updateSession(session.id, { access: "full" });
      expect(full.access).toBe("full");
      await waitingRun;
      await ctx.engine.waitForIdle(session.id);
      expect(eventsOfType(ctx.events, "approval.resolved")[0].decision).toBe("allow_once");
      const firstTool = ctx.engine.getSession(session.id).messages.find((m) => m.role === "tool");
      expect(firstTool?.isError).toBeFalsy();
      expect(firstTool?.content).toContain("full-access-ok");
      expect(eventsOfType(ctx.events, "approval.requested").length).toBe(1);

      // Writes after that run without a prompt.
      await ctx.engine.sendMessage(session.id, { text: "write auto.txt" });
      await ctx.engine.waitForIdle(session.id);
      expect(readFileSync(path.join(ctx.workspace, "auto.txt"), "utf8")).toBe("auto");
      expect(eventsOfType(ctx.events, "approval.requested").length).toBe(1);

      // Workspace subagents inherit Full Access.
      await ctx.engine.startSubagent(session.id, { task: "write from a subagent", access: "workspace" });
      await waitFor(() => ctx.engine.getSession(session.id).subagents.some((agent) => agent.status === "done" || agent.status === "failed"));
      await ctx.engine.waitForIdle(session.id);
      const agent = ctx.engine.getSession(session.id).subagents[0];
      expect(agent.status).toBe("done");
      expect(existsSync(path.join(ctx.workspace, "sub.txt"))).toBe(true);
      expect(eventsOfType(ctx.events, "approval.requested").length).toBe(1);

      // Explicit Deny in Settings still blocks under Full Access.
      ctx.engine.updateConfig({ permissions: { bash: "deny" } });
      await ctx.engine.sendMessage(session.id, { text: "run bash again" });
      await ctx.engine.waitForIdle(session.id);
      const toolMessages = ctx.engine.getSession(session.id).messages.filter((m) => m.role === "tool");
      const bashResult = toolMessages[toolMessages.length - 1];
      expect(bashResult.toolName).toBe("bash");
      expect(bashResult.isError).toBe(true);
      expect(bashResult.content).toContain("denied by the current permission settings");
      expect(eventsOfType(ctx.events, "approval.requested").length).toBe(1);
    } finally {
      await ctx.cleanup();
    }
  });

  test("outside-folder access asks once per folder, covers the whole folder, and Full Access bypasses the ask", async () => {
    const ctx = await setupFake({
      steps: (request) => {
        const last = request.messages[request.messages.length - 1];
        if (last.role === "tool") return { text: `tool finished: ${last.content.slice(0, 80)}` };
        const user = request.messages.filter((m) => m.role === "user").pop()?.content ?? "";
        const call = (id: string, name: string, args: Record<string, unknown>) => ({ toolCalls: [{ id, name, arguments: JSON.stringify(args) }] });
        if (user.includes("read b again")) return call("call_read_b_again", "read", { path: "../outsideA/b.txt" });
        if (user.includes("read a")) return call("call_read_a", "read", { path: "../outsideA/a.txt" });
        if (user.includes("read b")) return call("call_read_b", "read", { path: "../outsideA/b.txt" });
        if (user.includes("read inner")) return call("call_read_inner", "read", { path: "../outsideA/inner/c.txt" });
        if (user.includes("write a")) return call("call_write_a", "write", { path: "../outsideA/written.txt", content: "created outside A" });
        if (user.includes("edit a")) return call("call_edit_a", "edit", { path: "../outsideA/a.txt", oldString: "alpha-outside", newString: "alpha-edit-outside" });
        if (user.includes("grep a")) return call("call_grep_a", "grep", { pattern: "outside", path: "../outsideA" });
        if (user.includes("write other")) return call("call_write_other", "write", { path: "../outsideB/e.txt", content: "full access wrote" });
        return call("call_read_other", "read", { path: "../outsideB/d.txt" });
      },
    });
    try {
      const dirA = path.join(ctx.root, "outsideA");
      const dirB = path.join(ctx.root, "outsideB");
      mkdirSync(path.join(dirA, "inner"), { recursive: true });
      mkdirSync(dirB, { recursive: true });
      writeFileSync(path.join(dirA, "a.txt"), "alpha-outside\n", "utf8");
      writeFileSync(path.join(dirA, "b.txt"), "beta-outside\n", "utf8");
      writeFileSync(path.join(dirA, "inner", "c.txt"), "gamma-inner\n", "utf8");
      writeFileSync(path.join(dirB, "d.txt"), "delta-other\n", "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.updateSession(session.id, { access: "ask" });

      // Deny asks for the containing folder and changes nothing.
      const deniedRun = ctx.engine.sendMessage(session.id, { text: "read a" });
      await waitForEventType(ctx.events, "approval.requested", 1);
      const first = eventsOfType(ctx.events, "approval.requested")[0].approval;
      expect(first.kind).toBe("outside_workspace");
      expect(first.toolName).toBe("read");
      expect(first.outsideDirectory).toBe(path.resolve(dirA));
      expect(first.outsidePaths).toEqual([path.resolve(dirA, "a.txt")]);
      await ctx.engine.resolveApproval(first.id, "deny");
      await deniedRun;
      await ctx.engine.waitForIdle(session.id);
      let tool = ctx.engine.getSession(session.id).messages.filter((m) => m.role === "tool").pop();
      expect(tool?.isError).toBe(true);
      expect(tool?.content).toContain("denied access");
      expect(tool?.content).toContain(path.resolve(dirA));
      expect(ctx.engine.getSession(session.id).outsideDirectories).toEqual([]);

      // Allow grants the whole folder for the session.
      const allowedRun = ctx.engine.sendMessage(session.id, { text: "read a" });
      await waitForEventType(ctx.events, "approval.requested", 2);
      const second = eventsOfType(ctx.events, "approval.requested")[1].approval;
      expect(second.outsideDirectory).toBe(path.resolve(dirA));
      await ctx.engine.resolveApproval(second.id, "allow_session");
      await allowedRun;
      await ctx.engine.waitForIdle(session.id);
      tool = ctx.engine.getSession(session.id).messages.filter((m) => m.role === "tool").pop();
      expect(tool?.isError).toBeFalsy();
      expect(tool?.content).toContain("alpha-outside");
      expect(ctx.engine.getSession(session.id).outsideDirectories).toEqual([path.resolve(dirA)]);

      // Every other file and subfolder in that folder (and writes/edits/search, even in Ask) runs without prompts.
      for (const [prompt, expected] of [
        ["read b", "beta-outside"],
        ["read inner", "gamma-inner"],
      ] as const) {
        await ctx.engine.sendMessage(session.id, { text: prompt });
        await ctx.engine.waitForIdle(session.id);
        tool = ctx.engine.getSession(session.id).messages.filter((m) => m.role === "tool").pop();
        expect(tool?.isError).toBeFalsy();
        expect(tool?.content).toContain(expected);
      }
      expect(eventsOfType(ctx.events, "approval.requested").length).toBe(2);

      await ctx.engine.sendMessage(session.id, { text: "write a" });
      await ctx.engine.waitForIdle(session.id);
      expect(readFileSync(path.join(dirA, "written.txt"), "utf8")).toBe("created outside A");
      await ctx.engine.sendMessage(session.id, { text: "edit a" });
      await ctx.engine.waitForIdle(session.id);
      expect(readFileSync(path.join(dirA, "a.txt"), "utf8")).toBe("alpha-edit-outside\n");
      await ctx.engine.sendMessage(session.id, { text: "grep a" });
      await ctx.engine.waitForIdle(session.id);
      tool = ctx.engine.getSession(session.id).messages.filter((m) => m.role === "tool").pop();
      expect(tool?.isError).toBeFalsy();
      expect(tool?.content).toContain("alpha-edit-outside");
      expect(eventsOfType(ctx.events, "approval.requested").length).toBe(2);

      // A different folder asks again and stays untouched when denied.
      const otherRun = ctx.engine.sendMessage(session.id, { text: "read other" });
      await waitForEventType(ctx.events, "approval.requested", 3);
      const third = eventsOfType(ctx.events, "approval.requested")[2].approval;
      expect(third.outsideDirectory).toBe(path.resolve(dirB));
      expect(third.outsidePaths).toEqual([path.resolve(dirB, "d.txt")]);
      await ctx.engine.resolveApproval(third.id, "deny");
      await otherRun;
      await ctx.engine.waitForIdle(session.id);
      tool = ctx.engine.getSession(session.id).messages.filter((m) => m.role === "tool").pop();
      expect(tool?.isError).toBe(true);
      expect(tool?.content).not.toContain("delta-other");
      expect(ctx.engine.getSession(session.id).outsideDirectories).toEqual([path.resolve(dirA)]);

      // Revoking the folder grant makes the next read ask again.
      await ctx.engine.updateSession(session.id, { outsideDirectories: [] });
      expect(ctx.engine.getSession(session.id).outsideDirectories).toEqual([]);
      const againRun = ctx.engine.sendMessage(session.id, { text: "read b again" });
      await waitForEventType(ctx.events, "approval.requested", 4);
      const fourth = eventsOfType(ctx.events, "approval.requested")[3].approval;
      expect(fourth.outsideDirectory).toBe(path.resolve(dirA));
      await ctx.engine.resolveApproval(fourth.id, "deny");
      await againRun;
      await ctx.engine.waitForIdle(session.id);

      // Full Access bypasses the outside-folder ask entirely.
      await ctx.engine.updateSession(session.id, { access: "full" });
      await ctx.engine.sendMessage(session.id, { text: "read other" });
      await ctx.engine.waitForIdle(session.id);
      tool = ctx.engine.getSession(session.id).messages.filter((m) => m.role === "tool").pop();
      expect(tool?.isError).toBeFalsy();
      expect(tool?.content).toContain("delta-other");
      await ctx.engine.sendMessage(session.id, { text: "write other" });
      await ctx.engine.waitForIdle(session.id);
      expect(readFileSync(path.join(dirB, "e.txt"), "utf8")).toBe("full access wrote");
      expect(eventsOfType(ctx.events, "approval.requested").length).toBe(4);
      expect(ctx.engine.getSession(session.id).outsideDirectories).toEqual([]);

      // An explicit Deny in Settings still wins in Full Access and never shows an outside prompt.
      ctx.engine.updateConfig({ permissions: { read: "deny" } });
      await ctx.engine.sendMessage(session.id, { text: "read other" });
      await ctx.engine.waitForIdle(session.id);
      expect(eventsOfType(ctx.events, "approval.requested").length).toBe(4);
      const deniedByConfig = ctx.engine.getSession(session.id).messages.filter((m) => m.role === "tool").pop();
      expect(deniedByConfig?.isError).toBe(true);
      expect(deniedByConfig?.content).toContain("denied by the current permission settings");
    } finally {
      await ctx.cleanup();
    }
  }, 15_000);

  test("research subagents ask once per outside folder and inherit the session grant", async () => {
    const ctx = await setupFake({
      steps: (request) => {
        const last = request.messages[request.messages.length - 1];
        if (last.role === "tool") return { text: "subagent report" };
        const task = request.messages.find((m) => m.role === "user")?.content ?? "";
        const target = task.includes("subOther") ? "../subOther/d.txt" : `../subOutside/${task.includes("second") ? "second.txt" : "first.txt"}`;
        return { toolCalls: [{ id: `sub_out_${target}`, name: "read", arguments: JSON.stringify({ path: target }) }] };
      },
    });
    try {
      const subOutside = path.join(ctx.root, "subOutside");
      mkdirSync(subOutside, { recursive: true });
      writeFileSync(path.join(subOutside, "first.txt"), "first-secret\n", "utf8");
      writeFileSync(path.join(subOutside, "second.txt"), "second-secret\n", "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.updateSession(session.id, { access: "ask" });
      const started = await ctx.engine.startSubagent(session.id, { task: "inspect the outside file", access: "research" });
      await waitForEventType(ctx.events, "approval.requested", 1);
      const approval = eventsOfType(ctx.events, "approval.requested")[0].approval;
      expect(approval.kind).toBe("outside_workspace");
      expect(approval.outsideDirectory).toBe(path.resolve(subOutside));
      expect(approval.outsidePaths).toEqual([path.resolve(subOutside, "first.txt")]);
      await ctx.engine.resolveApproval(approval.id, "allow_session");
      await waitFor(() => {
        const status = ctx.engine.getSession(session.id).subagents.find((agent) => agent.id === started.subagent.id)?.status;
        return status === "done" || status === "failed" || status === "cancelled";
      });
      await ctx.engine.waitForIdle(session.id);
      const detail = ctx.engine.getSubagent(session.id, started.subagent.id);
      const toolMessage = detail.messages.find((message) => message.role === "tool");
      expect(toolMessage?.isError).toBeFalsy();
      expect(toolMessage?.content).toContain("first-secret");
      expect(ctx.engine.getSession(session.id).outsideDirectories).toEqual([path.resolve(subOutside)]);

      // A second subagent can read another file in the granted folder without asking again.
      const secondStarted = await ctx.engine.startSubagent(session.id, { task: "second subagent read", access: "research" });
      await waitFor(() => {
        const status = ctx.engine.getSession(session.id).subagents.find((agent) => agent.id === secondStarted.subagent.id)?.status;
        return status === "done" || status === "failed" || status === "cancelled";
      });
      await ctx.engine.waitForIdle(session.id);
      expect(eventsOfType(ctx.events, "approval.requested").length).toBe(1);
      const secondDetail = ctx.engine.getSubagent(session.id, secondStarted.subagent.id);
      const secondTool = secondDetail.messages.find((message) => message.role === "tool");
      expect(secondTool?.isError).toBeFalsy();
      expect(secondTool?.content).toContain("second-secret");

      // In Full Access a subagent reads a brand-new outside folder with no prompt.
      await ctx.engine.updateSession(session.id, { access: "full" });
      const dirB = path.join(ctx.root, "subOther");
      mkdirSync(dirB, { recursive: true });
      writeFileSync(path.join(dirB, "d.txt"), "delta-other\n", "utf8");
      const thirdStarted = await ctx.engine.startSubagent(session.id, { task: "second look at subOther", access: "research" });
      await waitFor(() => {
        const status = ctx.engine.getSession(session.id).subagents.find((agent) => agent.id === thirdStarted.subagent.id)?.status;
        return status === "done" || status === "failed" || status === "cancelled";
      });
      await ctx.engine.waitForIdle(session.id);
      expect(eventsOfType(ctx.events, "approval.requested").length).toBe(1);
      const thirdDetail = ctx.engine.getSubagent(session.id, thirdStarted.subagent.id);
      const thirdTool = thirdDetail.messages.find((message) => message.role === "tool");
      expect(thirdTool?.isError).toBeFalsy();
      expect(thirdTool?.content).toContain("delta-other");
    } finally {
      await ctx.cleanup();
    }
  });

  test("contextTokens tracks the current context window, not cumulative step or session usage", async () => {
    const ctx = await setupFake({
      steps: (request) => {
        const system = request.messages[0]?.content ?? "";
        const userTexts = request.messages.filter((message) => message.role === "user").map((message) => message.content ?? "");
        const allUser = userTexts.join("\n");
        if (allUser.includes("Messages to summarize:") || allUser.includes("Transcript:")) return { text: "{}" };
        if (system.startsWith("You are an UncensoredCode subagent")) {
          return { text: "Subagent report.", usage: { inputTokens: 3000, outputTokens: 100, totalTokens: 3100 } };
        }
        const last = request.messages[request.messages.length - 1];
        const lastUser = [...userTexts].reverse().find((text) => !text.includes("Delegate to subagent")) ?? "";
        if (lastUser.includes("subagent check")) {
          return { text: "Delegated.", usage: { inputTokens: 5500, outputTokens: 100, totalTokens: 5600 } };
        }
        if (lastUser.includes("again")) {
          expect(last.role).toBe("user");
          return { text: "Second answer.", usage: { inputTokens: 6000, outputTokens: 100, totalTokens: 6100 } };
        }
        const lastUserIndex = request.messages.map((message) => message.role).lastIndexOf("user");
        const toolCount = request.messages.slice(lastUserIndex + 1).filter((message) => message.role === "tool").length;
        const usageFor = (n: number) => ({ inputTokens: 5000 + n * 100, outputTokens: 200, totalTokens: 5200 + n * 100 });
        if (last.role === "tool") {
          if (toolCount < 2) {
            return { toolCalls: [{ id: `call_${toolCount}`, name: "read", arguments: JSON.stringify({ path: "a.txt" }) }], usage: usageFor(toolCount) };
          }
          return { text: "All done.", usage: usageFor(2) };
        }
        return { toolCalls: [{ id: "call_0", name: "read", arguments: JSON.stringify({ path: "a.txt" }) }], usage: usageFor(0) };
      },
    });
    try {
      writeFileSync(path.join(ctx.workspace, "a.txt"), "hello\n", "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      expect(session.contextTokens).toBe(0);

      // Three steps each report ~5k input tokens. Cumulative usage triples, but context is only the latest step.
      await ctx.engine.sendMessage(session.id, { text: "probe the workspace" });
      await ctx.engine.waitForIdle(session.id);
      let current = ctx.engine.getSession(session.id);
      expect(current.usage.inputTokens).toBe(15300);
      expect(current.usage.totalTokens).toBe(15900);
      expect(current.contextTokens).toBe(5400);

      // A second run adds billed usage again but context reflects only that run's request + response.
      await ctx.engine.sendMessage(session.id, { text: "again" });
      await ctx.engine.waitForIdle(session.id);
      current = ctx.engine.getSession(session.id);
      expect(current.usage.totalTokens).toBe(22000);
      expect(current.contextTokens).toBe(6100);

      // Subagent usage counts toward session totals but never inflates the parent's context window.
      const started = await ctx.engine.startSubagent(session.id, { task: "subagent check", access: "research" });
      await waitFor(() => {
        const status = ctx.engine.getSession(session.id).subagents.find((agent) => agent.id === started.subagent.id)?.status;
        return status === "done" || status === "failed";
      });
      await ctx.engine.waitForIdle(session.id);
      current = ctx.engine.getSession(session.id);
      expect(current.usage.totalTokens).toBe(22000 + 3100);
      expect(current.contextTokens).toBe(6100);

      // Compaction resets context to the post-compaction estimate.
      const compacted = await ctx.engine.compact(session.id);
      expect(compacted.session.contextTokens).toBe(compacted.compaction.afterTokens);
      expect(compacted.session.contextTokens).toBeLessThan(6100);
      expect(ctx.engine.getSession(session.id).contextTokens).toBe(compacted.compaction.afterTokens);
    } finally {
      await ctx.cleanup();
    }
  });

  test("autoApprove upgrades ask to allow but never overrides deny", async () => {
    let step = 0;
    const ctx = await setupFake({
      steps: () => {
        step += 1;
        if (step === 1) return { toolCalls: [{ name: "write", arguments: '{"path":"auto.txt","content":"auto"}' }] };
        if (step === 2) return { text: "written" };
        if (step === 3) return { toolCalls: [{ name: "bash", arguments: '{"command":"echo should-not-run"}' }] };
        return { text: "bash denied" };
      },
    });
    try {
      ctx.engine.updateConfig({ permissions: { bash: "deny" } });
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "write auto.txt", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      expect(readFileSync(path.join(ctx.workspace, "auto.txt"), "utf8")).toBe("auto");
      expect(eventsOfType(ctx.events, "approval.requested").length).toBe(0);

      await ctx.engine.sendMessage(session.id, { text: "run bash", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      expect(eventsOfType(ctx.events, "approval.requested").length).toBe(0);
      const toolMessages = ctx.engine.getSession(session.id).messages.filter((m) => m.role === "tool");
      const bashResult = toolMessages[toolMessages.length - 1];
      expect(bashResult.toolName).toBe("bash");
      expect(bashResult.isError).toBe(true);
      expect(bashResult.content).toContain("denied by the current permission settings");
    } finally {
      await ctx.cleanup();
    }
  });

  test("invalid tool arguments become tool errors instead of crashing the run", async () => {
    const ctx = await setupFake({
      steps: [
        { toolCalls: [{ id: "bad_1", name: "write", arguments: '{"path": "x.txt", ' }] },
        { toolCalls: [{ id: "bad_2", name: "nonexistent", arguments: "{}" }] },
        { toolCalls: [{ id: "bad_3", name: "read", arguments: '["not","an","object"]' }] },
        { text: "Recovered from bad tool calls." },
      ],
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "do something", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      const toolMessages = final.messages.filter((m) => m.role === "tool");
      expect(toolMessages.length).toBe(3);
      expect(toolMessages.every((m) => m.isError === true)).toBe(true);
      expect(toolMessages[0].content).toContain("Invalid JSON arguments");
      expect(toolMessages[1].content).toContain("Unknown tool");
      expect(toolMessages[2].content).toContain("Invalid JSON arguments");
      expect(final.messages[final.messages.length - 1].content).toBe("Recovered from bad tool calls.");
      expect(eventsOfType(ctx.events, "run.completed")[0].status).toBe("completed");
      const toolCompleted = eventsOfType(ctx.events, "tool.completed");
      expect(toolCompleted.length).toBe(3);
      expect(toolCompleted.every((e) => e.isError)).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  });

  test("provider errors mark the run and session as error, then recover on the next run", async () => {
    let call = 0;
    const ctx = await setupFake({
      steps: () => {
        call += 1;
        if (call === 1) return { error: { message: "upstream is overloaded", code: "upstream_error" }, delayMs: 2 };
        return { text: "Recovered fine." };
      },
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "first attempt" });
      await ctx.engine.waitForIdle(session.id);
      const failed = ctx.engine.getSession(session.id);
      expect(failed.status).toBe("error");
      expect(failed.lastError).toContain("upstream is overloaded");
      expect(failed.messages.map((m) => m.role)).toEqual(["user"]);
      const errorEvents = eventsOfType(ctx.events, "error");
      expect(errorEvents.length).toBe(1);
      expect(errorEvents[0].message).toContain("upstream is overloaded");
      expect(errorEvents[0].code).toBe("upstream_error");
      const completed = eventsOfType(ctx.events, "run.completed");
      expect(completed[0].status).toBe("error");
      expect(completed[0].error).toContain("upstream is overloaded");
      expect(failed.checkpoints.length).toBe(1);
      expect(failed.checkpoints[0].afterSha).toBeTruthy();

      await ctx.engine.sendMessage(session.id, { text: "second attempt" });
      await ctx.engine.waitForIdle(session.id);
      const recovered = ctx.engine.getSession(session.id);
      expect(recovered.status).toBe("idle");
      expect(recovered.lastError).toBeUndefined();
      expect(recovered.messages[recovered.messages.length - 1].content).toBe("Recovered fine.");
      const wire = ctx.adapter.requests[1];
      expect(wire.messages.filter((m) => m.role === "user").map((m) => m.content)).toEqual(["first attempt", "second attempt"]);
    } finally {
      await ctx.cleanup();
    }
  });

  test("cancelling a run waiting for approval rejects the approval and finishes as cancelled", async () => {
    const ctx = await setupFake({
      steps: [
        { toolCalls: [{ name: "bash", arguments: '{"command":"echo nope"}' }] },
        { text: "should not get here" },
      ],
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.updateSession(session.id, { access: "ask" });
      const pending = ctx.engine.sendMessage(session.id, { text: "run a command" });
      await waitForEventType(ctx.events, "approval.requested");
      const approval = eventsOfType(ctx.events, "approval.requested")[0].approval;
      expect(ctx.engine.getSession(session.id).status).toBe("waiting");
      await ctx.engine.cancel(session.id);
      await pending;
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(final.messages.map((m) => m.role)).toEqual(["user", "assistant", "tool"]);
      expect(final.messages[1]?.interrupted).toBe("cancelled");
      expect(final.messages[2]?.interrupted).toBe("cancelled");
      expect(final.messages[2]?.content).toContain("Tool call cancelled");
      const completed = eventsOfType(ctx.events, "run.completed");
      expect(completed[0].status).toBe("cancelled");
      expect(eventsOfType(ctx.events, "tool.completed").some((e) => e.interrupted === "cancelled")).toBe(true);
      expect(eventsOfType(ctx.events, "approval.resolved").some((e) => e.approvalId === approval.id && e.decision === "deny")).toBe(true);
      await expect(ctx.engine.resolveApproval(approval.id, "allow_once")).rejects.toMatchObject({ code: "approval_not_found" });
      expect(ctx.adapter.callCount()).toBe(1);

      const cancelled = ctx.engine.sendMessage(session.id, { text: "try again" });
      await cancelled;
      await ctx.engine.waitForIdle(session.id);
      const wire = ctx.adapter.requests[1];
      const roles = wire.messages.map((m) => m.role);
      expect(roles).toEqual(["system", "user", "assistant", "tool", "user"]);
      expect(wire.messages[3].content).toContain("Tool call cancelled");
    } finally {
      await ctx.cleanup();
    }
  });

  test("cancelling a hanging stream and waitForIdle timeouts behave correctly", async () => {
    let call = 0;
    const ctx = await setupFake({
      steps: () => {
        call += 1;
        if (call === 1) return { hang: true };
        return { text: "done after retry" };
      },
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "hang please" });
      await waitForEventType(ctx.events, "message.started", 1);
      await expect(ctx.engine.waitForIdle(session.id, 60)).rejects.toMatchObject({ code: "wait_timeout", status: 408 });
      await ctx.engine.cancel(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(final.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
      expect(final.messages[1]?.interrupted).toBe("cancelled");
      expect(final.messages[1]?.content).toBe("");
      expect(eventsOfType(ctx.events, "run.completed")[0].status).toBe("cancelled");
      await ctx.engine.sendMessage(session.id, { text: "now work" });
      await ctx.engine.waitForIdle(session.id);
      expect(ctx.engine.getSession(session.id).messages[ctx.engine.getSession(session.id).messages.length - 1].content).toBe("done after retry");
    } finally {
      await ctx.cleanup();
    }
  });

  test("stopping mid-response preserves partial assistant text and reasoning and keeps history valid", async () => {
    let call = 0;
    const full = "partial answer that keeps going";
    const ctx = await setupFake({
      steps: () => {
        call += 1;
        if (call === 1) return { reasoning: "working through the answer", text: full, delayMs: 20, chunkSize: 2 };
        return { text: "continued after stop" };
      },
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "answer slowly" });
      await waitForEventType(ctx.events, "message.delta", 1);
      await ctx.engine.cancel(session.id);
      await ctx.engine.waitForIdle(session.id);
      const stopped = ctx.engine.getSession(session.id);
      const partial = stopped.messages.find((message) => message.role === "assistant");
      expect(stopped.status).toBe("idle");
      expect(partial?.interrupted).toBe("cancelled");
      expect(partial?.content.length).toBeGreaterThan(0);
      expect(partial?.content.length).toBeLessThan(full.length);
      expect(partial?.reasoning).toBe("working through the answer");
      expect(full.startsWith(partial?.content ?? "")).toBe(true);
      expect(eventsOfType(ctx.events, "message.completed").some((event) => event.message.id === partial?.id && event.message.interrupted === "cancelled")).toBe(true);
      expect(eventsOfType(ctx.events, "run.completed")[0]?.status).toBe("cancelled");

      await ctx.engine.sendMessage(session.id, { text: "continue from there" });
      await ctx.engine.waitForIdle(session.id);
      const wire = ctx.adapter.requests[1];
      expect(wire.messages.some((message) => message.role === "assistant" && message.content === partial?.content)).toBe(true);
      expect(ctx.engine.getSession(session.id).messages.at(-1)?.content).toBe("continued after stop");
    } finally {
      await ctx.cleanup();
    }
  });

  test("stopping during a tool batch records every unfinished call as cancelled", async () => {
    const ctx = await setupFake({
      steps: [
        {
          toolCalls: [
            { name: "bash", arguments: '{"command":"echo first"}' },
            { name: "bash", arguments: '{"command":"echo second"}' },
          ],
        },
      ],
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.updateSession(session.id, { access: "ask" });
      await ctx.engine.sendMessage(session.id, { text: "run both commands" });
      await waitForEventType(ctx.events, "approval.requested");
      await ctx.engine.cancel(session.id);
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.messages.map((message) => message.role)).toEqual(["user", "assistant", "tool", "tool"]);
      expect(final.messages[1]?.interrupted).toBe("cancelled");
      const tools = final.messages.filter((message) => message.role === "tool");
      expect(tools.every((message) => message.interrupted === "cancelled")).toBe(true);
      expect(tools.every((message) => message.content.includes("Tool call cancelled"))).toBe(true);
      expect(eventsOfType(ctx.events, "tool.completed").filter((event) => event.interrupted === "cancelled")).toHaveLength(2);
      expect(eventsOfType(ctx.events, "message.completed").some((event) => event.message.id === final.messages[1]?.id && event.message.interrupted === "cancelled")).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  });

  test("listener exceptions do not break event delivery and eventId is honored", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "uncensoredcode-event-test-"));
    let counter = 0;
    const engine = new UncensoredCodeEngine({
      homeDir: path.join(root, "home"),
      secretStore: new MemorySecretStore(),
      eventId: () => `custom-${(counter += 1)}`,
    });
    const seen: UncensoredCodeEvent[] = [];
    engine.onEvent(() => {
      throw new Error("listener failure");
    });
    const unsubscribe = engine.onEvent((event) => seen.push(event));
    try {
      await engine.init();
      await engine.createProvider({ id: "demo", kind: "mock", models: ["uncensoredcode-demo"], defaultModel: "uncensoredcode-demo" });
      const workspace = path.join(root, "workspace");
      mkdirSync(workspace, { recursive: true });
      const session = await engine.createSession({ workspace });
      await engine.sendMessage(session.id, { text: "hello" });
      await engine.waitForIdle(session.id);
      expect(seen.length).toBeGreaterThan(4);
      expect(seen[0].id).toBe("custom-1");
      expect(seen[1].id).toBe("custom-2");
      expect(eventsOfType(seen, "run.completed").length).toBe(1);
      unsubscribe();
      const before = seen.length;
      await engine.createSession({ workspace });
      expect(seen.length).toBe(before);
    } finally {
      await engine.close();
      forceRemoveDir(root);
    }
  });

  test("rejects engine use before init", async () => {
    const engine = new UncensoredCodeEngine({ homeDir: path.join(os.tmpdir(), "uncensoredcode-never-created-home") });
    expect(() => engine.listProviders()).toThrow("init()");
    expect(() => engine.getConfig()).toThrow("init()");
    expect(() => engine.listSessions()).toThrow("init()");
    await expect(engine.sendMessage("x", { text: "hi" })).rejects.toMatchObject({ code: "not_initialized" });
  });

  test("long tool loops run past the old 24-step cap within the safety ceiling", async () => {
    let calls = 0;
    const ctx = await setupFake({
      steps: () => {
        calls += 1;
        if (calls <= 30) {
          // Each step reads a different line, so the repeated-tool guard sees progress.
          return { toolCalls: [{ name: "read", arguments: JSON.stringify({ path: "README.md", offset: calls, limit: 1 }) }] };
        }
        return { text: "Finished after 30 tool steps." };
      },
    });
    try {
      writeFileSync(path.join(ctx.workspace, "README.md"), Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join("\n"), "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "loop for a while" });
      await ctx.engine.waitForIdle(session.id, 60000);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(ctx.adapter.callCount()).toBe(31);
      expect(eventsOfType(ctx.events, "run.completed")[0].status).toBe("completed");
      expect(eventsOfType(ctx.events, "notice").some((e) => e.message.includes("maximum of"))).toBe(false);
      expect(final.messages.filter((m) => m.role === "tool").length).toBe(30);
    } finally {
      await ctx.cleanup();
    }
  });

  test("build mode wraps up without tools at the step ceiling instead of failing", async () => {
    let calls = 0;
    const ctx = await setupFake(
      {
        steps: (request) => {
          calls += 1;
          if (request.tools && request.tools.length === 0) {
            return { text: "Step limit reached. I read 5 lines of README.md; nothing else remains." };
          }
          return { toolCalls: [{ name: "read", arguments: JSON.stringify({ path: "README.md", offset: ((calls - 1) % 40) + 1, limit: 1 }) }] };
        },
      },
      "fake",
      { build: 5 },
    );
    try {
      writeFileSync(path.join(ctx.workspace, "README.md"), Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join("\n"), "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "loop for a long time" });
      await ctx.engine.waitForIdle(session.id, 60000);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(final.messages.at(-1)?.content).toContain("Step limit reached");
      expect(ctx.adapter.callCount()).toBe(6);
      expect(ctx.adapter.requests[5]?.tools).toEqual([]);
      expect(ctx.adapter.requests[5]?.messages.at(-1)?.content).toContain("Step budget reached");
      expect(final.messages.filter((m) => m.role === "tool")).toHaveLength(5);
      expect(eventsOfType(ctx.events, "run.completed")[0]?.status).toBe("completed");
      expect(eventsOfType(ctx.events, "error")).toHaveLength(0);
      expect(eventsOfType(ctx.events, "notice").some((event) => event.message.includes("Step budget reached"))).toBe(true);
      expect(eventsOfType(ctx.events, "notice").some((event) => event.message.includes("Research budget reached"))).toBe(false);
    } finally {
      await ctx.cleanup();
    }
  });

  test("build mode hard-stops at the step ceiling if the model ignores the wrap-up request", async () => {
    let calls = 0;
    const ctx = await setupFake(
      {
        steps: () => {
          calls += 1;
          return { toolCalls: [{ name: "read", arguments: JSON.stringify({ path: "README.md", offset: calls, limit: 1 }) }] };
        },
      },
      "fake",
      { build: 3 },
    );
    try {
      writeFileSync(path.join(ctx.workspace, "README.md"), Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join("\n"), "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "loop for a long time" });
      await ctx.engine.waitForIdle(session.id, 60000);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("error");
      expect(final.lastError).toContain("step limit (3) and did not finish the wrap-up request");
      expect(ctx.adapter.callCount()).toBe(4);
      expect(final.messages.filter((m) => m.role === "tool")).toHaveLength(3);
      expect(eventsOfType(ctx.events, "error").some((event) => event.code === "step_limit")).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  });
});

describe("engine persistence and lifecycle", () => {
  test("retracts a user message and everything after it without touching earlier turns", async () => {
    const ctx = await setupFake({ steps: [{ text: "first answer" }, { text: "second answer" }] });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "first question" });
      await ctx.engine.waitForIdle(session.id);
      const afterFirst = ctx.engine.getSession(session.id);
      await ctx.engine.sendMessage(session.id, { text: "second question" });
      await ctx.engine.waitForIdle(session.id);
      const before = ctx.engine.getSession(session.id);
      expect(before.messages.map((message) => message.role)).toEqual(["user", "assistant", "user", "assistant"]);
      expect(before.usage.totalTokens).toBeGreaterThan(afterFirst.usage.totalTokens);
      const secondUser = before.messages[2];
      const assistant = before.messages[1];

      await expect(ctx.engine.retractMessage(session.id, { messageId: assistant.id })).rejects.toMatchObject({ code: "invalid_message" });
      await expect(ctx.engine.retractMessage(session.id, { messageId: "msg_missing" })).rejects.toMatchObject({ code: "message_not_found", status: 404 });

      const response = await ctx.engine.retractMessage(session.id, { messageId: secondUser.id });
      expect(response.session.messages.map((message) => message.content)).toEqual(["first question", "first answer"]);
      expect(response.session.usage.totalTokens).toBe(afterFirst.usage.totalTokens);
      expect(response.session.usage.costUsd).toBe(afterFirst.usage.costUsd);
      expect(response.session.status).toBe("idle");
      expect(response.session.undoneCount).toBe(0);
      const rewound = eventsOfType(ctx.events, "session.rewound");
      expect(rewound.length).toBe(1);
      expect(rewound[0].session.messages.length).toBe(2);
      expect(ctx.engine.getSession(session.id).messages.length).toBe(2);
    } finally {
      await ctx.cleanup();
    }
  });

  test("edits a user message by retracting from it and running the edited prompt", async () => {
    const ctx = await setupFake({ steps: [{ text: "original answer", usage: { inputTokens: 40, outputTokens: 10, totalTokens: 50, costUsd: 0.01 } }, { text: "edited answer", usage: { inputTokens: 30, outputTokens: 5, totalTokens: 35, costUsd: 0.002 } }] });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "original prompt" });
      await ctx.engine.waitForIdle(session.id);
      const first = ctx.engine.getSession(session.id);
      expect(first.title).toBe("original prompt");
      const user = first.messages[0];

      const edited = await ctx.engine.editMessage(session.id, { messageId: user.id, text: "edited prompt" });
      expect(edited.runId).toMatch(/^run_/);
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.title).toBe("edited prompt");
      expect(final.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
      expect(final.messages[0].content).toBe("edited prompt");
      expect(final.messages[1].content).toBe("edited answer");
      expect(final.usage.totalTokens).toBe(35);
      expect(final.usage.costUsd).toBeCloseTo(0.002, 6);
      const wire = ctx.adapter.requests[1];
      const transcript = wire.messages.map((message) => message.content).join("\n");
      expect(transcript).toContain("edited prompt");
      expect(transcript).not.toContain("original prompt");
      expect(transcript).not.toContain("original answer");
      expect(eventsOfType(ctx.events, "session.rewound").length).toBe(1);
    } finally {
      await ctx.cleanup();
    }
  });

  test("rejects message edits and retractions while a run is active", async () => {
    const ctx = await setupFake({ steps: [{ hang: true }] });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "hold on" });
      await waitForEventType(ctx.events, "message.started", 1);
      const user = ctx.engine.getSession(session.id).messages[0];
      await expect(ctx.engine.retractMessage(session.id, { messageId: user.id })).rejects.toMatchObject({ code: "session_busy", status: 409 });
      await expect(ctx.engine.editMessage(session.id, { messageId: user.id, text: "new text" })).rejects.toMatchObject({ code: "session_busy", status: 409 });
      await ctx.engine.cancel(session.id);
    } finally {
      await ctx.cleanup();
    }
  });

  test("injects enabled skills into the system prompt and ignores disabled skills", async () => {
    const ctx = await setupFake({ steps: [{ text: "followed the skill" }, { text: "second answer" }] });
    try {
      const skillDir = path.join(ctx.home, "skills", "review");
      mkdirSync(skillDir, { recursive: true });
      writeFileSync(
        path.join(skillDir, "SKILL.md"),
        "---\nname: Review Checklist\ndescription: Check regressions carefully\n---\n\n# Review Checklist\n\nAlways inspect error paths before approving.",
        "utf8",
      );
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      expect((await ctx.engine.listSkills(ctx.workspace)).skills).toEqual([
        expect.objectContaining({ id: "review", name: "Review Checklist", scope: "user" }),
      ]);
      await ctx.engine.sendMessage(session.id, { text: "first without skill" });
      await ctx.engine.waitForIdle(session.id);
      expect(ctx.adapter.requests[0].messages[0].content).not.toContain("# Enabled skills");

      const updated = await ctx.engine.updateSession(session.id, { enabledSkills: ["review"] });
      expect(updated.enabledSkills).toEqual(["review"]);
      await ctx.engine.sendMessage(session.id, { text: "now use the skill" });
      await ctx.engine.waitForIdle(session.id);
      const system = ctx.adapter.requests[1].messages[0].content;
      expect(system).toContain("# Enabled skills");
      expect(system).toContain("## Skill: Review Checklist");
      expect(system).toContain("Always inspect error paths before approving.");
      expect(ctx.engine.getSession(session.id).enabledSkills).toEqual(["review"]);
    } finally {
      await ctx.cleanup();
    }
  });

  test("creates user and project skills through the engine", async () => {
    const ctx = await setupFake({ steps: [{ text: "ok" }] });
    try {
      const created = ctx.engine.createSkill({ name: "API Review", description: "Check API contracts", scope: "user" });
      expect(created).toMatchObject({ id: "api-review", name: "API Review", scope: "user", description: "Check API contracts" });
      expect(existsSync(created.path)).toBe(true);
      const project = ctx.engine.createSkill({ name: "Release", scope: "project", workspace: ctx.workspace, instructions: "Tag releases carefully." });
      expect(project.scope).toBe("project");
      const listed = ctx.engine.listSkills(ctx.workspace);
      expect(listed.skills.map((skill) => skill.id).sort()).toEqual(["api-review", "release"]);
      expect(listed.projectDir).toContain(path.join(".uncensoredcode", "skills"));
      expect(() => ctx.engine.createSkill({ name: "API Review" })).toThrow(/already exists/);
      expect(() => ctx.engine.createSkill({ name: "Project Only", scope: "project" })).toThrow(/workspace/);
    } finally {
      await ctx.cleanup();
    }
  });

  test("persists providers, secrets, config, and sessions across restarts", async () => {
    const ctx = await setupEngine({ secretStore: new MemorySecretStore() });
    const secrets = ctx.secrets;
    const home = ctx.home;
    try {
      await ctx.engine.createProvider({ id: "saved", name: "Saved Provider", kind: "uncensoredtokens", apiKey: "ut_live_persist", models: ["m1"], defaultModel: "m1" });
      ctx.engine.updateConfig({ swarmConcurrency: 2 });
      const session = await ctx.engine.createSession({ workspace: ctx.workspace });
      await ctx.engine.sendMessage(session.id, { text: "create hello.ts", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const before = ctx.engine.getSession(session.id);
      await ctx.engine.close();

      const events2: UncensoredCodeEvent[] = [];
      const engine2 = new UncensoredCodeEngine({ homeDir: home, secretStore: secrets });
      engine2.onEvent((event) => events2.push(event));
      await engine2.init();
      const providers = engine2.listProviders();
      expect(providers.map((p) => p.id)).toEqual(["saved"]);
      expect(providers[0].hasApiKey).toBe(true);
      expect(engine2.getConfig().config.swarmConcurrency).toBe(2);
      const restored = engine2.getSession(session.id);
      expect(restored.title).toBe(before.title);
      expect(restored.messages).toEqual(before.messages);
      expect(restored.usage).toEqual(before.usage);
      expect(restored.checkpoints).toEqual(before.checkpoints);
      expect(restored.undoneCount).toBe(0);
      expect(engine2.listSessions().length).toBe(1);
      await expect(engine2.createProvider({ id: "saved" })).rejects.toMatchObject({ code: "provider_exists" });
      await engine2.close();

      const engine3 = new UncensoredCodeEngine({ homeDir: home, secretStore: secrets });
      await engine3.init();
      await engine3.deleteProvider("saved");
      await engine3.close();
      const engine4 = new UncensoredCodeEngine({ homeDir: home, secretStore: secrets });
      await engine4.init();
      expect(engine4.listProviders()).toEqual([]);
      await expect(engine4.createSession({ workspace: ctx.workspace })).rejects.toMatchObject({ code: "no_providers" });
      await engine4.close();
    } finally {
      await ctx.cleanup();
    }
  });

  test("session stuck in running state after a crash is normalized to idle on load", async () => {
    const ctx = await setupEngine();
    const home = ctx.home;
    const secrets = ctx.secrets;
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace });
      await ctx.engine.close();
      const dbPath = path.join(home, "sessions.db");
      const { Database } = await import("bun:sqlite");
      const db = new Database(dbPath);
      const row = db.query("SELECT data FROM sessions WHERE id = ?").get(session.id) as { data: string };
      const data = JSON.parse(row.data) as Record<string, unknown>;
      data.status = "running";
      data.messages = [{ id: "m1", role: "user", content: "half done", createdAt: new Date().toISOString() }];
      db.query("UPDATE sessions SET data = ? WHERE id = ?").run(JSON.stringify(data), session.id);
      db.close();
      const engine2 = new UncensoredCodeEngine({ homeDir: home, secretStore: secrets });
      await engine2.init();
      const loaded = engine2.getSession(session.id);
      expect(loaded.status).toBe("idle");
      expect(loaded.messages.length).toBe(1);
      expect(loaded.usage).toEqual({ inputTokens: 0, outputTokens: 0, totalTokens: 0 });
      await engine2.close();
    } finally {
      await ctx.cleanup();
    }
  });

  test("read-only tool batches run in parallel while preserving transcript order", async () => {
    const ctx = await setupFake({
      steps: [
        {
          toolCalls: [
            { id: "r1", name: "read", arguments: JSON.stringify({ path: "a.txt" }) },
            { id: "r2", name: "read", arguments: JSON.stringify({ path: "b.txt" }) },
          ],
        },
        { text: "both read" },
      ],
    });
    try {
      writeFileSync(path.join(ctx.workspace, "a.txt"), "alpha\n");
      writeFileSync(path.join(ctx.workspace, "b.txt"), "beta\n");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "read both", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const events = ctx.events;
      const started = events.filter((event) => event.type === "tool.started");
      const completed = events.filter((event) => event.type === "tool.completed");
      expect(started.map((event) => event.type === "tool.started" && event.toolCallId)).toEqual(["r1", "r2"]);
      expect(completed.map((event) => event.type === "tool.completed" && event.toolCallId)).toEqual(["r1", "r2"]);
      const lastStartedIndex = events.findLastIndex((event) => event.type === "tool.started");
      const firstCompletedIndex = events.findIndex((event) => event.type === "tool.completed");
      expect(lastStartedIndex).toBeLessThan(firstCompletedIndex);
      const tools = ctx.engine.getSession(session.id).messages.filter((message) => message.role === "tool");
      expect(tools.map((message) => message.toolCallId)).toEqual(["r1", "r2"]);
      expect(tools[0]?.content).toContain("alpha");
      expect(tools[1]?.content).toContain("beta");
    } finally {
      await ctx.cleanup();
    }
  });

  test("bash output streams through tool.delta events and reuses the shell", async () => {
    const command =
      process.platform === "win32"
        ? "Write-Output first; Start-Sleep -Milliseconds 180; Write-Output second"
        : "echo first; sleep 0.18; echo second";
    const ctx = await setupFake({
      steps: [
        { toolCalls: [{ id: "b1", name: "bash", arguments: JSON.stringify({ command }) }] },
        { toolCalls: [{ id: "b2", name: "bash", arguments: JSON.stringify({ command: "echo third" }) }] },
        { text: "done" },
      ],
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "run commands", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const deltas = eventsOfType(ctx.events, "tool.delta");
      expect(deltas.some((event) => event.toolCallId === "b1" && event.delta.includes("first"))).toBe(true);
      const streamed = deltas.filter((event) => event.toolCallId === "b1").map((event) => event.delta).join("");
      expect(streamed).toContain("first");
      const tools = ctx.engine.getSession(session.id).messages.filter((message) => message.role === "tool");
      expect(tools).toHaveLength(2);
      expect(tools[0]?.content).toContain("first");
      expect(tools[0]?.content).toContain("second");
      expect(tools[1]?.content).toContain("third");
    } finally {
      await ctx.cleanup();
    }
  });

  test("subagent tool calls record their originating tool call id", async () => {
    const ctx = await setupFake({
      steps: (request) => {
        const system = request.messages[0]?.role === "system" ? request.messages[0].content : "";
        if (system.startsWith("You are an UncensoredCode subagent")) return { text: "Scanned the workspace." };
        const last = request.messages[request.messages.length - 1];
        if (last?.role === "tool") return { text: "subagent finished" };
        return {
          toolCalls: [
            {
              id: "call_sub_1",
              name: "subagent",
              arguments: JSON.stringify({ title: "Scan files", task: "List the workspace files.", access: "research" }),
            },
          ],
        };
      },
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "delegate the scan", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.subagents).toHaveLength(1);
      expect(final.subagents[0]?.toolCallId).toBe("call_sub_1");
      expect(final.subagents[0]?.status).toBe("done");
      expect(final.subagents[0]?.summary).toContain("Scanned the workspace.");
      expect(final.messages.some((message) => message.role === "assistant" && message.toolCalls?.some((call) => call.id === "call_sub_1"))).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  });

  test("close cancels active runs and releases resources", async () => {
    const ctx = await setupFake({ steps: [{ hang: true }] });
    const home = ctx.home;
    const secrets = ctx.secrets;
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "hang" });
      await waitForEventType(ctx.events, "message.started");
      await ctx.engine.close();
      const completed = eventsOfType(ctx.events, "run.completed");
      expect(completed.length).toBe(1);
      expect(completed[0].status).toBe("cancelled");
      expect(() => ctx.engine.listSessions()).toThrow("closed");
      const engine2 = new UncensoredCodeEngine({ homeDir: home, secretStore: secrets });
      await engine2.init();
      expect(engine2.getSession(session.id).status).toBe("idle");
      await engine2.close();
      await engine2.close();
    } finally {
      await ctx.cleanup();
    }
  });
});
