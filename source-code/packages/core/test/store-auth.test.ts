import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import type { ProviderConfig, UncensoredCodeEvent } from "@uncensoredcode/protocol";
import { UncensoredCodeEngine } from "../src";
import { FallbackSecretStore, PROVIDERS_FILE, SECRETS_FILE, saveConfig, writeProvidersFile } from "../src/store";
import { MemorySecretStore, createFakeAdapter, waitFor } from "./helpers";

function withTempDir(fn: (dir: string) => void | Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "uc-store-auth-"));
  return Promise.resolve(fn(dir)).finally(() => {
    rmSync(dir, { recursive: true, force: true });
  });
}

describe("FallbackSecretStore", () => {
  test("falls through to secrets.json when OS keychain returns empty without throwing", async () => {
    await withTempDir(async (dir) => {
      const secretsFile = path.join(dir, SECRETS_FILE);
      writeFileSync(secretsFile, JSON.stringify({ deepseek: "sk-from-file" }), "utf8");

      const bunObj = Bun as { secrets?: unknown };
      const original = bunObj.secrets;
      const storeMap = new Map<string, string>();
      bunObj.secrets = {
        get: async ({ name }: { name: string }) => storeMap.get(name) ?? null,
        set: async ({ name, value }: { name: string; value: string }) => {
          storeMap.set(name, value);
        },
        delete: async ({ name }: { name: string }) => {
          storeMap.delete(name);
        },
      };
      try {
        const store = new FallbackSecretStore(secretsFile);
        expect(await store.get("deepseek")).toBe("sk-from-file");

        // Writing a new key to the OS keychain should remove the stale copy in secrets.json.
        await store.set("deepseek", "sk-from-keychain");
        expect(await store.get("deepseek")).toBe("sk-from-keychain");
        const remaining = JSON.parse(readFileSync(secretsFile, "utf8")) as Record<string, string>;
        expect(remaining.deepseek).toBeUndefined();

        // Deleting removes from both OS keychain and secrets.json.
        await store.delete("deepseek");
        expect(await store.get("deepseek")).toBeUndefined();
      } finally {
        bunObj.secrets = original;
      }
    });
  });

  test("returns keychain value when present even if secrets.json also has an entry", async () => {
    await withTempDir(async (dir) => {
      const secretsFile = path.join(dir, SECRETS_FILE);
      writeFileSync(secretsFile, JSON.stringify({ openai: "sk-old" }), "utf8");

      const bunObj = Bun as { secrets?: unknown };
      const original = bunObj.secrets;
      bunObj.secrets = {
        get: async () => "sk-new",
        set: async () => undefined,
        delete: async () => undefined,
      };
      try {
        const store = new FallbackSecretStore(secretsFile);
        expect(await store.get("openai")).toBe("sk-new");
      } finally {
        bunObj.secrets = original;
      }
    });
  });
});

describe("atomic persistence and corrupt providers backup", () => {
  test("writeProvidersFile and saveConfig leave no temp files behind", async () => {
    await withTempDir((dir) => {
      const provider: ProviderConfig = {
        id: "deepseek",
        name: "DeepSeek",
        kind: "openai-compatible",
        preset: "deepseek",
        baseUrl: "https://api.deepseek.com/v1",
        models: ["deepseek-chat"],
        defaultModel: "deepseek-chat",
        apiKey: "sk-should-not-be-written",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      };
      writeProvidersFile(dir, [provider]);
      saveConfig(dir, {
        version: 1,
        theme: "dark",
        permissions: {
          read: "allow",
          glob: "allow",
          grep: "allow",
          web_search: "allow",
          web_fetch: "allow",
          write: "ask",
          edit: "ask",
          bash: "ask",
        },
        compaction: { enabled: true, threshold: 0.85, reservedOutputTokens: 4096 },
        swarmConcurrency: 3,
      });

      const files = readdirSync(dir);
      expect(files.some((f) => f.endsWith(".tmp"))).toBe(false);
      const saved = JSON.parse(readFileSync(path.join(dir, PROVIDERS_FILE), "utf8")) as Array<Record<string, unknown>>;
      expect(saved).toHaveLength(1);
      expect(saved[0].apiKey).toBeUndefined();
    });
  });

  test("loadProviders backs up unreadable providers.json instead of silently losing it", async () => {
    await withTempDir(async (dir) => {
      const broken = "{ invalid json";
      writeFileSync(path.join(dir, PROVIDERS_FILE), broken, "utf8");

      const events: UncensoredCodeEvent[] = [];
      const engine = new UncensoredCodeEngine({
        homeDir: dir,
        secretStore: new MemorySecretStore(),
      });
      engine.onEvent((event) => events.push(event));
      await engine.init();
      try {
        const files = readdirSync(dir);
        const backup = files.find((f) => f.startsWith(`${PROVIDERS_FILE}.corrupt.`));
        expect(backup).toBeDefined();
        expect(readFileSync(path.join(dir, backup!), "utf8")).toBe(broken);
        const warning = events.find((e) => e.type === "notice" && e.message.includes(backup!));
        expect(warning).toBeDefined();
        expect(existsSync(path.join(dir, PROVIDERS_FILE))).toBe(true);
      } finally {
        await engine.close();
      }
    });
  });
});

