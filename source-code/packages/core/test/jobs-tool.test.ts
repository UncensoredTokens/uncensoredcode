import { describe, expect, test } from "bun:test";
import { eventsOfType, setupFakeEngine } from "./helpers";

const windows = process.platform === "win32";
const slowCommand = (text: string) =>
  windows ? `Start-Sleep -Milliseconds 150; Write-Output '${text}'` : `sleep 0.15; echo '${text}'`;

function jobIdFromToolMessages(messages: Array<{ role: string; content?: string; toolName?: string }>): string | undefined {
  for (const message of [...messages].reverse()) {
    if (message.role !== "tool" || message.toolName !== "bash") continue;
    const match = /job_[a-z0-9]+/i.exec(message.content ?? "");
    if (match) return match[0];
  }
  return undefined;
}

describe("background shell tool integration", () => {
  test("main Build agent starts a background job, keeps working, and waits for completion", async () => {
    let mainSteps = 0;
    const ctx = await setupFakeEngine({
      steps: (request) => {
        const isMain = request.tools.some((tool) => tool.name === "update_task") && request.tools.some((tool) => tool.name === "subagent");
        const lastTool = request.messages[request.messages.length - 1];
        if (!isMain) return { text: "subagent report" };
        mainSteps += 1;
        if (mainSteps === 1) {
          return {
            toolCalls: [
              { id: "bg-1", name: "bash", arguments: JSON.stringify({ command: slowCommand("background-finished"), background: true }) },
            ],
          };
        }
        if (mainSteps === 2) {
          const jobId = jobIdFromToolMessages(request.messages);
          expect(jobId).toBeDefined();
          return {
            toolCalls: [
              { id: "fg-1", name: "bash", arguments: JSON.stringify({ command: "echo foreground-ok" }) },
              { id: "wait-1", name: "bash_job", arguments: JSON.stringify({ action: "wait", jobId, timeoutMs: 5000 }) },
            ],
          };
        }
        return { text: "Background work finished." };
      },
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Run the long command in the background", mode: "build" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      const tools = final.messages.filter((message) => message.role === "tool");
      const started = tools.find((message) => message.toolName === "bash" && message.content.includes("Started job_"));
      expect(started?.content).toContain("Started job_");
      expect(tools.some((message) => message.toolName === "bash" && message.content.includes("foreground-ok"))).toBe(true);
      const waited = tools.find((message) => message.toolName === "bash_job");
      expect(waited?.content).toContain("completed");
      expect(waited?.content).toContain("background-finished");
      expect(final.messages.at(-1)?.content).toBe("Background work finished.");
      expect(eventsOfType(ctx.events, "run.completed").at(-1)?.status).toBe("completed");
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("subagents cannot start background jobs", async () => {
    let mainSteps = 0;
    let subagentToolResult = "";
    const ctx = await setupFakeEngine({
      steps: (request) => {
        const isMain = request.tools.some((tool) => tool.name === "update_task") && request.tools.some((tool) => tool.name === "subagent");
        if (isMain) {
          mainSteps += 1;
          if (mainSteps === 1) {
            return {
              toolCalls: [
                {
                  id: "sub-1",
                  name: "subagent",
                  arguments: JSON.stringify({ title: "Worker", task: "Try to offload a command.", access: "workspace" }),
                },
              ],
            };
          }
          return { text: "Subagent could not offload." };
        }
        const last = request.messages[request.messages.length - 1];
        if (last.role === "tool") {
          subagentToolResult = last.content;
          return { text: "Background unavailable." };
        }
        return {
          toolCalls: [
            { id: "sub-bg", name: "bash", arguments: JSON.stringify({ command: slowCommand("should-not-run"), background: true }) },
          ],
        };
      },
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Delegate this", mode: "build" });
      await ctx.engine.waitForIdle(session.id);
      expect(subagentToolResult).toContain("Background jobs are not available for this agent");
      const final = ctx.engine.getSession(session.id);
      expect(final.messages.some((message) => message.role === "tool" && message.content.includes("Started job_"))).toBe(false);
    } finally {
      await ctx.cleanup();
    }
  }, 20000);
});
