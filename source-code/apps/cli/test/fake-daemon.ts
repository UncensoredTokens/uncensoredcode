import {
  DEFAULT_CONFIG,
  PROVIDER_PRESETS,
  parseSkillDocument,
  type ApprovalDecision,
  type ApprovalRequest,
  type CompactionRecord,
  type HealthResponse,
  type Message,
  type ModelInfo,
  type ModelListResult,
  type PermissionToolName,
  type Plan,
  type ProviderSummary,
  type Session,
  type SessionQueueItem,
  type SkillInfo,
  type SubagentMessage,
  type SubagentSummary,
  type UncensoredCodeConfig,
  type UncensoredCodeEvent,
  type UncensoredCodeEventInput,
} from "@uncensoredcode/protocol";

export interface FakeMessageContext {
  session: Session;
  runId: string;
  text: string;
  mode: "build" | "plan";
  autoApprove: boolean;
  setTitle: (title: string) => void;
  emit: (event: UncensoredCodeEventInput) => UncensoredCodeEvent | undefined;
  deltas: (messageId: string, chunks: string[], delayMs?: number, reasoning?: string[]) => Promise<void>;
  assistantMessage: (messageId: string, content: string, extra?: Partial<Message>) => Message;
  requestApproval: (approval: Omit<ApprovalRequest, "sessionId" | "runId" | "createdAt">) => Promise<ApprovalDecision>;
  finish: (status?: "completed" | "cancelled" | "error", error?: string) => void;
  sleep: (ms: number) => Promise<void>;
}

export interface FakeDaemonHandlers {
  onMessage?: (ctx: FakeMessageContext) => Promise<void> | void;
  onSwarm?: (ctx: FakeMessageContext) => Promise<void> | void;
  onPlanApproved?: (ctx: FakeMessageContext) => Promise<void> | void;
  /** When provided, takes over POST /v1/sessions/:id/cancel instead of the default auto-completion. */
  onCancel?: (session: Session) => Promise<void> | void;
}

export interface FakeCliDaemon {
  baseUrl: string;
  port: number;
  token: string;
  requests: Array<{ method: string; path: string; body: unknown; authorization: string | null }>;
  sessions: Map<string, Session>;
  approvals: Array<{ id: string; decision: ApprovalDecision }>;
  emit: (event: UncensoredCodeEventInput) => UncensoredCodeEvent;
  stop: () => void;
}

const encoder = new TextEncoder();

function iso(offsetMs = 0): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

function sampleModels(providerId: string): ModelInfo[] {
  return [
    {
      id: `${providerId}-small`,
      name: `${providerId} small`,
      providerId,
      contextWindow: 32768,
      maxOutputTokens: 4096,
      inputPrice: 0.1,
      outputPrice: 0.2,
      capabilities: { tools: true, reasoning: false, vision: false, streaming: true },
      description: "Fast small model",
    },
    {
      id: `${providerId}-large`,
      name: `${providerId} large`,
      providerId,
      contextWindow: 128000,
      maxOutputTokens: 16384,
      inputPrice: 1.5,
      outputPrice: 4,
      capabilities: { tools: true, reasoning: true, vision: true, streaming: true },
      description: "Capable large model with reasoning",
    },
  ];
}

function makeProvider(id: string, name: string, kind: ProviderSummary["kind"], baseUrl: string, hasApiKey: boolean): ProviderSummary {
  return {
    id,
    name,
    kind,
    preset: kind === "mock" ? "mock" : "custom",
    baseUrl,
    hasApiKey,
    models: sampleModels(id).map((model) => model.id),
    defaultModel: `${id}-small`,
    createdAt: iso(),
    updatedAt: iso(),
  };
}

