import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  PROVIDER_PRESETS,
  UNCENSOREDCODE_VERSION,
  approvalDecisionSchema,
  clearQueueSchema,
  compactSchema,
  completeChatGptAuthSchema,
  createProviderSchema,
  createSessionSchema,
  createSkillSchema,
  editMessageSchema,
  enqueueMessageSchema,
  retractMessageSchema,
  sendMessageSchema,
  startChatGptAuthSchema,
  startSubagentSchema,
  swarmSchema,
  updateConfigSchema,
  updateProviderSchema,
  updateSessionSchema,
  type ChatGptAuthFlowResponse,
  type HealthResponse,
  type ProvidersResponse,
  type SessionsResponse,
  type UncensoredCodeEvent,
  type UsageResponse,
} from "@uncensoredcode/protocol";
import { EngineError, UncensoredCodeEngine, checkForUpdate, type EngineOptions } from "@uncensoredcode/core";
import { ZodError, z } from "zod";

export interface DaemonOptions {
  homeDir?: string;
  token?: string;
  port?: number;
  hostname?: string;
  engine?: UncensoredCodeEngine;
  engineOptions?: EngineOptions;
  idleTimeout?: number;
  heartbeatMs?: number;
}

export interface DaemonHandle {
  engine: UncensoredCodeEngine;
  server: Bun.Server<undefined>;
  port: number;
  hostname: string;
  baseUrl: string;
  token: string;
  close(): Promise<void>;
}

interface SseClient {
  controller: ReadableStreamDefaultController<Uint8Array>;
  closed: boolean;
  unsubscribe: () => void;
  timer: ReturnType<typeof setInterval>;
}

const DEFAULT_HOSTNAME = "127.0.0.1";
const DEFAULT_HEARTBEAT_MS = 15000;
const DEFAULT_IDLE_TIMEOUT = 255;
const SSE_CONNECTED = ": connected\n\n";
const SSE_PING = ": ping\n\n";
const CORS_METHODS = "GET,POST,PATCH,DELETE,OPTIONS";
const CORS_HEADERS = "Authorization, Content-Type, Accept, Cache-Control";
const LOCAL_ORIGIN_PATTERN = new RegExp("^http://(localhost|127\\.0\\.0\\.1)(:\\d+)?$");
const FIXED_ORIGINS = new Set(["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost", "null"]);

export function generateToken(): string {
  return randomBytes(32).toString("hex");
}

function isAllowedOrigin(origin: string): boolean {
  return FIXED_ORIGINS.has(origin) || LOCAL_ORIGIN_PATTERN.test(origin);
}

function corsHeadersFor(request: Request): Record<string, string> {
  const origin = request.headers.get("origin");
  if (!origin) return {};
  if (!isAllowedOrigin(origin)) return { Vary: "Origin" };
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    Vary: "Origin",
  };
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function bearerToken(request: Request): string | undefined {
  const header = request.headers.get("authorization");
  if (!header) return undefined;
  const match = new RegExp("^Bearer\\s+(.+)$", "i").exec(header.trim());
  if (!match) return undefined;
  const value = match[1].trim();
  return value.length > 0 ? value : undefined;
}

function isAuthorized(request: Request, url: URL, expected: string, allowQueryToken: boolean): boolean {
  const header = request.headers.get("authorization");
  if (header !== null) {
    const provided = bearerToken(request);
    return provided !== undefined && safeEqual(provided, expected);
  }
  if (allowQueryToken) {
    const query = url.searchParams.get("token");
    if (query !== null && query.length > 0) return safeEqual(query, expected);
  }
  return false;
}

function normalizePath(pathname: string): string {
  if (pathname.length > 1) {
    const trimmed = pathname.replace(new RegExp("/+$"), "");
    return trimmed.length > 0 ? trimmed : "/";
  }
  return pathname;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new EngineError("Invalid URL encoding", "invalid_url", 400);
  }
}

function jsonResponse(data: unknown, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...cors,
    },
  });
}

function errorJson(
  status: number,
  message: string,
  code: string,
  cors: Record<string, string>,
  details?: unknown,
): Response {
  const error: { message: string; code: string; details?: unknown } = { message, code };
  if (details !== undefined) error.details = details;
  return jsonResponse({ error }, status, cors);
}

