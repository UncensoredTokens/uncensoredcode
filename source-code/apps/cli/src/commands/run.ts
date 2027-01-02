import path from "node:path";
import { UncensoredCodeDaemonError, ensureDaemon, errorMessage, type EnsureDaemonResult } from "@uncensoredcode/client";
import type {
  ApprovalRequest,
  Plan,
  SendMessageResponse,
  Session,
  SessionSummary,
  UncensoredCodeEvent,
  SwarmState,
  UpdateSessionInput,
  Usage,
} from "@uncensoredcode/protocol";
import { flagBool, flagString, parseArgs } from "../args.ts";
import {
  colorEnabledFor,
  createPainter,
  firstLine,
  formatPlanLines,
  formatRelativeTime,
  formatUsageLine,
  pickLastSession,
  shortId,
  summarizeToolArgs,
  truncate,
} from "../format.ts";

export const RUN_HELP = `uncensoredcode run — run one headless task

Usage:
  uncensoredcode run [options] <prompt...>

Options:
  --cwd <path>          Workspace directory (default: current directory)
  --session <id|last>   Reuse an existing session; "last" picks the latest in --cwd
  --continue            Shorthand for --session last
  --new                 Force a new session even when --session/--continue is set
  --provider <id>       Provider id for a new session, or override on an existing one
  --model <id>          Model id for a new session, or override on an existing one
  --plan                Plan mode: draft a plan before building
  --swarm               Run the prompt as a parallel swarm
  --concurrency <n>     Swarm concurrency (1-8)
  --auto                Auto-approve tool approvals (config-level deny still applies)
  --json                Print matching UncensoredCodeEvents as NDJSON on stdout
  --quiet               Suppress tool and status chatter on stderr
  --verbose             Stream reasoning deltas to stderr
  --timeout <seconds>   Cancel the run if it exceeds this duration
  --server <url>        Daemon base URL (default: UNCENSOREDCODE_URL or http://127.0.0.1:4096)

Streams assistant text to stdout. Tool activity, approvals, plans, swarm status and
usage summaries go to stderr. Without --auto, approval requests are denied and a
notice is printed to stderr.

Exit codes: 0 success, 1 error or cancelled, 130 interrupted.
`;

export const SWARM_FINAL_STATUSES = new Set(["done", "partial", "failed", "cancelled"]);

export interface RunOutcome {
  status: "completed" | "cancelled" | "error";
  error?: string;
}

export function eventMatchesRun(event: UncensoredCodeEvent, sessionId: string, runId?: string): boolean {
  if (event.sessionId) return event.sessionId === sessionId;
  if (runId && event.runId) return event.runId === runId;
  return false;
}

function swarmExitStatus(swarm: SwarmState): RunOutcome {
  if (swarm.status === "failed") return { status: "error", error: swarm.error ?? "Swarm failed" };
  if (swarm.status === "cancelled") return { status: "cancelled" };
  return { status: "completed" };
}

function planSignature(plan: Plan): string {
  return [plan.id, plan.goal, plan.tasks.map((task) => `${task.id}:${task.status}`).join(",")].join("|");
}

function daemonFailure(error: unknown): number {
  const message = errorMessage(error);
  process.stderr.write(`uncensoredcode run: ${message}\n`);
  if (error instanceof UncensoredCodeDaemonError && error.hint) process.stderr.write(`  hint: ${error.hint}\n`);
  return 1;
}