export function startFakeCliDaemon(options: { token?: string; handlers?: FakeDaemonHandlers } = {}): FakeCliDaemon {
  const token = options.token ?? "cli-test-token";
  const handlers = options.handlers ?? {};
  const requests: FakeCliDaemon["requests"] = [];
  const sessions = new Map<string, Session>();
  const skills: SkillInfo[] = [];
  const subagentDetails = new Map<string, SubagentMessage[]>();
  const approvals: FakeCliDaemon["approvals"] = [];
  const approvalResolvers = new Map<string, (decision: ApprovalDecision) => void>();
  const approvalSessions = new Map<string, string>();
  const sseClients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  let seq = 0;
  let sessionCounter = 0;
  let providerCounter = 0;
  let runCounter = 0;
  let config: UncensoredCodeConfig = { ...DEFAULT_CONFIG, defaultProviderId: "demo", defaultModelId: "demo-small" };
  const providers = new Map<string, ProviderSummary>();
  providers.set("demo", makeProvider("demo", "UncensoredCode Demo", "mock", "mock://demo", false));

  const broadcast = (event: UncensoredCodeEvent) => {
    const payload = encoder.encode(`data: ${JSON.stringify(event)}\n\n`);
    for (const client of sseClients) {
      try {
        client.enqueue(payload);
      } catch {
        undefined;
      }
    }
  };
  const applyToStore = (event: UncensoredCodeEvent) => {
    const sid = event.sessionId;
    if (!sid) return;
    const session = sessions.get(sid);
    if (!session) return;
    session.updatedAt = iso();
    switch (event.type) {
      case "run.started":
        session.status = "running";
        break;
      case "run.completed":
        session.status = event.status === "completed" || event.status === "cancelled" ? "idle" : "error";
        if (event.error) session.lastError = event.error;
        break;
      case "message.completed": {
        if (event.message.role === "user") session.title = session.title;
        if (!session.messages.some((message) => message.id === event.message.id)) {
          session.messages.push(event.message);
        }
        session.messageCount = session.messages.length;
        break;
      }
      case "plan.updated":
        session.plan = event.plan;
        break;
      case "swarm.updated":
        session.swarm = event.swarm;
        break;
      case "queue.updated":
        session.queue = event.queue;
        break;
      case "subagent.updated": {
        const exists = session.subagents.some((agent) => agent.id === event.subagent.id);
        session.subagents = exists
          ? session.subagents.map((agent) => (agent.id === event.subagent.id ? event.subagent : agent))
          : [...session.subagents, event.subagent];
        break;
      }
      case "usage.updated":
        session.usage = event.usage;
        break;
      default:
        break;
    }
  };

  const emit: FakeCliDaemon["emit"] = (input) => {
    seq += 1;
    const event = {
      id: `evt-${seq}`,
      seq,
      ts: iso(seq),
      ...input,
    } as UncensoredCodeEvent;
    applyToStore(event);
    const updated = event.sessionId ? sessions.get(event.sessionId) : undefined;
    if (updated) {
      const summaryEvent = { id: `sum-${seq}`, seq: seq + 0.5, ts: event.ts, type: "session.updated", sessionId: updated.id, session: { ...updated } } as UncensoredCodeEvent;
      broadcast(event);
      broadcast(summaryEvent);
    } else {
      broadcast(event);
    }
    return event;
  };

  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  const newSession = (input: Record<string, unknown> = {}): Session => {
    sessionCounter += 1;
    const id = `sess-${sessionCounter}`;
    const providerId = typeof input.providerId === "string" && providers.has(input.providerId) ? input.providerId : "demo";
    const modelId = typeof input.modelId === "string" && input.modelId ? input.modelId : `${providerId}-small`;
    const session: Session = {
      id,
      title: typeof input.title === "string" && input.title ? input.title : "New session",
      workspace: typeof input.workspace === "string" && input.workspace ? input.workspace : "C:\\work\\demo",
      mode: input.mode === "plan" ? "plan" : "build",
      status: "idle",
      providerId,
      modelId,
      thinkingLevel: input.thinkingLevel === "off" || input.thinkingLevel === "low" || input.thinkingLevel === "medium" || input.thinkingLevel === "high" ? input.thinkingLevel : "high",
      createdAt: iso(),
      updatedAt: iso(),
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0 },
      messageCount: 0,
      messages: [],
      compactions: [],
      checkpoints: [
        {
          id: `cp-${sessionCounter}`,
          label: "baseline",
          beforeSha: "abcdef1234567890",
          messageIndex: 0,
          createdAt: iso(),
        },
      ],
      pinnedFacts: [],
      enabledSkills: [],
      undoneCount: 0,
      subagents: [],
      queue: [],
      access: "full",
      approvedTools: [],
      outsideDirectories: [],
      contextTokens: 0,
    };
    sessions.set(id, session);
    return session;
  };

  let dispatchNext: (session: Session) => void = () => undefined;

  const runScript = (session: Session, runId: string, text: string, mode: "build" | "plan" | "swarm", autoApprove: boolean, kind: "message" | "swarm" | "plan") => {
    let finished = false;
    const finish = (status: "completed" | "cancelled" | "error" = "completed", error?: string) => {
      if (finished) return;
      finished = true;
      emit({ type: "run.completed", sessionId: session.id, runId, kind: "agent", status, ...(error ? { error } : {}) });
      setTimeout(() => dispatchNext(session), 15);
    };
    const ctx: FakeMessageContext = {
      session,
      runId,
      text,
      mode: mode === "plan" ? "plan" : "build",
      autoApprove,
      setTitle: (title: string) => {
        session.title = title;
        emit({ type: "session.updated", sessionId: session.id, session: { ...session } });
      },
      emit: (event) => {
        if (finished) return undefined;
        return emit({ ...event, sessionId: session.id, runId } as UncensoredCodeEventInput);
      },
      sleep,
      finish: (status = "completed", error?: string) => finish(status, error),
      assistantMessage: (messageId, content, extra = {}) => ({
        id: messageId,
        role: "assistant",
        content,
        createdAt: iso(),
        ...extra,
      }),
      deltas: async (messageId, chunks, delayMs = 4, reasoning) => {
        ctx.emit({ type: "message.started", messageId, role: "assistant" });
        if (reasoning) {
          for (const chunk of reasoning) {
            if (finished) return;
            ctx.emit({ type: "reasoning.delta", messageId, delta: chunk });
            if (delayMs > 0) await sleep(delayMs);
          }
        }
        for (const chunk of chunks) {
          if (finished) return;
          ctx.emit({ type: "message.delta", messageId, delta: chunk });
          if (delayMs > 0) await sleep(delayMs);
        }
      },
      requestApproval: (approval) => {
        const full: ApprovalRequest = {
          ...approval,
          sessionId: session.id,
          runId,
          createdAt: iso(),
        };
        return new Promise<ApprovalDecision>((resolve) => {
          approvalSessions.set(full.id, session.id);
          approvalResolvers.set(full.id, (decision) => {
            approvalSessions.delete(full.id);
            approvals.push({ id: full.id, decision });
            resolve(decision);
          });
          ctx.emit({ type: "approval.requested", approval: full });
        });
      },
    };

    const run = async () => {
      try {
        if (kind === "swarm" && handlers.onSwarm) await handlers.onSwarm(ctx);
        else if (kind === "plan" && handlers.onPlanApproved) await handlers.onPlanApproved(ctx);
        else if (handlers.onMessage) await handlers.onMessage(ctx);
        else {
          await ctx.deltas(`assistant-${runId}`, ["Hello", " from", " uncensoredcode", "!\n"]);
          const message = ctx.assistantMessage(`assistant-${runId}`, "Hello from uncensoredcode!\n", {
            model: session.modelId,
            usage: { inputTokens: 12, outputTokens: 5, totalTokens: 17, costUsd: 0.0012 },
          });
          ctx.emit({ type: "message.completed", message });
          ctx.emit({ type: "usage.updated", usage: { inputTokens: 12, outputTokens: 5, totalTokens: 17, costUsd: 0.0012 } });
        }
      } catch (error) {
        emit({ type: "error", sessionId: session.id, runId, message: error instanceof Error ? error.message : String(error) });
        finish("error", error instanceof Error ? error.message : String(error));
      } finally {
        finish("completed");
      }
    };
    setTimeout(() => {
      void run();
    }, 10);
  };

  const emitQueue = (session: Session) => {
    emit({ type: "queue.updated", sessionId: session.id, queue: session.queue.map((item) => ({ ...item })) });
  };

  dispatchNext = (session: Session) => {
    if (session.status === "running" || session.status === "waiting") return;
    const item = session.queue.find((entry) => entry.status === "queued");
    if (!item) return;
    item.status = "sending";
    item.startedAt = iso();
    emitQueue(session);
    const live = session.queue.find((entry) => entry.id === item.id);
    if (!live) return;
    try {
      runCounter += 1;
      const runId = `queue-run-${runCounter}`;
      const mode = live.mode;
      live.status = "sent";
      live.runId = runId;
      live.sentAt = iso();
      session.messages.push({ id: `user-${runId}`, role: "user", content: live.text, createdAt: iso() });
      session.messageCount = session.messages.length;
      if (session.title === "New session" || session.title === "") session.title = live.text.slice(0, 60);
      if (mode === "swarm") session.mode = "swarm";
      emit({ type: "run.started", sessionId: session.id, runId, mode, kind: "agent" });
      emitQueue(session);
      runScript(session, runId, live.text, mode, live.autoApprove, mode === "swarm" ? "swarm" : "message");
    } catch (error) {
      live.status = "failed";
      live.error = error instanceof Error ? error.message : String(error);
      live.finishedAt = iso();
      emitQueue(session);
    }
  };

  const startAgent = (session: Session, input: { title?: string; task: string; access?: "research" | "workspace" | "verify" }): { subagent: SubagentSummary; runId: string } => {
    runCounter += 1;
    const runId = `agent-run-${runCounter}`;
    const now = iso();
    const record: SubagentSummary = {
      id: `sub-${++sessionCounter}-${runCounter}`,
      title: input.title?.trim() || input.task.slice(0, 40),
      task: input.task,
      access: session.mode === "plan" ? "research" : input.access === "workspace" || input.access === "verify" ? input.access : "research",
      status: "running",
      activity: "Thinking…",
      createdAt: now,
      startedAt: now,
    };
    session.subagents = [...session.subagents, record];
    emit({ type: "subagent.updated", sessionId: session.id, subagent: { ...record } });
    emit({ type: "run.started", sessionId: session.id, runId, mode: session.mode === "plan" ? "plan" : "build", kind: "subagent", title: `Agent: ${record.title}` });
    setTimeout(() => {
      if (record.status !== "running") return;
      const messages: SubagentMessage[] = [
        { id: `msg-${record.id}-a`, role: "assistant", content: `Findings for ${record.title}`, createdAt: iso() },
        { id: `msg-${record.id}-t`, role: "tool", toolName: "read", content: "read result", createdAt: iso() },
      ];
      subagentDetails.set(record.id, messages);
      record.status = "done";
      record.activity = undefined;
      record.summary = `Completed: ${record.title}`;
      record.finishedAt = iso();
      emit({ type: "subagent.updated", sessionId: session.id, subagent: { ...record } });
      const message: Message = { id: `assistant-${runId}`, role: "assistant", content: record.summary, createdAt: iso(), model: session.modelId };
      if (!session.messages.some((entry) => entry.id === message.id)) {
        session.messages.push(message);
        session.messageCount = session.messages.length;
      }
      emit({ type: "message.completed", sessionId: session.id, runId, message });
      emit({ type: "run.completed", sessionId: session.id, runId, kind: "subagent", status: "completed" });
      setTimeout(() => dispatchNext(session), 15);
    }, 60);
    return { subagent: { ...record }, runId };
  };

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 60,
    async fetch(request) {
      const url = new URL(request.url);
      const bodyText = request.method === "GET" || request.method === "HEAD" ? "" : await request.text();
      let body: Record<string, unknown> = {};
      if (bodyText) {
        try {
          const parsed = JSON.parse(bodyText);
          if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
        } catch {
          body = {};
        }
      }
      requests.push({ method: request.method, path: url.pathname, body, authorization: request.headers.get("authorization") });

      const health: HealthResponse = {
        ok: true,
        name: "uncensoredcode",
        version: "0.1.0-fake",
        uptimeMs: 123456,
        home: "C:\\fake-home\\.uncensoredcode",
      };
      if (url.pathname === "/health" && request.method === "GET") return Response.json(health);
      if (request.headers.get("authorization") !== `Bearer ${token}`) {
        return Response.json({ error: { message: "Invalid or missing token", code: "UNAUTHORIZED" } }, { status: 401 });
      }
      if (url.pathname === "/v1/health" && request.method === "GET") return Response.json(health);

      if (url.pathname === "/v1/events" && request.method === "GET") {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            sseClients.add(controller);
            try {
              controller.enqueue(encoder.encode(": connected\n\n"));
            } catch {
              undefined;
            }
            const cleanup = () => {
              sseClients.delete(controller);
              try {
                controller.close();
              } catch {
                undefined;
              }
            };
            request.signal.addEventListener("abort", cleanup);
          },
          cancel() {
            undefined;
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            "content-type": "text/event-stream",
            "cache-control": "no-cache",
            connection: "keep-alive",
          },
        });
      }

      if (url.pathname === "/v1/config" && request.method === "GET") {
        return Response.json({ config, home: health.home, version: health.version });
      }
      if (url.pathname === "/v1/config" && request.method === "PATCH") {
        config = { ...config, ...(body as Partial<UncensoredCodeConfig>) };
        return Response.json({ config, home: health.home, version: health.version });
      }

      if (url.pathname === "/v1/providers" && request.method === "GET") {
        return Response.json({ providers: [...providers.values()], presets: PROVIDER_PRESETS });
      }
      if (url.pathname === "/v1/providers" && request.method === "POST") {
        const presetId = typeof body.preset === "string" ? body.preset : "custom";
        const preset = PROVIDER_PRESETS.find((entry) => entry.id === presetId) ?? PROVIDER_PRESETS[PROVIDER_PRESETS.length - 2];
        let id = typeof body.id === "string" && body.id ? body.id : `${preset.id}-${++providerCounter}`;
        if (providers.has(id)) id = `${id}-${++providerCounter}`;
        const modelList = sampleModels(id);
        const provider: ProviderSummary = {
          id,
          name: typeof body.name === "string" && body.name ? body.name : preset.label,
          kind: preset.kind,
          preset: preset.id,
          baseUrl: typeof body.baseUrl === "string" && body.baseUrl ? body.baseUrl : preset.baseUrl,
          hasApiKey: typeof body.apiKey === "string" && body.apiKey.length > 0,
          models: modelList.map((model) => model.id),
          defaultModel: modelList[0]?.id,
          createdAt: iso(),
          updatedAt: iso(),
        };
        providers.set(id, provider);
        return Response.json(provider);
      }
      const providerMatch = url.pathname.match(/^\/v1\/providers\/([^/]+)(?:\/(test|models|thinking))?$/);
      if (providerMatch) {
        const id = decodeURIComponent(providerMatch[1]);
        const provider = providers.get(id);
        if (!provider) return Response.json({ error: { message: `Provider ${id} not found`, code: "PROVIDER_NOT_FOUND" } }, { status: 404 });
        if (providerMatch[2] === "test" && request.method === "POST") {
          return Response.json({ ok: true, message: `${provider.name} is reachable`, latencyMs: 8, models: sampleModels(id) });
        }
        if (providerMatch[2] === "models" && request.method === "GET") {
          const result: ModelListResult = { models: sampleModels(id), source: "preset" };
          return Response.json(result);
        }
        if (providerMatch[2] === "thinking" && request.method === "GET") {
          const modelId = url.searchParams.get("model") ?? provider.defaultModel ?? "";
          return Response.json({ support: "supported", modelId });
        }
        if (!providerMatch[2] && request.method === "PATCH") {
          const updated: ProviderSummary = {
            ...provider,
            ...(typeof body.name === "string" ? { name: body.name } : {}),
            ...(typeof body.baseUrl === "string" ? { baseUrl: body.baseUrl } : {}),
            ...(typeof body.defaultModel === "string" ? { defaultModel: body.defaultModel } : {}),
            ...(typeof body.apiKey === "string" && body.apiKey ? { hasApiKey: true } : {}),
            updatedAt: iso(),
          };
          providers.set(id, updated);
          return Response.json(updated);
        }
        if (!providerMatch[2] && request.method === "DELETE") {
          providers.delete(id);
          return new Response(null, { status: 204 });
        }
      }

      if (url.pathname === "/v1/skills" && request.method === "GET") {
        return Response.json({ skills, userDir: "/tmp/uncensoredcode-home/skills", projectDir: "/work/demo/.uncensoredcode/skills" });
      }
      if (url.pathname === "/v1/skills" && request.method === "POST") {
        const content = typeof body.content === "string" ? body.content : "";
        const parsed = content ? parseSkillDocument(content) : undefined;
        const rawName = (typeof body.name === "string" ? body.name.trim() : "") || parsed?.name || "";
        if (!rawName) return Response.json({ error: { message: "Skill name is required", code: "VALIDATION_ERROR" } }, { status: 400 });
        if (content.length > 500000) return Response.json({ error: { message: "Skill content is too large", code: "VALIDATION_ERROR" } }, { status: 400 });
        const id = rawName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
        if (skills.some((skill) => skill.id === id)) return Response.json({ error: { message: "Skill already exists", code: "SKILL_EXISTS" } }, { status: 409 });
        const description = typeof body.description === "string" && body.description ? body.description : parsed?.description || `Custom guidance for ${rawName}`;
        const skill: SkillInfo = {
          id,
          name: rawName,
          description,
          scope: body.scope === "project" ? "project" : "user",
          path: `/tmp/uncensoredcode-home/skills/${id}/SKILL.md`,
        };
        skills.push(skill);
        return Response.json(skill, { status: 201 });
      }

      if (url.pathname === "/v1/sessions" && request.method === "GET") {
        const list = [...sessions.values()].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
        return Response.json({ sessions: list });
      }
      if (url.pathname === "/v1/sessions" && request.method === "POST") {
        const session = newSession(body);
        return Response.json(session);
      }

      const queueMatch = url.pathname.match(/^\/v1\/sessions\/([^/]+)\/queue(?:\/([^/]+)(?:\/(retry))?)?$/);
      if (queueMatch) {
        const session = sessions.get(decodeURIComponent(queueMatch[1]));
        if (!session) return Response.json({ error: { message: "Session not found", code: "SESSION_NOT_FOUND" } }, { status: 404 });
        const tail = queueMatch[2] ? decodeURIComponent(queueMatch[2]) : "";
        const retry = Boolean(queueMatch[3]);
        if (!tail && request.method === "POST") {
          const text = typeof body.text === "string" ? body.text : "";
          const mode = body.mode === "plan" || body.mode === "swarm" ? body.mode : "build";
          const item: SessionQueueItem = {
            id: `q-${++runCounter}-${Date.now()}`,
            text,
            mode,
            autoApprove: body.autoApprove === true,
            status: "queued",
            createdAt: iso(),
          };
          session.queue.push(item);
          emitQueue(session);
          setTimeout(() => dispatchNext(session), 8);
          return Response.json({ item: { ...item } }, { status: 201 });
        }
        if (tail === "clear" && request.method === "POST") {
          const scope = body.scope === "all" ? "all" : "finished";
          session.queue = scope === "all" ? [] : session.queue.filter((item) => item.status === "queued" || item.status === "sending");
          emitQueue(session);
          return Response.json({ queue: session.queue.map((item) => ({ ...item })) });
        }
        if (tail === "resume" && request.method === "POST") {
          dispatchNext(session);
          return Response.json({ ok: true });
        }
        if (tail && retry && request.method === "POST") {
          const found = session.queue.find((item) => item.id === tail && (item.status === "failed" || item.status === "cancelled"));
          if (!found) return Response.json({ error: { message: "Message cannot be retried", code: "QUEUE_NOT_RETRYABLE" } }, { status: 409 });
          const item: SessionQueueItem = { id: `q-${++runCounter}-${Date.now()}`, text: found.text, mode: found.mode, autoApprove: found.autoApprove, status: "queued", createdAt: iso() };
          session.queue = [...session.queue.filter((entry) => entry.id !== found.id), item];
          emitQueue(session);
          setTimeout(() => dispatchNext(session), 8);
          return Response.json({ item: { ...item } });
        }
        if (tail && request.method === "DELETE") {
          const found = session.queue.find((item) => item.id === tail);
          if (!found) return Response.json({ error: { message: "Queued message not found", code: "QUEUE_ITEM_NOT_FOUND" } }, { status: 404 });
          if (found.status === "sending") return Response.json({ error: { message: "Message is being sent", code: "QUEUE_ITEM_SENDING" } }, { status: 409 });
          session.queue = session.queue.filter((item) => item.id !== tail);
          emitQueue(session);
          return Response.json({ ok: true });
        }
      }

      const agentMatch = url.pathname.match(/^\/v1\/sessions\/([^/]+)\/agents(?:\/([^/]+)(?:\/(cancel|retry))?)?$/);
      if (agentMatch) {
        const session = sessions.get(decodeURIComponent(agentMatch[1]));
        if (!session) return Response.json({ error: { message: "Session not found", code: "SESSION_NOT_FOUND" } }, { status: 404 });
        const agentId = agentMatch[2] ? decodeURIComponent(agentMatch[2]) : "";
        const action = agentMatch[3] ?? "";
        if (!agentId && request.method === "GET") return Response.json({ subagents: session.subagents });
        if (!agentId && request.method === "POST") {
          const started = startAgent(session, {
            title: typeof body.title === "string" ? body.title : undefined,
            task: typeof body.task === "string" ? body.task : "",
            access: body.access === "workspace" ? "workspace" : body.access === "verify" ? "verify" : "research",
          });
          return Response.json(started, { status: 201 });
        }
        const record = session.subagents.find((agent) => agent.id === agentId);
        if (!record) return Response.json({ error: { message: "Subagent not found", code: "SUBAGENT_NOT_FOUND" } }, { status: 404 });
        if (!action && request.method === "GET") {
          return Response.json({ ...record, messages: subagentDetails.get(record.id) ?? [] });
        }
        if (action === "cancel" && request.method === "POST") {
          record.status = "cancelled";
          record.activity = undefined;
          record.error = "Cancelled.";
          record.finishedAt = iso();
          emit({ type: "subagent.updated", sessionId: session.id, subagent: { ...record } });
          if (session.status === "running") emit({ type: "run.completed", sessionId: session.id, status: "cancelled" });
          return Response.json({ subagent: { ...record } });
        }
        if (action === "retry" && request.method === "POST") {
          return Response.json(startAgent(session, { title: record.title, task: record.task, access: record.access }));
        }
      }

      const sessionMatch = url.pathname.match(/^\/v1\/sessions\/([^/]+)(?:\/(messages|retract|edit|compact|undo|redo|cancel|swarm))?$/);
      if (sessionMatch) {
        const id = decodeURIComponent(sessionMatch[1]);
        const action = sessionMatch[2];
        const session = sessions.get(id);
        if (!session) return Response.json({ error: { message: "Session not found", code: "SESSION_NOT_FOUND" } }, { status: 404 });
        if (!action && request.method === "GET") return Response.json(session);
        if (!action && request.method === "PATCH") {
          if (typeof body.title === "string" && body.title) session.title = body.title;
          if (body.mode === "plan" || body.mode === "build") session.mode = body.mode;
          if (typeof body.providerId === "string" && body.providerId) session.providerId = body.providerId;
          if (typeof body.modelId === "string" && body.modelId) session.modelId = body.modelId;
          if (Array.isArray(body.pinnedFacts)) session.pinnedFacts = body.pinnedFacts as string[];
          if (Array.isArray(body.enabledSkills)) session.enabledSkills = body.enabledSkills.filter((item): item is string => typeof item === "string");
          if (body.access === "ask" || body.access === "full") session.access = body.access;
          if (body.thinkingLevel === "off" || body.thinkingLevel === "low" || body.thinkingLevel === "medium" || body.thinkingLevel === "high") {
            session.thinkingLevel = body.thinkingLevel;
          }
          if (Array.isArray(body.approvedTools)) {
            session.approvedTools = body.approvedTools.filter((item): item is PermissionToolName => typeof item === "string");
          }
          if (Array.isArray(body.outsideDirectories)) {
            session.outsideDirectories = body.outsideDirectories.filter((item): item is string => typeof item === "string");
          }
          session.updatedAt = iso();
          if (session.access === "full") {
            for (const [approvalId, resolver] of [...approvalResolvers.entries()]) {
              if (approvalSessions.get(approvalId) !== session.id) continue;
              approvalResolvers.delete(approvalId);
              approvalSessions.delete(approvalId);
              emit({ type: "approval.resolved", sessionId: session.id, approvalId, decision: "allow_once" });
              resolver("allow_once");
            }
          }
          return Response.json(session);
        }
        if (!action && request.method === "DELETE") {
          sessions.delete(id);
          return new Response(null, { status: 204 });
        }
        if (action === "messages" && request.method === "POST") {
          if (session.status === "running") {
            return Response.json({ error: { message: "Session is already running", code: "SESSION_BUSY" } }, { status: 409 });
          }
          runCounter += 1;
          const runId = `run-${runCounter}`;
          const text = typeof body.text === "string" ? body.text : "";
          const mode = body.mode === "plan" ? "plan" : "build";
          const autoApprove = body.autoApprove === true;
          const userMessage: Message = { id: `user-${runId}`, role: "user", content: text, createdAt: iso() };
          session.messages.push(userMessage);
          session.messageCount = session.messages.length;
          if (session.title === "New session" || session.title === "") session.title = text.slice(0, 60);
          emit({ type: "run.started", sessionId: session.id, runId, mode, kind: "agent" });
          runScript(session, runId, text, mode, autoApprove, "message");
          return Response.json({ sessionId: session.id, runId });
        }
        if ((action === "retract" || action === "edit") && request.method === "POST") {
          const messageId = typeof body.messageId === "string" ? body.messageId : "";
          const index = session.messages.findIndex((message) => message.id === messageId && message.role === "user");
          if (index === -1) return Response.json({ error: { message: "Message not found", code: "MESSAGE_NOT_FOUND" } }, { status: 404 });
          const text = typeof body.text === "string" ? body.text.trim() : "";
          if (action === "edit" && !text) return Response.json({ error: { message: "Message text must not be empty", code: "VALIDATION_ERROR" } }, { status: 400 });
          const removedFirst = index === 0;
          const previousTitle = removedFirst ? session.title : "";
          session.messages = session.messages.slice(0, index);
          session.messageCount = session.messages.length;
          if (removedFirst && previousTitle !== "New session" && previousTitle !== "") session.title = "New session";
          session.updatedAt = iso();
          emit({ type: "session.rewound", sessionId: session.id, session: { ...session } });
          if (action === "retract") return Response.json({ session: { ...session } });
          session.title = text.slice(0, 60);
          runCounter += 1;
          const runId = `edit-${runCounter}`;
          const mode = session.mode === "plan" ? "plan" : "build";
          const userMessage: Message = { id: `user-${runId}`, role: "user", content: text, createdAt: iso() };
          session.messages.push(userMessage);
          session.messageCount = session.messages.length;
          session.updatedAt = iso();
          emit({ type: "run.started", sessionId: session.id, runId, mode, kind: "agent" });
          runScript(session, runId, text, mode, false, "message");
          return Response.json({ session: { ...session }, runId });
        }
        if (action === "swarm" && request.method === "POST") {
          if (session.status === "running") {
            return Response.json({ error: { message: "Session is already running", code: "SESSION_BUSY" } }, { status: 409 });
          }
          runCounter += 1;
          const runId = `swarm-${runCounter}`;
          const goal = typeof body.goal === "string" ? body.goal : "";
          const userMessage: Message = { id: `user-${runId}`, role: "user", content: goal, createdAt: iso() };
          session.messages.push(userMessage);
          session.messageCount = session.messages.length;
          session.mode = "swarm";
          emit({ type: "session.updated", sessionId: session.id, session: { ...session } });
          runScript(session, runId, goal, "swarm", false, "swarm");
          return Response.json({ sessionId: session.id, runId });
        }
        if (action === "compact" && request.method === "POST") {
          const record: CompactionRecord = {
            id: `cmp-${session.compactions.length + 1}`,
            reason: "manual",
            summary: {
              goal: "Summarize the work",
              constraints: ["Keep it simple"],
              decisions: ["Used the existing parser"],
              files: ["src/index.ts"],
              changes: ["Refactored the entry point"],
              tests: ["bun test passes"],
              openTasks: ["Polish the UI"],
              keyFacts: ["Workspace is C:\\work\\demo"],
            },
            beforeTokens: 4200,
            afterTokens: 640,
            removedMessageCount: 6,
            createdAt: iso(),
          };
          session.compactions.push(record);
          session.usage = { ...session.usage, totalTokens: record.afterTokens };
          session.messages = session.messages.slice(-2);
          return Response.json({ compaction: record, session: { ...session } });
        }
        if (action === "undo" && request.method === "POST") {
          const restored = session.undoneCount === 0;
          if (restored) session.undoneCount = 1;
          return Response.json({ session: { ...session }, restored });
        }
        if (action === "redo" && request.method === "POST") {
          const restored = session.undoneCount > 0;
          if (restored) session.undoneCount = 0;
          return Response.json({ session: { ...session }, restored });
        }
        if (action === "cancel" && request.method === "POST") {
          if (handlers.onCancel) {
            await handlers.onCancel(session);
            return Response.json({ ok: true });
          }
          for (const item of session.queue) {
            if (item.status === "queued" || item.status === "sending") {
              item.status = "cancelled";
              item.error = "Stopped with the current run.";
              item.finishedAt = iso();
            }
          }
          emitQueue(session);
          emit({ type: "run.completed", sessionId: session.id, status: "cancelled" });
          return Response.json({ ok: true });
        }
      }

      const approvalMatch = url.pathname.match(/^\/v1\/approvals\/([^/]+)$/);
      if (approvalMatch && request.method === "POST") {
        const id = decodeURIComponent(approvalMatch[1]);
        const decision = body.decision === "allow_once" || body.decision === "allow_session" || body.decision === "deny" ? body.decision : "deny";
        const resolver = approvalResolvers.get(id);
        emit({ type: "approval.resolved", approvalId: id, decision });
        if (resolver) {
          approvalResolvers.delete(id);
          resolver(decision);
        }
        return Response.json({ ok: true });
      }

      return Response.json({ error: { message: `No fake route for ${request.method} ${url.pathname}`, code: "NOT_FOUND" } }, { status: 404 });
    },
  });

  return {
    baseUrl: `http://127.0.0.1:${server.port}`,
    port: server.port ?? 0,
    token,
    requests,
    sessions,
    approvals,
    emit,
    stop: () => {
      try {
        server.stop(true);
      } catch {
        undefined;
      }
    },
  };
}

export function waitFor(predicate: () => boolean, timeoutMs = 4000, label = "condition"): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) {
        resolve();
        return;
      }
      if (Date.now() > deadline) {
        reject(new Error(`Timed out waiting for ${label}`));
        return;
      }
      setTimeout(tick, 10);
    };
    tick();
  });
}