function zodFailure(err: unknown): { message: string; issues: unknown[] } | undefined {
  if (err instanceof ZodError) {
    return { message: err.issues[0]?.message ?? "Invalid input", issues: err.issues };
  }
  if (err && typeof err === "object" && (err as { name?: unknown }).name === "ZodError") {
    const issues = (err as { issues?: unknown }).issues;
    if (Array.isArray(issues)) {
      const first = issues[0] as { message?: unknown } | undefined;
      const message = first && typeof first.message === "string" ? first.message : "Invalid input";
      return { message, issues };
    }
  }
  return undefined;
}

function errorResponse(err: unknown, cors: Record<string, string>): Response {
  if (err instanceof EngineError) {
    const status = Number.isInteger(err.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
    return errorJson(status, err.message, err.code, cors, err.details);
  }
  const zod = zodFailure(err);
  if (zod) {
    return errorJson(400, zod.message, "validation_error", cors, zod.issues);
  }
  const stack = err instanceof Error ? err.stack ?? err.message : String(err);
  console.error(stack);
  return errorJson(500, "Internal error", "internal_error", cors);
}

async function readJsonBody(request: Request): Promise<unknown> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    throw new EngineError("Invalid JSON", "invalid_json", 400);
  }
  if (!text.trim()) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new EngineError("Invalid JSON", "invalid_json", 400);
  }
}

function formatBaseUrl(hostname: string, port: number): string {
  const host = hostname.includes(":") && !hostname.startsWith("[") ? `[${hostname}]` : hostname;
  return `http://${host}:${port}`;
}