describe("missing API key pre-flight check", () => {
  test("fails fast with missing_api_key for cloud presets before hitting network", async () => {
    await withTempDir(async (dir) => {
      let streamCalls = 0;
      const events: UncensoredCodeEvent[] = [];
      const engine = new UncensoredCodeEngine({
        homeDir: dir,
        secretStore: new MemorySecretStore(),
        providerFactory: (config) => {
          const base = createFakeAdapter(config, { steps: [{ text: "ok" }] });
          return {
            ...base,
            async *stream(request, signal) {
              streamCalls += 1;
              yield* base.stream(request, signal);
            },
          };
        },
      });
      engine.onEvent((event) => events.push(event));
      await engine.init();
      try {
        await engine.createProvider({
          id: "deepseek",
          name: "DeepSeek",
          kind: "openai-compatible",
          preset: "deepseek",
          baseUrl: "https://api.deepseek.com/v1",
          models: ["deepseek-chat"],
          defaultModel: "deepseek-chat",
        });
        const session = await engine.createSession({
          workspace: dir,
          providerId: "deepseek",
          modelId: "deepseek-chat",
        });
        await engine.sendMessage(session.id, { text: "Hello" });
        await waitFor(() => events.some((e) => e.type === "run.completed" && e.sessionId === session.id));

        expect(streamCalls).toBe(0);
        const errEvent = events.find((e) => e.type === "error" && e.sessionId === session.id);
        expect(errEvent?.type === "error" && errEvent.code).toBe("missing_api_key");
        expect(errEvent?.type === "error" && errEvent.message).toContain("no API key configured");
      } finally {
        await engine.close();
      }
    });
  });

  test("allows custom local endpoints with no API key", async () => {
    await withTempDir(async (dir) => {
      let streamCalls = 0;
      const events: UncensoredCodeEvent[] = [];
      const engine = new UncensoredCodeEngine({
        homeDir: dir,
        secretStore: new MemorySecretStore(),
        providerFactory: (config) => {
          const base = createFakeAdapter(config, { steps: [{ text: "local ok" }] });
          return {
            ...base,
            async *stream(request, signal) {
              streamCalls += 1;
              yield* base.stream(request, signal);
            },
          };
        },
      });
      engine.onEvent((event) => events.push(event));
      await engine.init();
      try {
        await engine.createProvider({
          id: "local-llm",
          name: "Local LLM",
          kind: "openai-compatible",
          preset: "custom",
          baseUrl: "http://127.0.0.1:11434/v1",
          models: ["llama3"],
          defaultModel: "llama3",
        });
        const session = await engine.createSession({
          workspace: dir,
          providerId: "local-llm",
          modelId: "llama3",
        });
        await engine.sendMessage(session.id, { text: "Hello" });
        await waitFor(() => events.some((e) => e.type === "run.completed" && e.sessionId === session.id));

        expect(streamCalls).toBe(1);
        const completed = events.find((e) => e.type === "run.completed" && e.sessionId === session.id);
        expect(completed?.type === "run.completed" && completed.status).toBe("completed");
      } finally {
        await engine.close();
      }
    });
  });
});
