import {
  DEFAULT_CONFIG,
  type ApprovalDecision,
  type HealthResponse,
  type Message,
  type Plan,
  type Session,
  type UncensoredCodeEvent,
  type UncensoredCodeEventInput,
} from "@uncensoredcode/protocol";

export interface RecordedRequest {
  method: string;
  path: string;
  search: string;
  authorization: string | null;
  contentType: string | null;
  body: string;
  json: unknown;
}

export type SseHandler = (request: Request, recorded: RecordedRequest) => Response | Promise<Response>;

export interface FakeDaemon {
  baseUrl: string;
  port: number;
  token: string;
  requests: RecordedRequest[];
  sse: SseHandler;
  stop: () => void;
}

export function makeEvent<K extends UncensoredCodeEvent["type"]>(
  type: K,
  payload: Omit<Extract<UncensoredCodeEvent, { type: K }>, "id" | "seq" | "ts" | "type">,
  seq = 1,
): Extract<UncensoredCodeEvent, { type: K }> {
  return {
    id: `evt-${seq}`,
    seq,
    ts: new Date(1_700_000_000_000 + seq * 1000).toISOString(),
    type,
    ...payload,
  } as Extract<UncensoredCodeEvent, { type: K }>;
}

export function formatSse(event: UncensoredCodeEventInput | Record<string, unknown>, id?: string): string {
  const lines: string[] = [];
  if (id) lines.push(`id: ${id}`);
  lines.push(`data: ${JSON.stringify(event)}`);
  return `${lines.join("\n")}\n\n`;
}

export function sampleSession(id = "sess-1", overrides: Partial<Session> = {}): Session {
  const now = new Date(1_700_000_000_000).toISOString();
  return {
    id,
    title: "Test session",
    workspace: "C:\\work\\demo",
    mode: "build",
    status: "idle",
    providerId: "mock",
    modelId: "demo",
    createdAt: now,
    updatedAt: now,
    usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    messageCount: 0,
    messages: [],
    compactions: [],
    checkpoints: [],
    pinnedFacts: [],
    enabledSkills: [],
    undoneCount: 0,
    ...overrides,
  };
}