export async function createDaemon(options: DaemonOptions = {}): Promise<DaemonHandle> {
  const startedAt = Date.now();
  const hostname = options.hostname?.trim() ? options.hostname.trim() : DEFAULT_HOSTNAME;
  const port = options.port ?? 0;
  const idleTimeout = options.idleTimeout ?? DEFAULT_IDLE_TIMEOUT;
  const heartbeatMs =
    options.heartbeatMs !== undefined && Number.isFinite(options.heartbeatMs) && options.heartbeatMs > 0
      ? Math.max(5, Math.floor(options.heartbeatMs))
      : DEFAULT_HEARTBEAT_MS;
  const token = options.token && options.token.length > 0 ? options.token : generateToken();
  const ownsEngine = options.engine === undefined;

  let engine: UncensoredCodeEngine;
  if (options.engine) {
    engine = options.engine;
    await engine.init();
  } else {
    const configuredHome = options.homeDir ?? options.engineOptions?.homeDir;
    const engineOptions: EngineOptions = { ...(options.engineOptions ?? {}) };
    if (configuredHome !== undefined) engineOptions.homeDir = configuredHome;
    engine = new UncensoredCodeEngine(engineOptions);
    try {
      await engine.init();
    } catch (err) {
      try {
        await engine.close();
      } catch {
        void 0;
      }
      throw err;
    }
  }

  const encoder = new TextEncoder();
  const sseClients = new Set<SseClient>();
  let closing = false;

  function cleanupClient(client: SseClient): void {
    if (client.closed) return;
    client.closed = true;
    clearInterval(client.timer);
    try {
      client.unsubscribe();
    } catch {
      void 0;
    }
    sseClients.delete(client);
  }

  function finishClient(client: SseClient): void {
    if (client.closed) {
      sseClients.delete(client);
      return;
    }
    cleanupClient(client);
    try {
      client.controller.close();
    } catch {
      void 0;
    }
  }

  function writeClient(client: SseClient, chunk: string): void {
    if (client.closed || closing) return;
    try {
      client.controller.enqueue(encoder.encode(chunk));
    } catch {
      cleanupClient(client);
    }
  }

  function openSse(cors: Record<string, string>): Response {
    let client: SseClient | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const unsubscribe = engine.onEvent((event: UncensoredCodeEvent) => {
          if (!client) return;
          writeClient(client, `id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`);
        });
        const timer = setInterval(() => {
          if (!client) return;
          writeClient(client, SSE_PING);
        }, heartbeatMs);
        const maybeUnref = timer as unknown as { unref?: () => void };
        if (typeof maybeUnref.unref === "function") maybeUnref.unref();
        const created: SseClient = { controller, closed: false, unsubscribe, timer };
        client = created;
        sseClients.add(created);
        if (closing) {
          finishClient(created);
          return;
        }
        writeClient(created, SSE_CONNECTED);
      },
      cancel() {
        if (client) cleanupClient(client);
      },
    });
    const headers: Record<string, string> = {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      ...cors,
    };
    return new Response(stream, { status: 200, headers });
  }

  function health(): HealthResponse {
    return {
      ok: true,
      name: "uncensoredcode",
      version: UNCENSOREDCODE_VERSION,
      uptimeMs: Math.max(0, Date.now() - startedAt),
      home: engine.getConfig().home,
    };
  }

  async function route(request: Request, cors: Record<string, string>): Promise<Response> {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    const pathname = normalizePath(url.pathname);

    if (method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          "Access-Control-Allow-Methods": CORS_METHODS,
          "Access-Control-Allow-Headers": CORS_HEADERS,
          "Access-Control-Max-Age": "600",
        },
      });
    }

    const rawSegments = pathname === "/" ? [] : pathname.slice(1).split("/");

    const hasAuthHeader = request.headers.get("authorization") !== null;

    if (rawSegments.length === 1 && rawSegments[0] === "health" && method === "GET") {
      if (hasAuthHeader && !isAuthorized(request, url, token, false)) return errorJson(401, "Unauthorized", "unauthorized", cors);
      return jsonResponse(health(), 200, cors);
    }

    if (rawSegments[0] !== "v1") {
      return errorJson(404, `No route for ${method} ${pathname}`, "not_found", cors);
    }

    if (rawSegments.length === 2 && rawSegments[1] === "health" && method === "GET") {
      if (hasAuthHeader && !isAuthorized(request, url, token, false)) return errorJson(401, "Unauthorized", "unauthorized", cors);
      return jsonResponse(health(), 200, cors);
    }

    const eventsRoute = rawSegments.length === 2 && rawSegments[1] === "events" && method === "GET";
    if (!isAuthorized(request, url, token, eventsRoute)) {
      return errorJson(401, "Unauthorized", "unauthorized", cors);
    }

    const segments = rawSegments.map(decodeSegment);
    const rest = segments.slice(1);
    const [resource, id, action, sub, extra] = rest;

    if (resource === "events" && rest.length === 1 && method === "GET") {
      return openSse(cors);
    }

    if (resource === "usage" && rest.length === 1 && method === "GET") {
      const payload: UsageResponse = await engine.getUsage(url.searchParams.get("providerId") ?? undefined);
      return jsonResponse(payload, 200, cors);
    }

    if (resource === "update" && id === "check" && rest.length === 2 && method === "GET") {
      const force = url.searchParams.get("force") === "1" || url.searchParams.get("force") === "true";
      const payload = await checkForUpdate({ force });
      return jsonResponse(payload, 200, cors);
    }

    if (resource === "auth" && id === "chatgpt") {
      if (rest.length === 2 && method === "POST") {
        const input = startChatGptAuthSchema.parse(await readJsonBody(request));
        return jsonResponse(await engine.startChatGptAuth(input), 201, cors);
      }
      if (rest.length === 3 && action && method === "GET") {
        const payload: ChatGptAuthFlowResponse = engine.getChatGptAuth(action);
        return jsonResponse(payload, 200, cors);
      }
      if (rest.length === 4 && action && sub === "complete" && method === "POST") {
        const input = completeChatGptAuthSchema.parse(await readJsonBody(request));
        const payload: ChatGptAuthFlowResponse = await engine.completeChatGptAuth(action, input);
        return jsonResponse(payload, 200, cors);
      }
      if (rest.length === 4 && action && sub === "cancel" && method === "POST") {
        return jsonResponse(engine.cancelChatGptAuth(action), 200, cors);
      }
    }

    if (resource === "config" && rest.length === 1) {
      if (method === "GET") {
        return jsonResponse(engine.getConfig(), 200, cors);
      }
      if (method === "PATCH") {
        const input = updateConfigSchema.parse(await readJsonBody(request));
        engine.updateConfig(input);
        return jsonResponse(engine.getConfig(), 200, cors);
      }
    }

    if (resource === "ut") {
      const noStoreCors = { ...cors, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
      if (rest.length === 3 && id === "connect" && action === "start" && method === "POST") {
        const schema = z.object({
          mode: z.enum(["pkce", "device"]).optional(),
          clientLabel: z.string().trim().min(1).max(64).optional(),
          baseUrl: z.string().trim().url().max(256).optional(),
        });
        const body = schema.parse(await readJsonBody(request));
        return jsonResponse(await engine.startUtConnect(body), 201, noStoreCors);
      }
      if (rest.length === 3 && id === "connect" && action === "status" && method === "GET") {
        const flowId = z.string().uuid().parse(url.searchParams.get("id") ?? "");
        return jsonResponse(await engine.getUtConnectStatus(flowId), 200, noStoreCors);
      }
      if (rest.length === 2 && id === "entitlements" && method === "GET") {
        const providerId = z.string().trim().min(1).max(128).parse(url.searchParams.get("providerId") ?? "");
        const refresh = url.searchParams.get("refresh") === "1";
        return jsonResponse(await engine.getUtEntitlements(providerId, refresh), 200, noStoreCors);
      }
      if (rest.length === 2 && id === "handoff" && method === "POST") {
        const schema = z.object({
          providerId: z.string().trim().min(1).max(128),
          target: z.enum(["subscription", "wallet", "keys", "dashboard"]).default("subscription"),
          model: z.string().trim().max(120).regex(/^[a-zA-Z0-9._:/-]*$/).optional(),
        });
        const body = schema.parse(await readJsonBody(request));
        return jsonResponse(await engine.createUtHandoff(body.providerId, body.target, body.model), 201, noStoreCors);
      }
      if (rest.length === 2 && id === "signin-key" && method === "GET") {
        const providerId = z.string().trim().min(1).max(128).parse(url.searchParams.get("providerId") ?? "");
        const reveal = url.searchParams.get("reveal") === "1";
        return jsonResponse(await engine.getUtSignInKey(providerId, reveal), 200, noStoreCors);
      }
    }

    if (resource === "providers") {
      if (rest.length === 1) {
        if (method === "GET") {
          const payload: ProvidersResponse = { providers: engine.listProviders(), presets: PROVIDER_PRESETS };
          return jsonResponse(payload, 200, cors);
        }
        if (method === "POST") {
          const input = createProviderSchema.parse(await readJsonBody(request));
          const created = await engine.createProvider(input);
          return jsonResponse(created, 201, cors);
        }
      } else if (rest.length === 2 && id) {
        if (method === "PATCH") {
          const input = updateProviderSchema.parse(await readJsonBody(request));
          const updated = await engine.updateProvider(id, input);
          return jsonResponse(updated, 200, cors);
        }
        if (method === "DELETE") {
          await engine.deleteProvider(id);
          return jsonResponse({ ok: true }, 200, cors);
        }
      } else if (rest.length === 3 && id && action === "test" && method === "POST") {
        return jsonResponse(await engine.testProvider(id), 200, cors);
      } else if (rest.length === 3 && id && action === "models" && method === "GET") {
        return jsonResponse(await engine.listProviderModels(id), 200, cors);
      } else if (rest.length === 3 && id && action === "thinking" && method === "GET") {
        return jsonResponse(await engine.getThinkingSupport(id, url.searchParams.get("model") ?? undefined), 200, cors);
      }
    }

    if (resource === "skills" && rest.length === 1) {
      if (method === "GET") {
        return jsonResponse(engine.listSkills(url.searchParams.get("workspace") ?? undefined), 200, cors);
      }
      if (method === "POST") {
        const input = createSkillSchema.parse(await readJsonBody(request));
        return jsonResponse(engine.createSkill(input), 201, cors);
      }
    }

    if (resource === "fs" && rest.length === 2 && id === "directories" && method === "GET") {
      return jsonResponse(engine.listDirectories(url.searchParams.get("path") ?? undefined), 200, cors);
    }

    if (resource === "sessions") {
      if (rest.length === 1) {
        if (method === "GET") {
          const payload: SessionsResponse = { sessions: engine.listSessions() };
          return jsonResponse(payload, 200, cors);
        }
        if (method === "POST") {
          const input = createSessionSchema.parse(await readJsonBody(request));
          const session = await engine.createSession(input);
          return jsonResponse(session, 201, cors);
        }
      } else if (rest.length === 2 && id) {
        if (method === "GET") {
          return jsonResponse(engine.getSession(id), 200, cors);
        }
        if (method === "PATCH") {
          const input = updateSessionSchema.parse(await readJsonBody(request));
          const session = await engine.updateSession(id, input);
          return jsonResponse(session, 200, cors);
        }
        if (method === "DELETE") {
          await engine.deleteSession(id);
          return jsonResponse({ ok: true }, 200, cors);
        }
      } else if (rest.length === 3 && id && action === "agents" && method === "GET") {
        return jsonResponse({ subagents: engine.listSubagents(id) }, 200, cors);
      } else if (rest.length === 3 && id && action === "changes" && method === "GET") {
        const scope = url.searchParams.get("scope") === "run" ? "run" : "session";
        return jsonResponse(await engine.getSessionChanges(id, scope), 200, cors);
      } else if (rest.length === 3 && id && method === "POST") {
        if (action === "messages") {
          const input = sendMessageSchema.parse(await readJsonBody(request));
          return jsonResponse(await engine.sendMessage(id, input), 200, cors);
        }
        if (action === "compact") {
          const input = compactSchema.parse(await readJsonBody(request));
          return jsonResponse(await engine.compact(id, input), 200, cors);
        }
        if (action === "retract") {
          const input = retractMessageSchema.parse(await readJsonBody(request));
          return jsonResponse(await engine.retractMessage(id, input), 200, cors);
        }
        if (action === "edit") {
          const input = editMessageSchema.parse(await readJsonBody(request));
          return jsonResponse(await engine.editMessage(id, input), 200, cors);
        }
        if (action === "undo") {
          return jsonResponse(await engine.undo(id), 200, cors);
        }
        if (action === "redo") {
          return jsonResponse(await engine.redo(id), 200, cors);
        }
        if (action === "cancel") {
          await engine.cancel(id);
          return jsonResponse({ ok: true }, 200, cors);
        }
        if (action === "swarm") {
          const input = swarmSchema.parse(await readJsonBody(request));
          return jsonResponse(await engine.runSwarm(id, input), 200, cors);
        }
        if (action === "queue") {
          const input = enqueueMessageSchema.parse(await readJsonBody(request));
          return jsonResponse(await engine.enqueueMessage(id, input), 201, cors);
        }
        if (action === "agents") {
          const input = startSubagentSchema.parse(await readJsonBody(request));
          return jsonResponse(await engine.startSubagent(id, input), 201, cors);
        }
      } else if (rest.length === 4 && id && action === "queue" && sub && method === "DELETE") {
        await engine.removeQueueItem(id, sub);
        return jsonResponse({ ok: true }, 200, cors);
      } else if (rest.length === 4 && id && action === "queue" && sub === "clear" && method === "POST") {
        const input = clearQueueSchema.parse(await readJsonBody(request));
        return jsonResponse({ queue: engine.clearQueue(id, input) }, 200, cors);
      } else if (rest.length === 4 && id && action === "queue" && sub === "resume" && method === "POST") {
        await engine.resumeQueue(id);
        return jsonResponse({ ok: true }, 200, cors);
      } else if (rest.length === 4 && id && action === "agents" && sub && method === "GET") {
        return jsonResponse(engine.getSubagent(id, sub), 200, cors);
      } else if (rest.length === 5 && id && action === "agents" && sub && extra === "cancel" && method === "POST") {
        return jsonResponse({ subagent: engine.cancelSubagent(id, sub) }, 200, cors);
      } else if (rest.length === 5 && id && action === "agents" && sub && extra === "retry" && method === "POST") {
        return jsonResponse(await engine.retrySubagent(id, sub), 200, cors);
      } else if (rest.length === 5 && id && action === "queue" && sub && extra === "retry" && method === "POST") {
        return jsonResponse(await engine.retryQueueItem(id, sub), 200, cors);
      }
    }

    if (resource === "approvals" && rest.length === 2 && id && method === "POST") {
      const input = approvalDecisionSchema.parse(await readJsonBody(request));
      await engine.resolveApproval(id, input.decision);
      return jsonResponse({ ok: true }, 200, cors);
    }

    return errorJson(404, `No route for ${method} ${pathname}`, "not_found", cors);
  }

  let server: Bun.Server<undefined>;
  try {
    server = Bun.serve({
      hostname,
      port,
      idleTimeout,
      async fetch(request: Request): Promise<Response> {
        const cors = corsHeadersFor(request);
        try {
          return await route(request, cors);
        } catch (err) {
          return errorResponse(err, cors);
        }
      },
    });
  } catch (err) {
    if (ownsEngine) {
      try {
        await engine.close();
      } catch {
        void 0;
      }
    }
    throw err;
  }

  const actualPort = server.port ?? port;
  const baseUrl = formatBaseUrl(hostname, actualPort);
  let closePromise: Promise<void> | undefined;

  function close(): Promise<void> {
    if (closePromise) return closePromise;
    closing = true;
    closePromise = (async () => {
      for (const client of [...sseClients]) finishClient(client);
      sseClients.clear();
      try {
        await server.stop(true);
      } catch {
        void 0;
      }
      if (ownsEngine) {
        try {
          await engine.close();
        } catch {
          void 0;
        }
      }
    })();
    return closePromise;
  }

  return {
    engine,
    server,
    port: actualPort,
    hostname,
    baseUrl,
    token,
    close,
  };
}