export async function runCommand(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv, {
    boolean: ["plan", "swarm", "auto", "json", "quiet", "verbose", "new", "continue", "help"],
    value: ["cwd", "session", "provider", "model", "server", "timeout", "concurrency"],
    alias: { h: "help", q: "quiet" },
  });
  const flags = parsed.flags;
  if (flagBool(flags, "help")) {
    process.stdout.write(RUN_HELP);
    return 0;
  }
  const json = flagBool(flags, "json");
  const quiet = flagBool(flags, "quiet");
  const verbose = flagBool(flags, "verbose");
  const auto = flagBool(flags, "auto");
  const planMode = flagBool(flags, "plan");
  const swarmMode = flagBool(flags, "swarm");
  const paint = createPainter(colorEnabledFor(process.stderr));
  const chatter = !quiet && !json;

  const say = (line: string) => {
    if (chatter) process.stderr.write(`${line}\n`);
  };
  const notice = (line: string) => {
    if (!quiet) process.stderr.write(`${line}\n`);
  };
  const alert = (line: string) => {
    process.stderr.write(`${line}\n`);
  };

  if (parsed.unknown.length > 0) {
    alert(`uncensoredcode run: unknown option ${parsed.unknown[0]}. Try \`uncensoredcode run --help\`.`);
    return 1;
  }
  if (parsed.missing.length > 0) {
    alert(`uncensoredcode run: missing value for --${parsed.missing[0]}.`);
    return 1;
  }
  const prompt = parsed.positionals.join(" ").trim();
  if (!prompt) {
    alert("uncensoredcode run: missing prompt. Usage: uncensoredcode run [options] <prompt...>");
    return 1;
  }
  if (planMode && swarmMode) {
    alert("uncensoredcode run: --plan and --swarm cannot be combined.");
    return 1;
  }

  const cwd = path.resolve(flagString(flags, "cwd") ?? process.cwd());
  const sessionFlag = flagString(flags, "session");
  const providerFlag = flagString(flags, "provider");
  const modelFlag = flagString(flags, "model");
  const serverFlag = flagString(flags, "server");
  const timeoutRaw = flagString(flags, "timeout");
  let timeoutSeconds: number | undefined;
  if (timeoutRaw !== undefined) {
    timeoutSeconds = Number(timeoutRaw);
    if (!Number.isFinite(timeoutSeconds) || timeoutSeconds <= 0) {
      alert("uncensoredcode run: --timeout must be a positive number of seconds.");
      return 1;
    }
  }
  const concurrencyRaw = flagString(flags, "concurrency");
  let concurrency: number | undefined;
  if (concurrencyRaw !== undefined) {
    concurrency = Number(concurrencyRaw);
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) {
      alert("uncensoredcode run: --concurrency must be an integer between 1 and 8.");
      return 1;
    }
  }

  let ensured: EnsureDaemonResult;
  try {
    ensured = await ensureDaemon({ baseUrl: serverFlag });
  } catch (error) {
    return daemonFailure(error);
  }
  const client = ensured.client;

  let session: Session;
  const wantExisting = !flagBool(flags, "new") && (sessionFlag !== undefined || flagBool(flags, "continue"));
  try {
    let reused: Session | undefined;
    if (wantExisting) {
      if (sessionFlag === undefined || sessionFlag === "last" || sessionFlag === "latest") {
        const { sessions } = await client.listSessions();
        const last: SessionSummary | undefined = pickLastSession(sessions, cwd, false);
        if (last) reused = await client.getSession(last.id);
        else say(paint.dim("  no session to continue in this workspace — starting a new one"));
      } else {
        reused = await client.getSession(sessionFlag);
      }
    }
    if (reused) {
      session = reused;
      const patch: UpdateSessionInput = {};
      if (providerFlag) patch.providerId = providerFlag;
      if (modelFlag) patch.modelId = modelFlag;
      if (Object.keys(patch).length > 0) {
        session = await client.updateSession(session.id, patch);
      }
    } else {
      session = await client.createSession({
        workspace: cwd,
        ...(providerFlag ? { providerId: providerFlag } : {}),
        ...(modelFlag ? { modelId: modelFlag } : {}),
        mode: planMode ? "plan" : "build",
      });
    }
  } catch (error) {
    alert(`uncensoredcode run: ${errorMessage(error)}`);
    return 1;
  }

  const targetSessionId = session.id;
  say(
    `${paint.gold("◆")} ${paint.bold(swarmMode ? "swarm" : planMode ? "plan" : "build")} ${paint.dim("·")} ${truncate(session.title || "session", 44)} ${paint.dim(`· ${shortId(targetSessionId)} · ${session.providerId}/${session.modelId}`)}`,
  );
  say(paint.dim(`  workspace ${cwd}`));
  if (ensured.spawned) say(paint.dim(`  started daemon ${ensured.info.baseUrl}`));

  let runId: string | undefined;
  let settled = false;
  let resolveFinished: (outcome: RunOutcome) => void = () => undefined;
  const finished = new Promise<RunOutcome>((resolve) => {
    resolveFinished = resolve;
  });
  let resolveOpened: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    resolveOpened = resolve;
  });

  const deltaMessages = new Set<string>();
  const toolNames = new Map<string, string>();
  const toolResults = new Map<string, { isError: boolean; result: string }>();
  const workerStatuses = new Map<string, string>();
  let usage: Usage | undefined = session.usage;
  let latestPlan: Plan | undefined = session.plan;
  let lastPlanSig = "";
  let lastSwarm: SwarmState | undefined = session.swarm;
  let lastSwarmStatus: string | undefined;
  let currentRunMode: string = swarmMode ? "swarm" : planMode ? "plan" : "build";
  let atLineStart = true;
  let wroteStdout = false;
  let reasoningActive = false;
  let interrupted = false;
  let timedOut = false;
  let lastMatchingEventAt = 0;
  let idleCheckTimer: ReturnType<typeof setTimeout> | undefined;
  let swarmFallbackTimer: ReturnType<typeof setTimeout> | undefined;
  let sawApprovalDenied = false;

  const writeOut = (text: string) => {
    if (!text || json) return;
    wroteStdout = true;
    atLineStart = text.endsWith("\n");
    process.stdout.write(text);
  };

  const endReasoning = () => {
    if (reasoningActive) {
      process.stderr.write("\n");
      reasoningActive = false;
    }
  };

  const clearTimers = () => {
    if (idleCheckTimer) clearTimeout(idleCheckTimer);
    if (swarmFallbackTimer) clearTimeout(swarmFallbackTimer);
    idleCheckTimer = undefined;
    swarmFallbackTimer = undefined;
  };

  const settle = (outcome: RunOutcome) => {
    if (settled) return;
    settled = true;
    clearTimers();
    resolveFinished(outcome);
  };

  const printPlan = (plan: Plan) => {
    latestPlan = plan;
    const signature = planSignature(plan);
    if (!chatter || signature === lastPlanSig) return;
    lastPlanSig = signature;
    endReasoning();
    process.stderr.write(`${paint.gold("┌─")} ${paint.bold("plan")}\n`);
    for (const line of formatPlanLines(plan)) {
      process.stderr.write(`${paint.gold("│")} ${line}\n`);
    }
    process.stderr.write(`${paint.gold("└─")}\n`);
  };

  const handleApproval = (approval: ApprovalRequest) => {
    if (auto) {
      endReasoning();
      say(`  ${paint.gold("auto")} approving ${paint.bold(approval.toolName)} ${paint.dim(truncate(approval.summary || summarizeToolArgs(approval.toolName, approval.arguments), 70))}`);
      void client.resolveApproval(approval.id, "allow_once").catch((error: unknown) => {
        alert(`  approval could not be recorded: ${errorMessage(error)}`);
      });
      return;
    }
    sawApprovalDenied = true;
    notice(
      `  ${paint.gold("!")} approval requested for ${paint.bold(approval.toolName)} (${truncate(approval.summary || summarizeToolArgs(approval.toolName, approval.arguments), 80)}) — denied in headless mode. Re-run with --auto to approve tool actions.`,
    );
    void client.resolveApproval(approval.id, "deny").catch((error: unknown) => {
      const status = (error as { status?: number }).status;
      if (status !== 404 && status !== 409) alert(`  approval could not be recorded: ${errorMessage(error)}`);
    });
  };

  const handleSwarm = (swarm: SwarmState) => {
    lastSwarm = swarm;
    if (!chatter) return;
    endReasoning();
    const statusLabel = swarm.status;
    if (lastSwarmStatus !== statusLabel) {
      say(`  ${paint.gold("swarm")} ${paint.bold(statusLabel)}${swarm.workers.length ? paint.dim(` · ${swarm.workers.length} workers`) : ""}`);
      lastSwarmStatus = statusLabel;
    }
    for (const worker of swarm.workers) {
      const previous = workerStatuses.get(worker.id);
      if (previous === worker.status) continue;
      workerStatuses.set(worker.id, worker.status);
      const glyph =
        worker.status === "done"
          ? paint.leaf("●")
          : worker.status === "failed"
            ? paint.red("✗")
            : worker.status === "conflict"
              ? paint.gold("!")
              : worker.status === "running"
                ? paint.gold("◐")
                : worker.status === "cancelled"
                  ? paint.dim("×")
                  : worker.status === "blocked"
                    ? paint.red("⊘")
                    : paint.dim("○");
      const detail = worker.error ? paint.red(` — ${firstLine(worker.error, 90)}`) : worker.status === "done" && worker.summary ? paint.dim(` — ${firstLine(worker.summary, 80)}`) : "";
      say(`  ${glyph} ${truncate(worker.title, 52)} ${paint.dim(`(${worker.status})`)}${detail}`);
    }
    if (SWARM_FINAL_STATUSES.has(swarm.status)) {
      if (swarm.summary) say(`  ${paint.gold("summary")} ${swarm.summary}`);
      if (swarm.error) say(`  ${paint.red("error")} ${swarm.error}`);
      if (!json && !swarmFallbackTimer && !settled) {
        swarmFallbackTimer = setTimeout(() => {
          settle(swarmExitStatus(swarm));
        }, 1500);
      }
    }
  };

  const handleEvent = (event: UncensoredCodeEvent) => {
    if (!eventMatchesRun(event, targetSessionId, runId)) return;
    lastMatchingEventAt = Date.now();
    if (json) {
      process.stdout.write(`${JSON.stringify(event)}\n`);
    }
    switch (event.type) {
      case "run.started": {
        runId = runId ?? event.runId;
        currentRunMode = event.mode;
        say(`${paint.dim("●")} run started ${paint.dim(`(${event.mode})`)}`);
        break;
      }
      case "message.started": {
        endReasoning();
        if (wroteStdout && !atLineStart && !json) writeOut("\n");
        break;
      }
      case "message.delta": {
        endReasoning();
        deltaMessages.add(event.messageId);
        writeOut(event.delta);
        break;
      }
      case "reasoning.delta": {
        if (verbose && chatter) {
          if (!reasoningActive) {
            process.stderr.write(paint.dim("  · "));
            reasoningActive = true;
          }
          process.stderr.write(paint.dim(event.delta.replace(/\n/g, "\n    ")));
        }
        break;
      }
      case "message.completed": {
        endReasoning();
        const message = event.message;
        if (message.role === "tool") {
          const key = message.toolCallId ?? message.id;
          if (!toolResults.has(key) && !quiet) {
            toolResults.set(key, { isError: Boolean(message.isError), result: message.content });
            const mark = message.isError ? paint.red("✗") : paint.leaf("✓");
            say(`  ${mark} ${paint.bold(message.toolName ?? "tool")}${message.isError ? paint.red(` — ${firstLine(message.content, 100)}`) : ""}`);
          }
          break;
        }
        if (message.role !== "assistant") break;
        if (deltaMessages.has(message.id)) {
          if (!json && !atLineStart) writeOut("\n");
        } else if (message.content.trim()) {
          if (!json && wroteStdout && !atLineStart) writeOut("\n");
          writeOut(`${message.content}${message.content.endsWith("\n") ? "" : "\n"}`);
        }
        break;
      }
      case "tool.started": {
        endReasoning();
        toolNames.set(event.toolCallId, event.name);
        const summary = event.summary?.trim() ? event.summary : summarizeToolArgs(event.name, event.arguments);
        say(`  ${paint.gold("⚒")} ${paint.bold(event.name)} ${paint.dim(truncate(summary, 84))}`);
        break;
      }
      case "tool.completed": {
        endReasoning();
        toolResults.set(event.toolCallId, { isError: event.isError, result: event.result });
        const name = event.name || toolNames.get(event.toolCallId) || "tool";
        const mark = event.isError ? paint.red("✗") : paint.leaf("✓");
        const suffix = event.isError ? paint.red(` — ${firstLine(event.result, 100)}`) : "";
        say(`  ${mark} ${paint.bold(name)}${suffix}`);
        break;
      }
      case "approval.requested": {
        handleApproval(event.approval);
        break;
      }
      case "approval.resolved": {
        if (verbose) say(`  ${paint.dim(`approval ${event.approvalId}: ${event.decision}`)}`);
        break;
      }
      case "plan.updated": {
        printPlan(event.plan);
        break;
      }
      case "plan.cleared": {
        say(`  ${paint.leaf("✓")} ${paint.bold("plan complete")} ${paint.dim(truncate(event.plan.goal, 80))}`);
        break;
      }
      case "compaction.started": {
        endReasoning();
        say(`  ${paint.dim(`compacting context (${event.reason}, ${event.beforeTokens} tokens)…`)}`);
        break;
      }
      case "compaction.completed": {
        say(
          `  ${paint.leaf("✓")} compacted ${paint.dim(`${event.compaction.beforeTokens} → ${event.compaction.afterTokens} tokens · ${event.compaction.removedMessageCount} messages`)}`,
        );
        break;
      }
      case "usage.updated": {
        usage = event.usage;
        break;
      }
      case "swarm.updated": {
        handleSwarm(event.swarm);
        break;
      }
      case "notice": {
        const prefix =
          event.level === "error" ? paint.red("✗") : event.level === "warning" ? paint.gold("!") : event.level === "success" ? paint.leaf("✓") : paint.info("•");
        if (!quiet) {
          endReasoning();
          process.stderr.write(`${prefix} ${event.message}\n`);
        }
        break;
      }
      case "error": {
        alert(`${paint.red("error:")} ${event.message}${event.code ? paint.dim(` (${event.code})`) : ""}`);
        break;
      }
      case "run.completed": {
        settle({ status: event.status, error: event.error });
        break;
      }
      case "session.updated":
      case "session.created":
      case "session.deleted": {
        break;
      }
    }
  };

  const checkIdleAfterReconnect = async () => {
    if (settled) return;
    try {
      const fresh = await client.getSession(targetSessionId);
      if (settled) return;
      if (fresh.status === "idle" && Date.now() - lastMatchingEventAt >= 250) {
        settle({ status: "completed" });
      } else if (fresh.status === "error") {
        settle({ status: "error", error: fresh.lastError });
      }
    } catch {
      undefined;
    }
  };

  const controller = new AbortController();
  const unsubscribe = client.subscribe({
    signal: controller.signal,
    backoff: { initialMs: 200, maxMs: 1500 },
    onEvent: handleEvent,
    onState: (state) => {
      if (state === "open") resolveOpened();
    },
    onReconnected: () => {
      if (idleCheckTimer) clearTimeout(idleCheckTimer);
      idleCheckTimer = setTimeout(() => {
        void checkIdleAfterReconnect();
      }, 1200);
    },
    onError: (error) => {
      if (verbose && !json) process.stderr.write(paint.dim(`  event stream: ${error}\n`));
    },
  });

  const onSigint = () => {
    if (interrupted) {
      unsubscribe();
      process.exit(130);
    }
    interrupted = true;
    settle({ status: "cancelled", error: "Interrupted" });
    void client.cancel(targetSessionId).catch(() => undefined);
  };
  process.on("SIGINT", onSigint);

  await Promise.race([opened, new Promise<void>((resolve) => setTimeout(resolve, 700))]);

  let response: SendMessageResponse;
  try {
    if (swarmMode) {
      response = await client.runSwarm(targetSessionId, { goal: prompt, ...(concurrency !== undefined ? { concurrency } : {}) });
    } else {
      const mode = planMode ? "plan" : "build";
      response = await client.sendMessage(targetSessionId, {
        text: prompt,
        mode,
        ...(auto ? { autoApprove: true } : {}),
      });
    }
    runId = response.runId;
  } catch (error) {
    process.off("SIGINT", onSigint);
    unsubscribe();
    controller.abort();
    clearTimers();
    endReasoning();
    if (wroteStdout && !atLineStart && !json) writeOut("\n");
    alert(`uncensoredcode run: ${errorMessage(error)}`);
    return 1;
  }

  let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
  const outcome = await new Promise<RunOutcome>((resolve) => {
    void finished.then(resolve);
    if (timeoutSeconds !== undefined) {
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        resolve({ status: "cancelled", error: `Timed out after ${timeoutSeconds}s` });
      }, timeoutSeconds * 1000);
    }
  });
  if (timeoutTimer) clearTimeout(timeoutTimer);
  clearTimers();

  if (timedOut) {
    notice(`  ${paint.gold("!")} run timed out after ${timeoutSeconds}s — cancelling`);
    try {
      await client.cancel(targetSessionId);
    } catch {
      undefined;
    }
  }

  unsubscribe();
  controller.abort();
  process.off("SIGINT", onSigint);
  endReasoning();
  if (!json && wroteStdout && !atLineStart) writeOut("\n");

  let finalSession: Session | undefined;
  try {
    finalSession = await client.getSession(targetSessionId);
  } catch {
    finalSession = undefined;
  }
  const finalUsage = finalSession?.usage ?? lastSwarm?.workers.reduce<Usage | undefined>((acc, worker) => {
    if (!worker.usage) return acc;
    return {
      inputTokens: (acc?.inputTokens ?? 0) + worker.usage.inputTokens,
      outputTokens: (acc?.outputTokens ?? 0) + worker.usage.outputTokens,
      totalTokens: (acc?.totalTokens ?? 0) + worker.usage.totalTokens,
      costUsd: (acc?.costUsd ?? 0) + (worker.usage.costUsd ?? 0),
    };
  }, undefined) ?? usage;

  if (finalSession?.plan) latestPlan = finalSession.plan;
  if (finalSession?.plan) printPlan(finalSession.plan);
  if (finalSession?.swarm && chatter) {
    const finalSwarm = finalSession.swarm;
    if (SWARM_FINAL_STATUSES.has(finalSwarm.status) && !lastSwarm) handleSwarm(finalSwarm);
  }

  if (chatter && finalSession) {
    if (finalUsage) say(paint.dim(`  ${formatUsageLine(finalUsage, finalSession.modelId)}`));
    say(paint.dim(`  session ${shortId(targetSessionId)} · ${formatRelativeTime(finalSession.updatedAt)} · mode ${currentRunMode}`));
  }

  if (interrupted) {
    alert(`${paint.gold("interrupted")} run cancelled`);
    return 130;
  }
  if (timedOut) {
    alert(`uncensoredcode run: ${outcome.error ?? "run timed out"}`);
    return 1;
  }
  if (outcome.status === "error") {
    alert(`uncensoredcode run: run failed${outcome.error ? `: ${outcome.error}` : ""}`);
    return 1;
  }
  if (outcome.status === "cancelled") {
    alert(`${paint.gold("cancelled")} run was cancelled${outcome.error ? `: ${outcome.error}` : ""}`);
    return 1;
  }
  if (sawApprovalDenied) {
    say(paint.dim("  note: some tool calls were denied in headless mode (use --auto to approve them)"));
  }
  return 0;
}