export function samplePlan(overrides: Partial<Plan> = {}): Plan {
  const now = new Date(1_700_000_000_000).toISOString();
  return {
    id: "plan-1",
    goal: "Ship the thing",
    summary: "A short plan",
    tasks: [
      {
        id: "t1",
        title: "Write code",
        description: "Write the code",
        status: "pending",
      },
    ],
    risks: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

export function sampleMessage(id: string, overrides: Partial<Message> = {}): Message {
  return {
    id,
    role: "assistant",
    content: "hello",
    createdAt: new Date(1_700_000_000_000).toISOString(),
    ...overrides,
  };
}

export function startFakeDaemon(token = "secret-token"): FakeDaemon {
  const requests: RecordedRequest[] = [];
  let sse: SseHandler = () => new Response("", { status: 200, headers: { "content-type": "text/event-stream" } });

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 30,
    async fetch(request) {
      const url = new URL(request.url);
      const bodyText = request.method === "GET" || request.method === "HEAD" ? "" : await request.text();
      let json: unknown = undefined;
      if (bodyText) {
        try {
          json = JSON.parse(bodyText);
        } catch {
          json = undefined;
        }
      }
      const recorded: RecordedRequest = {
        method: request.method,
        path: url.pathname,
        search: url.search,
        authorization: request.headers.get("authorization"),
        contentType: request.headers.get("content-type"),
        body: bodyText,
        json,
      };
      requests.push(recorded);

      const health: HealthResponse = {
        ok: true,
        name: "uncensoredcode",
        version: "0.1.0-test",
        uptimeMs: 42,
        home: "/tmp/uncensoredcode-home",
      };

      if (url.pathname === "/health" && request.method === "GET") {
        return Response.json(health);
      }

      const authorized = request.headers.get("authorization") === `Bearer ${token}`;
      if (!authorized) {
        return Response.json({ error: { message: "Invalid or missing token", code: "UNAUTHORIZED" } }, { status: 401 });
      }

      if (url.pathname === "/v1/health" && request.method === "GET") {
        return Response.json(health);
      }

      if (url.pathname === "/v1/events" && request.method === "GET") {
        return sse(request, recorded);
      }

      if (url.pathname === "/v1/config" && request.method === "GET") {
        return Response.json({ config: DEFAULT_CONFIG, home: "/tmp/uncensoredcode-home", version: "0.1.0-test" });
      }
      if (url.pathname === "/v1/config" && request.method === "PATCH") {
        const patch = (json ?? {}) as Record<string, unknown>;
        return Response.json({
          config: { ...DEFAULT_CONFIG, ...patch },
          home: "/tmp/uncensoredcode-home",
          version: "0.1.0-test",
        });
      }

      if (url.pathname === "/v1/providers" && request.method === "GET") {
        return Response.json({ providers: [], presets: [] });
      }
      if (url.pathname === "/v1/providers" && request.method === "POST") {
        const input = (json ?? {}) as Record<string, unknown>;
        const now = new Date(1_700_000_000_000).toISOString();
        return Response.json({
          id: (input.id as string) ?? "custom",
          name: (input.name as string) ?? "Custom",
          kind: (input.kind as string) ?? "openai-compatible",
          preset: (input.preset as string) ?? "custom",
          baseUrl: (input.baseUrl as string) ?? "http://127.0.0.1:8000/v1",
          hasApiKey: Boolean(input.apiKey),
          models: [],
          createdAt: now,
          updatedAt: now,
        });
      }
      const providerMatch = url.pathname.match(/^\/v1\/providers\/([^/]+)(\/test|\/models)?$/);
      if (providerMatch) {
        const id = decodeURIComponent(providerMatch[1]);
        const sub = providerMatch[2];
        if (sub === "/test" && request.method === "POST") {
          return Response.json({ ok: true, message: `Connected to ${id}`, latencyMs: 12, models: [] });
        }
        if (sub === "/models" && request.method === "GET") {
          return Response.json({
            models: [
              {
                id: `${id}-model`,
                name: `${id} model`,
                contextWindow: 32768,
                capabilities: { tools: true, reasoning: false, vision: false, streaming: true },
              },
            ],
            source: "preset",
          });
        }
        if (!sub && request.method === "PATCH") {
          return Response.json({
            id,
            name: "Updated",
            kind: "openai-compatible",
            preset: "custom",
            baseUrl: "http://127.0.0.1:8000/v1",
            hasApiKey: false,
            models: [],
            createdAt: new Date(1_700_000_000_000).toISOString(),
            updatedAt: new Date(1_700_000_000_000).toISOString(),
          });
        }
        if (!sub && request.method === "DELETE") {
          return new Response(null, { status: 204 });
        }
      }

      if (url.pathname === "/v1/sessions" && request.method === "GET") {
        return Response.json({ sessions: [] });
      }
      if (url.pathname === "/v1/sessions" && request.method === "POST") {
        const input = (json ?? {}) as Record<string, unknown>;
        return Response.json(
          sampleSession("sess-new", {
            workspace: (input.workspace as string) ?? "C:\\work\\demo",
            title: (input.title as string) ?? "New session",
            mode: (input.mode as "build" | "plan") ?? "build",
            providerId: (input.providerId as string) ?? "mock",
            modelId: (input.modelId as string) ?? "demo",
          }),
        );
      }

      const sessionMatch = url.pathname.match(
        /^\/v1\/sessions\/([^/]+)(?:\/(messages|plan\/approve|compact|undo|redo|cancel|swarm))?$/,
      );
      if (sessionMatch) {
        const id = decodeURIComponent(sessionMatch[1]);
        const action = sessionMatch[2];
        if (id === "missing") {
          return Response.json(
            { error: { message: "Session not found", code: "SESSION_NOT_FOUND", details: { id } } },
            { status: 404 },
          );
        }
        if (id === "text-error") {
          return new Response("boom", { status: 500, statusText: "Internal Server Error" });
        }
        if (id === "empty") {
          return new Response(null, { status: 204 });
        }
        if (id === "bad-json") {
          return new Response("not json at all", { status: 200, headers: { "content-type": "application/json" } });
        }
        if (id === "string-error") {
          return Response.json({ error: "plain error string" }, { status: 400 });
        }
        if (!action && request.method === "GET") {
          return Response.json(
            sampleSession(id, {
              messages: [sampleMessage("m1", { role: "user", content: "hi" })],
              messageCount: 1,
            }),
          );
        }
        if (!action && request.method === "PATCH") {
          const input = (json ?? {}) as Record<string, unknown>;
          return Response.json(sampleSession(id, { title: (input.title as string) ?? "Patched" }));
        }
        if (!action && request.method === "DELETE") {
          return Response.json({ ok: true });
        }
        if (action === "messages" && request.method === "POST") {
          return Response.json({ sessionId: id, runId: "run-1" });
        }
        if (action === "compact" && request.method === "POST") {
          return Response.json({
            compaction: {
              id: "cmp-1",
              reason: "manual",
              summary: {
                goal: "g",
                constraints: [],
                decisions: [],
                files: [],
                changes: [],
                tests: [],
                openTasks: [],
                keyFacts: [],
              },
              beforeTokens: 1000,
              afterTokens: 200,
              removedMessageCount: 4,
              createdAt: new Date(1_700_000_000_000).toISOString(),
            },
            session: sampleSession(id),
          });
        }
        if (action === "undo" && request.method === "POST") {
          return Response.json({ session: sampleSession(id), restored: true });
        }
        if (action === "redo" && request.method === "POST") {
          return Response.json({ session: sampleSession(id), restored: false });
        }
        if (action === "cancel" && request.method === "POST") {
          return Response.json({ ok: true });
        }
        if (action === "swarm" && request.method === "POST") {
          return Response.json({ sessionId: id, runId: "swarm-run-1" });
        }
      }

      const approvalMatch = url.pathname.match(/^\/v1\/approvals\/([^/]+)$/);
      if (approvalMatch && request.method === "POST") {
        const decision = ((json ?? {}) as { decision?: ApprovalDecision }).decision;
        return Response.json({ ok: true, decision: decision ?? null });
      }

      return Response.json({ error: { message: `No route for ${request.method} ${url.pathname}`, code: "NOT_FOUND" } }, { status: 404 });
    },
  });

  return {
    baseUrl: `http://127.0.0.1:${server.port}`,
    port: server.port ?? 0,
    token,
    requests,
    get sse() {
      return sse;
    },
    set sse(handler: SseHandler) {
      sse = handler;
    },
    stop: () => {
      server.stop(true);
    },
  };
}

export async function waitFor(predicate: () => boolean, timeoutMs = 3000, label = "condition"): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

export async function freePort(): Promise<number> {
  const probe = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Response("probe"),
  });
  const port = probe.port ?? 0;
  probe.stop(true);
  return port;
}
