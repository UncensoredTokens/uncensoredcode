import { useState } from "react";
import { act } from "react";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { testRender } from "@opentui/react/test-utils";
import { UncensoredCodeClient } from "@uncensoredcode/client";
import { PROVIDER_PRESETS, type Plan } from "@uncensoredcode/protocol";
import { App } from "../src/tui/App.tsx";
import { Splash, splashFrame, splashLine, splashProgress } from "../src/tui/Splash.tsx";
import { LOADER_PERSONAS } from "../src/tui/loader.ts";
import { startFakeCliDaemon, type FakeCliDaemon, type FakeDaemonHandlers } from "./fake-daemon.ts";

process.env.UNCENSOREDCODE_REDUCED_MOTION = "1";
process.env.UNCENSOREDCODE_NO_SOUND = "1";

const originalConsoleError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  const first = typeof args[0] === "string" ? args[0] : "";
  if (first.includes("not wrapped in act") || first.includes("not configured to support act")) return;
  originalConsoleError(...args);
};

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "uncensoredcode-tui-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop();
    if (cleanup) {
      try {
        await cleanup();
      } catch {
        undefined;
      }
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        undefined;
      }
    }
  }
});

interface MountedTui {
  daemon: FakeCliDaemon;
  screen: Awaited<ReturnType<typeof testRender>>;
  cwd: string;
  frame: () => string;
  waitForText: (text: string, timeoutMs?: number) => Promise<string>;
  type: (text: string) => Promise<void>;
  enter: () => void;
  key: (name: string, modifiers?: { ctrl?: boolean; shift?: boolean; meta?: boolean }) => void;
}

function loaderPersonaName(frame: string): string | undefined {
  return LOADER_PERSONAS.find((persona) => frame.includes(`${persona.name} ${persona.verb}`))?.name;
}

async function waitForIdle(tui: MountedTui, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await tui.screen.renderOnce();
    const text = tui.frame();
    if (text.includes("enter send") && !text.includes("· running")) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for idle:\n${tui.frame()}`);
}

async function mountTui(
  handlers: FakeDaemonHandlers = {},
  options: {
    width?: number;
    height?: number;
    sessionId?: string;
    cwd?: string;
    kittyKeyboard?: boolean;
    prepare?: (daemon: FakeCliDaemon, client: UncensoredCodeClient, cwd: string) => Promise<string | undefined | void>;
  } = {},
): Promise<MountedTui> {
  const daemon = startFakeCliDaemon({ handlers });
  cleanups.push(() => daemon.stop());
  const cwd = options.cwd ?? makeTempDir();
  const client = new UncensoredCodeClient({ baseUrl: daemon.baseUrl, token: daemon.token });
  const preparedSessionId = options.prepare ? await options.prepare(daemon, client, cwd) : undefined;
  const screen = await testRender(
    <App client={client} cwd={cwd} initialSessionId={options.sessionId ?? preparedSessionId ?? undefined} spawned={false} />,
    {
      width: options.width ?? 100,
      height: options.height ?? 32,
      kittyKeyboard: options.kittyKeyboard === true,
    },
  );
  cleanups.push(async () => {
    await screen.dispose();
  });
  // OpenTUI's test renderer can briefly hold its buffer lease while a background
  // ticker renders; return the last captured frame instead of flaking the test.
  let lastFrame = "";
  const frame = () => {
    try {
      lastFrame = screen.captureCharFrame();
      return lastFrame;
    } catch (error) {
      if (error instanceof Error && error.message.includes("OutputBusy")) return lastFrame;
      throw error;
    }
  };
  const waitForText = async (text: string, timeoutMs = 4000) => {
    const deadline = Date.now() + timeoutMs;
    let last = "";
    while (Date.now() < deadline) {
      await screen.renderOnce();
      last = frame();
      if (last.includes(text)) return last;
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    throw new Error(`Timed out waiting for "${text}" in frame:\n${last}`);
  };
  const type = async (text: string) => {
    await screen.mockInput.typeText(text);
    await screen.renderOnce();
  };
  const enter = () => {
    screen.mockInput.pressEnter();
  };
  const key = (name: string, modifiers?: { ctrl?: boolean; shift?: boolean; meta?: boolean }) => {
    if (name === "escape") screen.mockInput.pressEscape();
    else if (name === "up" || name === "down" || name === "left" || name === "right") screen.mockInput.pressArrow(name, modifiers);
    else if (name === "backspace") screen.mockInput.pressBackspace();
    else if (name === "tab") screen.mockInput.pressTab(modifiers);
    else screen.mockInput.pressKey(name, modifiers);
  };
  return { daemon, screen, cwd, frame, waitForText, type, enter, key };
}

describe("TUI smoke tests", () => {
  test("boots into an empty workspace, sends a message and streams the reply", async () => {
    const tui = await mountTui();
    const initial = await tui.waitForText("Things to try");
    expect(initial).toContain("Project overview");
    expect(initial).toContain("UncensoredCode 1.0.8");
    expect(initial).toContain("Connected");
    expect(initial).not.toContain("Demo mode");
    expect(initial).toContain("BUILD");
    expect(tui.daemon.sessions.size).toBe(1);

    await tui.type("hello uncensoredcode");
    await tui.waitForText("hello uncensoredcode");
    tui.enter();
    const frame = await tui.waitForText("Hello from uncensoredcode!");
    expect(frame).toContain("hello uncensoredcode");
    expect(frame).toContain("▣ Build");
    await tui.waitForText("12 in · 5 out");
    const session = [...tui.daemon.sessions.values()][0];
    expect(session.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect(session.title).toBe("hello uncensoredcode");
  });

  test("a stopped run keeps its partial reply and opens the full tool transcript", async () => {
    const tui = await mountTui(undefined, {
      width: 112,
      height: 36,
      prepare: async (daemon, client, cwd) => {
        const session = await client.createSession({ workspace: cwd });
        const record = daemon.sessions.get(session.id);
        if (!record) throw new Error("missing fake session");
        record.messages.push(
          { id: "u-stop", role: "user", content: "write the note", createdAt: "2026-01-01T00:00:01.000Z" },
          {
            id: "a-stop-tool",
            role: "assistant",
            content: "",
            toolCalls: [{ id: "call-stop-write", name: "write", arguments: JSON.stringify({ path: "note.txt", content: "hello from stop" }) }],
            createdAt: "2026-01-01T00:00:02.000Z",
          },
          {
            id: "t-stop-write",
            role: "tool",
            content: "Wrote 15 bytes to note.txt",
            toolCallId: "call-stop-write",
            toolName: "write",
            createdAt: "2026-01-01T00:00:03.000Z",
          },
          {
            id: "a-stop-partial",
            role: "assistant",
            content: "Partial explanation before stop",
            reasoning: "Still checking",
            interrupted: "cancelled",
            createdAt: "2026-01-01T00:00:04.000Z",
          },
        );
        record.messageCount = record.messages.length;
        return session.id;
      },
    });
    const frame = await tui.waitForText("run stopped");
    expect(frame).toContain("Partial explanation before stop");
    expect(frame).toContain("stopped");
    expect(frame).toContain("write");
    expect(frame).toContain("hello from stop");
    expect(frame).toContain("Wrote 15 bytes");
    expect(frame).toContain("1 edit");
  });

  test("help modal opens with /help, closes with escape and refocuses the composer", async () => {
    const tui = await mountTui();
    await tui.waitForText("Things to try");
    await tui.type("/help");
    tui.enter();
    const helpFrame = await tui.waitForText("Help · commands & shortcuts");
    expect(helpFrame).toContain("/connect");
    expect(helpFrame).toContain("ctrl+c quit");
    expect(helpFrame).toContain("allow for this session");
    tui.key("escape");
    await tui.screen.renderOnce();
    const deadline = Date.now() + 2000;
    let closed = false;
    while (Date.now() < deadline) {
      await tui.screen.renderOnce();
      if (!tui.frame().includes("Help · commands & shortcuts")) {
        closed = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    expect(closed).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 40));
    await tui.type("after help");
    tui.enter();
    await tui.waitForText("Hello from uncensoredcode!");
    const session = [...tui.daemon.sessions.values()][0];
    expect(session.messages.some((message) => message.role === "user" && message.content === "after help")).toBe(true);
  });

  test("bare slash opens every command, arrows and tab navigate, and typos are guessed", async () => {
    const tui = await mountTui(undefined, { width: 110, height: 30 });
    const initial = await tui.waitForText("Things to try");
    const topRow = initial.split("\n")[0] ?? "";
    expect(topRow).toContain("# New session");
    expect(topRow).not.toContain("PLAN");
    expect(initial).toContain("BUILD");
    expect(initial).toContain("Project overview");

    await tui.type("/");
    const menu = await tui.waitForText("/connect");
    expect(menu).toContain("Commands · 28 commands");
    expect(menu).toContain("/connect");
    expect(menu).toContain("/model");
    expect(menu).toContain("/new");
    expect(menu).toContain("enter run");
    tui.key("down");
    await tui.screen.renderOnce();
    tui.key("tab");
    const completed = await tui.waitForText("/model");
    expect(completed).toContain("BUILD");
    tui.screen.mockInput.pressKey("a", { ctrl: true });
    tui.screen.mockInput.pressKey("k", { ctrl: true });
    await tui.type("/modle");
    const guess = await tui.waitForText("Did you mean");
    expect(guess).toContain("model");
    tui.enter();
    const deadline = Date.now() + 2000;
    let afterGuess = tui.frame();
    while (Date.now() < deadline && afterGuess.includes("Did you mean")) {
      await tui.screen.renderOnce();
      afterGuess = tui.frame();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(afterGuess).not.toContain("Did you mean");
    expect(afterGuess).toContain("/model");
    tui.screen.mockInput.pressKey("a", { ctrl: true });
    tui.screen.mockInput.pressKey("k", { ctrl: true });
    await tui.type("/");
    await tui.waitForText("enter run");
    tui.key("escape");
    const closedBy = Date.now() + 2000;
    let closedFrame = tui.frame();
    while (Date.now() < closedBy && closedFrame.includes("enter run")) {
      await tui.screen.renderOnce();
      closedFrame = tui.frame();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(closedFrame).not.toContain("enter run");
  });

  test("/delete lists recent conversations, shows the Del shortcut, confirms, and falls back to a fresh session", async () => {
    const tui = await mountTui(undefined, { width: 110, height: 32 });
    await tui.waitForText("Things to try");
    const originalId = [...tui.daemon.sessions.keys()][0];
    await tui.type("/delete");
    tui.enter();
    await tui.waitForText("Delete a conversation");
    const list = await tui.waitForText("New session");
    expect(list).toContain("Del");
    expect(list).toContain("Del or d delete");
    tui.key("d");
    const confirm = await tui.waitForText("Delete “");
    expect(confirm).toContain("y / enter confirm");
    tui.key("y");
    const deadline = Date.now() + 2500;
    while (Date.now() < deadline && tui.daemon.sessions.has(originalId)) {
      await tui.screen.renderOnce();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(tui.daemon.sessions.has(originalId)).toBe(false);
    tui.key("escape");
    await tui.waitForText("Deleted conversation");
    expect(tui.daemon.sessions.size).toBe(1);
  });

  test("/skills opens the manager, pastes a full SKILL.md after n, creates it, and enables it for the session", async () => {
    const tui = await mountTui(undefined, { width: 110, height: 34 });
    await tui.waitForText("Things to try");
    await tui.type("/skills");
    tui.enter();
    const modal = await tui.waitForText("No skills installed yet.");
    expect(modal).toContain("Skills");
    tui.key("n");
    const editor = await tui.waitForText("New skill · paste a full SKILL.md");
    expect(editor).toContain("ctrl+s create");
    await new Promise((resolve) => setTimeout(resolve, 50));
    await tui.screen.renderOnce();
    await tui.screen.mockInput.pasteBracketedText(
      "---\nname: Release Check\ndescription: Verify a release safely\n---\n\n# Release Check\n\nRun the tests.\nCheck the changelog.\n",
    );
    const pasted = await tui.waitForText("Release Check");
    expect(pasted).toContain("Verify a release safely");
    tui.key("s", { ctrl: true });
    const session = [...tui.daemon.sessions.values()][0];
    const deadline = Date.now() + 2500;
    let createdFrame = tui.frame();
    while (Date.now() < deadline && !(createdFrame.includes("[x]") && createdFrame.includes("Release Check") && !createdFrame.includes("New skill · paste"))) {
      await tui.screen.renderOnce();
      createdFrame = tui.frame();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(createdFrame).toContain("[x]");
    expect(createdFrame).toContain("Release Check");
    expect(session.enabledSkills).toEqual(["release-check"]);
    const createRequest = tui.daemon.requests.find((request) => request.method === "POST" && request.path === "/v1/skills");
    expect(createRequest?.body).toMatchObject({ scope: "user" });
    expect((createRequest?.body as { content?: string }).content).toContain("Check the changelog.");
    tui.key("escape");
    await new Promise((resolve) => setTimeout(resolve, 60));
    await tui.screen.renderOnce();
    expect(tui.frame()).not.toContain("No skills installed yet.");
  });

  test("queues a message during a run, shows it at the bottom, then keeps it visible when sent", async () => {
    const tui = await mountTui(
      {
        onMessage: async (ctx) => {
          const first = ctx.text.includes("first");
          await ctx.sleep(first ? 180 : 10);
          const text = first ? "first reply done" : "second reply done";
          await ctx.deltas(`assistant-${ctx.runId}`, [text]);
          ctx.emit({ type: "message.completed", message: ctx.assistantMessage(`assistant-${ctx.runId}`, text) });
          ctx.finish("completed");
        },
      },
      { width: 112, height: 34 },
    );
    await tui.waitForText("Things to try");
    await tui.type("first long job");
    tui.enter();
    await tui.waitForText("first long job");
    await new Promise((resolve) => setTimeout(resolve, 35));
    await tui.screen.renderOnce();
    await tui.type("second follow-up");
    tui.enter();
    const queued = await tui.waitForText("◷ queued");
    expect(queued).toContain("queue");
    expect(queued).toContain("second follow-up");
    expect(queued).toContain("1 waiting");
    const sent = await tui.waitForText("✓ sent");
    expect(sent).toContain("second follow-up");
    expect(sent).toContain("1 sent");
    const finalFrame = await tui.waitForText("second reply done");
    expect(finalFrame).toContain("queue");
    expect(finalFrame).toContain("second follow-up");
    expect(finalFrame).toContain("✓ sent");
    const session = [...tui.daemon.sessions.values()][0];
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && !(session.queue.length === 1 && session.queue.every((item) => item.status === "sent"))) {
      await tui.screen.renderOnce();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(session.queue.map((item) => [item.text, item.status])).toEqual([["second follow-up", "sent"]]);
    expect(session.messages.some((message) => message.role === "user" && message.content === "second follow-up")).toBe(true);
  });

  test("/agents starts a research subagent, shows live status, and opens its transcript", async () => {
    const tui = await mountTui(undefined, { width: 112, height: 34 });
    await tui.waitForText("Things to try");
    await tui.type("/agents");
    tui.enter();
    const empty = await tui.waitForText("No subagents yet.");
    expect(empty).toContain("Subagents");
    tui.key("n");
    const form = await tui.waitForText("research (read-only)");
    expect(form).toContain("type the task");
    await new Promise((resolve) => setTimeout(resolve, 50));
    await tui.screen.renderOnce();
    await tui.type("Inspect the parser");
    tui.enter();
    const done = await tui.waitForText("Completed: Inspect the parser");
    expect(done).toContain("done");
    const startRequest = tui.daemon.requests.find((request) => request.method === "POST" && request.path.endsWith("/agents"));
    expect(startRequest?.body).toEqual({ task: "Inspect the parser", access: "research" });
    await tui.screen.renderOnce();
    tui.enter();
    const detail = await tui.waitForText("Findings for Inspect the parser");
    expect(detail).toContain("subagent transcript");
    expect(detail).toContain("tool read");
    expect(detail).toContain("read result");
    tui.key("escape");
    await tui.waitForText("Subagents");
    await new Promise((resolve) => setTimeout(resolve, 40));
    await tui.screen.renderOnce();
    tui.key("escape");
    const closeDeadline = Date.now() + 2000;
    while (Date.now() < closeDeadline && tui.frame().includes("Subagents")) {
      await tui.screen.renderOnce();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(tui.frame()).not.toContain("Subagents keep their own transcript");
    const session = [...tui.daemon.sessions.values()][0];
    await waitForIdle(tui);
    expect(session.subagents).toHaveLength(1);
    expect(session.subagents[0]).toMatchObject({ title: "Inspect the parser", access: "research", status: "done" });
  });

  test("/rename updates the session title from the terminal", async () => {
    const tui = await mountTui(undefined, { width: 110, height: 30 });
    await tui.waitForText("Things to try");
    await tui.type("/rename Release hardening");
    tui.enter();
    const renamed = await tui.waitForText("Renamed to “Release hardening”.");
    expect(renamed).toContain("Release hardening");
    const session = [...tui.daemon.sessions.values()][0];
    expect(session.title).toBe("Release hardening");
  });

  test("right-clicking a user message opens the Message menu and retracts it with R", async () => {
    const tui = await mountTui(undefined, { width: 100, height: 32 });
    await tui.waitForText("Things to try");
    await tui.type("right click retract");
    tui.enter();
    await tui.waitForText("Hello from uncensoredcode!");
    await waitForIdle(tui);
    const lines = tui.frame().split("\n");
    const row = lines.findIndex((line, index) => index > 1 && line.includes("right click retract"));
    expect(row).toBeGreaterThan(0);
    await tui.screen.mockMouse.click(8, row, 2);
    const menu = await tui.waitForText("Edit message");
    expect(menu).toContain("Retract message");
    expect(menu).toContain("Workspace files are not reverted");
    tui.key("r");
    await tui.waitForText("Message retracted");
    const session = [...tui.daemon.sessions.values()][0];
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && session.messages.length > 0) {
      await tui.screen.renderOnce();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(session.messages).toEqual([]);
    // The retracted prompt returns to the composer so it can be edited and sent again.
    const restored = await tui.waitForText("back in the composer");
    expect(restored).toContain("Build");
    expect(tui.frame()).toContain("right click retract");
    tui.enter();
    await tui.waitForText("Hello from uncensoredcode!");
    expect(session.messages.some((message) => message.role === "user" && message.content === "right click retract")).toBe(true);
  });

  test("editing a user message from the right-click menu rewinds and reruns it", async () => {
    const tui = await mountTui(undefined, { width: 100, height: 32 });
    await tui.waitForText("Things to try");
    await tui.type("first tui prompt");
    tui.enter();
    await tui.waitForText("Hello from uncensoredcode!");
    await waitForIdle(tui);
    const lines = tui.frame().split("\n");
    const row = lines.findIndex((line, index) => index > 1 && line.includes("first tui prompt"));
    expect(row).toBeGreaterThan(0);
    await tui.screen.mockMouse.click(8, row, 2);
    await tui.waitForText("Edit message");
    tui.key("e");
    const editor = await tui.waitForText("ctrl+s to resend");
    expect(editor).toContain("first tui prompt");
    tui.screen.mockInput.pressKey("a", { ctrl: true });
    tui.screen.mockInput.pressKey("k", { ctrl: true });
    await tui.type("edited tui prompt");
    await tui.waitForText("edited tui prompt");
    tui.screen.mockInput.pressKey("s", { ctrl: true });
    await tui.waitForText("edited tui prompt");
    await waitForIdle(tui);
    const deadline = Date.now() + 2500;
    let session = [...tui.daemon.sessions.values()][0];
    while (Date.now() < deadline && session.messages[0]?.content !== "edited tui prompt") {
      await tui.screen.renderOnce();
      await new Promise((resolve) => setTimeout(resolve, 25));
      session = [...tui.daemon.sessions.values()][0];
    }
    expect(session.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect(session.messages[0].content).toBe("edited tui prompt");
    expect(session.messages[1].content).toContain("Hello from uncensoredcode!");
  });

  test("manifest aliases like /? and /show-reasoning reach their canonical handlers, and /thinking sets the level", async () => {
    const tui = await mountTui();
    await tui.waitForText("Things to try");
    expect(tui.frame()).toContain("thinking: high");
    await tui.type("/?");
    tui.enter();
    const helpFrame = await tui.waitForText("Help · commands & shortcuts");
    expect(helpFrame).toContain("/connect");
    expect(helpFrame).not.toContain("/settings");
    expect(helpFrame).not.toContain("/animations");
    tui.key("escape");
    await new Promise((resolve) => setTimeout(resolve, 80));
    await tui.screen.renderOnce();
    await tui.type("/show-reasoning");
    tui.enter();
    await tui.waitForText("Thinking blocks expanded.");
    await tui.type("/show-reasoning");
    tui.enter();
    await tui.waitForText("Thinking blocks collapsed.");
    await tui.type("/thinking");
    tui.enter();
    const thinkingFrame = await tui.waitForText("Thinking level: high");
    expect(thinkingFrame).toContain("supported by this model");
    await tui.type("/thinking low");
    tui.enter();
    await tui.waitForText("Thinking level set to low.");
    expect(tui.frame()).toContain("thinking: low");
    expect(tui.frame()).toContain("thinking low");
    await tui.type("/expand");
    tui.enter();
    await tui.waitForText("Tool details expanded.");
  });

  test("shows a loader persona while waiting and rotates it between requests", async () => {
    const handlers: FakeDaemonHandlers = {
      onMessage: async (ctx) => {
        await ctx.sleep(450);
        await ctx.deltas(`msg-loader-${ctx.runId}`, ["Loaded by a tiny helper.\n"]);
        ctx.emit({
          type: "message.completed",
          message: ctx.assistantMessage(`msg-loader-${ctx.runId}`, "Loaded by a tiny helper.\n"),
        });
      },
    };
    const tui = await mountTui(handlers, { width: 110, height: 30 });
    await tui.waitForText("Things to try");
    const seen: string[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      await tui.type(attempt === 0 ? "first slow request" : "second slow request");
      tui.enter();
      const deadline = Date.now() + 3000;
      let matchedId: string | undefined;
      let matchedLine = "";
      let captured = "";
      while (Date.now() < deadline) {
        await tui.screen.renderOnce();
        const text = tui.frame();
        const persona = LOADER_PERSONAS.find((entry) => text.includes(`${entry.name} ${entry.verb} · thinking`));
        if (persona) {
          matchedId = persona.id;
          captured = text;
          matchedLine = `${persona.name} ${persona.verb} · thinking`;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 15));
      }
      expect(matchedId).toBeDefined();
      expect(captured).toContain("· thinking");
      expect(captured).not.toContain("is working");
      const rows = captured.split("\n");
      const topRow = rows[0] ?? "";
      expect(topRow).toContain("# ");
      expect(topRow).not.toContain(matchedLine);
      expect(rows.findIndex((row) => row.includes(matchedLine))).toBeGreaterThan(1);
      if (matchedId) seen.push(matchedId);
      await tui.waitForText("Loaded by a tiny helper.");
      await waitForIdle(tui);
    }
    expect(seen).toHaveLength(2);
    expect(seen[0]).not.toBe(seen[1]);
  }, 15000);

  test("approval requests can be allowed with the A key and denied with the D key", async () => {
    let approvalCounter = 0;
    const handlers: FakeDaemonHandlers = {
      onMessage: async (ctx) => {
        const approvalId = `appr-${++approvalCounter}`;
        const callId = `call-${approvalCounter}`;
        ctx.emit({
          type: "tool.started",
          toolCallId: callId,
          name: "bash",
          arguments: '{"command":"bun test"}',
          summary: "bun test",
        });
        const decision = await ctx.requestApproval({
          id: approvalId,
          toolCallId: callId,
          toolName: "bash",
          arguments: '{"command":"bun test"}',
          summary: "Run the test suite",
        });
        ctx.emit({
          type: "tool.completed",
          toolCallId: callId,
          name: "bash",
          result: decision === "deny" ? "denied by user" : "12 tests passed",
          isError: decision === "deny",
        });
        await ctx.deltas("msg-approval", [`decision ${decision}\n`]);
        ctx.emit({
          type: "message.completed",
          message: ctx.assistantMessage("msg-approval", `decision ${decision}\n`),
        });
      },
    };
    const tui = await mountTui(handlers);
    await tui.waitForText("Things to try");
    await tui.type("run the tests");
    tui.enter();
    const approvalFrame = await tui.waitForText("APPROVAL NEEDED");
    expect(approvalFrame).toContain("bash");
    expect(approvalFrame).toContain("Run the test suite");
    expect(approvalFrame).toContain("[A]");
    expect(approvalFrame).toContain("allow for this session");
    tui.key("a");
    const allowed = await tui.waitForText("decision allow_once");
    expect(allowed).toContain("Allowed once");
    expect(tui.daemon.approvals).toEqual([{ id: "appr-1", decision: "allow_once" }]);
    expect(allowed).toContain("$ Bash bun test");

    await tui.waitForText("▣ Build");
    await waitForIdle(tui);
    await tui.type("run them again");
    tui.enter();
    await tui.waitForText("APPROVAL NEEDED");
    tui.key("d");
    const denied = await tui.waitForText("decision deny");
    expect(denied).toContain("Denied");
    expect(tui.daemon.approvals.map((entry) => entry.decision)).toEqual(["allow_once", "deny"]);

    await waitForIdle(tui);
    await tui.type("run them a third time");
    tui.enter();
    await tui.waitForText("APPROVAL NEEDED");
    await tui.type("/allow-run");
    tui.enter();
    const runAllowed = await tui.waitForText("decision allow_session");
    expect(runAllowed).toContain("Allowed for this session");
    expect(tui.daemon.approvals.map((entry) => entry.decision)).toEqual(["allow_once", "deny", "allow_session"]);
  });

  test("access controls are removed and /sound updates the shared preference", async () => {
    const tui = await mountTui(undefined, { width: 112, height: 34 });
    await tui.waitForText("Things to try");
    await tui.type("/?");
    tui.enter();
    const helpFrame = await tui.waitForText("Help · commands & shortcuts");
    expect(helpFrame).not.toContain("/permissions");
    expect(helpFrame).not.toContain("full access");
    tui.key("escape");
    await new Promise((resolve) => setTimeout(resolve, 80));
    await tui.screen.renderOnce();
    expect(tui.frame()).not.toContain("FULL ACCESS");
    expect(tui.frame()).not.toContain("ASK ·");
    await tui.type("/sound off");
    tui.enter();
    const offFrame = await tui.waitForText("Completion sound off.");
    expect(offFrame).not.toContain("FULL ACCESS");
    expect(tui.daemon.requests.some((request) => request.method === "PATCH" && (request.body as { completionSound?: boolean } | undefined)?.completionSound === false)).toBe(true);
    await tui.type("/sound on");
    tui.enter();
    await tui.waitForText("Completion sound on.");
    expect(tui.daemon.requests.some((request) => request.method === "PATCH" && (request.body as { completionSound?: boolean } | undefined)?.completionSound === true)).toBe(true);
  });

  test("legacy all-done plans are not shown and Plan mode still sends on the old session", async () => {
    let sessionId = "";
    const tui = await mountTui(undefined, {
      width: 110,
      height: 34,
      prepare: async (daemon, client, cwd) => {
        const session = await client.createSession({ workspace: cwd, mode: "plan" });
        sessionId = session.id;
        const stored = daemon.sessions.get(session.id);
        if (stored) {
          stored.plan = {
            id: "plan-old-done",
            goal: "Old finished plan marker",
            summary: "Everything was already finished",
            tasks: [{ id: "t1", title: "Finished task", description: "Done", status: "done" }],
            risks: [],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
        }
        return session.id;
      },
    });
    await tui.waitForText("demo/demo-small");
    await tui.screen.renderOnce();
    expect(tui.frame()).not.toContain("CURRENT PLAN");
    expect(tui.frame()).not.toContain("Old finished plan marker");
    await tui.type("/plan");
    tui.enter();
    await tui.waitForText("Plan mode on");
    await tui.type("plan something new");
    tui.enter();
    await tui.waitForText("Hello from uncensoredcode!");
    await waitForIdle(tui);
    expect(tui.frame()).not.toContain("CURRENT PLAN");
    const sent = tui.daemon.requests.find((request) => request.method === "POST" && request.path.endsWith("/messages"));
    expect((sent?.body as { mode?: string } | undefined)?.mode).toBe("plan");
    expect(sessionId.length).toBeGreaterThan(0);
  });

  test("thinking is collapsed by default, expands on click, and toggles with /reasoning", async () => {
    const handlers: FakeDaemonHandlers = {
      onMessage: async (ctx) => {
        await ctx.deltas("msg-think", ["Final answer.\n"], 0, ["Private reasoning detail."]);
        ctx.emit({
          type: "message.completed",
          message: ctx.assistantMessage("msg-think", "Final answer.\n", { reasoning: "Private reasoning detail." }),
        });
      },
    };
    const tui = await mountTui(handlers, { width: 112, height: 34 });
    await tui.waitForText("Things to try");
    await tui.type("think first");
    tui.enter();
    await tui.waitForText("Final answer.");
    await waitForIdle(tui);
    await tui.screen.renderOnce();
    const collapsed = tui.frame();
    expect(collapsed).toContain("+ Thought · demo small");
    expect(collapsed).not.toContain("Private reasoning detail.");
    const row = collapsed.split("\n").findIndex((line) => line.includes("+ Thought · demo small"));
    expect(row).toBeGreaterThan(0);
    await tui.screen.mockMouse.click(10, row, 0);
    await tui.waitForText("Private reasoning detail.");
    await tui.type("/reasoning");
    tui.enter();
    await tui.waitForText("Thinking blocks expanded.");
    await tui.type("/reasoning");
    tui.enter();
    await tui.waitForText("Thinking blocks collapsed.");
    await tui.screen.renderOnce();
    expect(tui.frame()).not.toContain("Private reasoning detail.");
    await tui.type("/reasoning");
    tui.enter();
    await tui.waitForText("Thinking blocks expanded.");
    await tui.waitForText("Private reasoning detail.");
  });

  test("run completion stats render under the final TUI response", async () => {
    const handlers: FakeDaemonHandlers = {
      onMessage: async (ctx) => {
        await ctx.deltas("msg-stats", ["Measured answer.\n"], 0);
        const message = ctx.assistantMessage("msg-stats", "Measured answer.\n");
        ctx.emit({ type: "message.completed", message });
        ctx.emit({
          type: "run.completed",
          kind: "agent",
          status: "completed",
          messageId: "msg-stats",
          stats: {
            startedAt: new Date(Date.now() - 12400).toISOString(),
            finishedAt: new Date().toISOString(),
            durationMs: 12400,
            inputTokens: 1000,
            outputTokens: 284,
            totalTokens: 1284,
            reasoningTokens: 40,
            tokensPerSecond: 103.5,
          },
        });
      },
    };
    const tui = await mountTui(handlers, { width: 112, height: 34 });
    await tui.waitForText("Things to try");
    await tui.type("measure this");
    tui.enter();
    const frame = await tui.waitForText("1.3k tokens · 103.5 tok/s · 12.4s");
    expect(frame).toContain("Measured answer.");
  });

  test("a finished subagent is not pinned in the terminal strip and stays in agent history", async () => {
    const handlers: FakeDaemonHandlers = {
      onMessage: async (ctx) => {
        ctx.emit({ type: "message.completed", message: ctx.assistantMessage("reply-new", "Fresh reply.\n") });
      },
    };
    const tui = await mountTui(handlers, {
      width: 112,
      height: 34,
      prepare: async (daemon, client, cwd) => {
        const session = await client.createSession({ workspace: cwd });
        const old = new Date(Date.now() - 60_000).toISOString();
        const stored = daemon.sessions.get(session.id)!;
        stored.messages.push({ id: "u-old", role: "user", content: "old question", createdAt: old });
        stored.messages.push({ id: "a-old", role: "assistant", content: "old answer", createdAt: old });
        stored.subagents.push({
          id: "sub-old",
          title: "Probe subagent",
          task: "probe",
          access: "research",
          status: "done",
          summary: "probe report",
          createdAt: old,
          finishedAt: old,
        });
        stored.messageCount = stored.messages.length;
        return session.id;
      },
    });
    await tui.waitForText("old answer");
    expect(tui.frame()).not.toContain("Probe subagent");
    await tui.type("a brand new request");
    tui.enter();
    await tui.waitForText("Fresh reply.");
    expect(tui.frame()).not.toContain("Probe subagent");
    expect([...tui.daemon.sessions.values()][0].subagents).toHaveLength(1);
  });

  test("context meter follows current contextTokens, not cumulative usage totals", async () => {
    const handlers: FakeDaemonHandlers = {
      onMessage: async (ctx) => {
        const message = ctx.assistantMessage("msg-context", "Done probing.\n");
        ctx.session.usage = { inputTokens: 40000, outputTokens: 1000, totalTokens: 41000 };
        ctx.session.contextTokens = 1500;
        ctx.emit({ type: "usage.updated", usage: ctx.session.usage });
        ctx.emit({ type: "session.updated", session: { ...ctx.session } });
        ctx.emit({ type: "message.completed", message });
      },
    };
    const tui = await mountTui(handlers, { width: 112, height: 34 });
    await tui.waitForText("Things to try");
    await tui.type("probe the silo directory");
    tui.enter();
    const frame = await tui.waitForText("5% used");
    expect(frame).toContain("1,500 tokens");
    expect(frame).not.toContain("100%");
    // Lifetime session usage still shows separately in the Context panel.
    expect(frame).toContain("41.0k total");
  });

  test("outside-folder approval names the folder and grants it for the session", async () => {
    const handlers: FakeDaemonHandlers = {
      onMessage: async (ctx) => {
        const decision = await ctx.requestApproval({
          id: "appr-out",
          toolCallId: "call-out",
          toolName: "read",
          arguments: '{"path":"../secrets/a.txt"}',
          summary: "Read ../secrets/a.txt",
          kind: "outside_workspace",
          outsidePaths: ["C:\\Users\\me\\secrets\\a.txt"],
          outsideDirectory: "C:\\Users\\me\\secrets",
        });
        ctx.emit({
          type: "message.completed",
          message: ctx.assistantMessage("msg-out", `decision ${decision}\n`),
        });
      },
    };
    const tui = await mountTui(handlers, { width: 110, height: 34 });
    await tui.waitForText("Things to try");
    await tui.type("read outside");
    tui.enter();
    const frame = await tui.waitForText("wants to access a folder outside the workspace");
    expect(frame).toContain("OUTSIDE FOLDER");
    expect(frame).toContain("demo-small");
    expect(frame).toContain("Users\\me\\secrets");
    expect(frame).toContain("allow folder");
    expect(frame).toContain("[A]");
    expect(frame).not.toContain("[S]");
    expect(frame).not.toContain("[F]");
    // S and F are ignored on outside-folder approvals.
    tui.key("s");
    await new Promise((resolve) => setTimeout(resolve, 60));
    await tui.screen.renderOnce();
    expect(tui.daemon.approvals).toEqual([]);
    tui.key("a");
    const allowed = await tui.waitForText("decision allow_once");
    expect(allowed).toContain("Allowed folder for this session");
    expect(tui.daemon.approvals).toEqual([{ id: "appr-out", decision: "allow_once" }]);
  });

  test("plan card renders without approval and the next Build message runs from the plan", async () => {
    const plan: Plan = {
      id: "plan-1",
      goal: "Ship the widget",
      summary: "Two steps",
      tasks: [
        { id: "t1", title: "Design the widget", description: "", status: "pending" },
        { id: "t2", title: "Test the widget", description: "", status: "pending" },
      ],
      risks: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const handlers: FakeDaemonHandlers = {
      onMessage: async (ctx) => {
        if (ctx.mode === "plan") {
          ctx.emit({ type: "plan.updated", plan });
          await ctx.deltas("msg-plan", ["Here is my plan.\n"]);
          ctx.emit({ type: "message.completed", message: ctx.assistantMessage("msg-plan", "Here is my plan.\n") });
          return;
        }
        await ctx.deltas("msg-build", ["Building from the current plan now!\n"]);
        ctx.emit({ type: "message.completed", message: ctx.assistantMessage("msg-build", "Building from the current plan now!\n") });
      },
    };
    const tui = await mountTui(handlers);
    await tui.waitForText("Things to try");
    await tui.type("/plan");
    tui.enter();
    await tui.waitForText("Plan mode on");
    const composerFrame = tui.frame();
    expect(composerFrame).toContain("PLAN");

    await tui.type("ship the widget");
    tui.enter();
    const planFrame = await tui.waitForText("Ship the widget");
    expect(planFrame).toContain("Ship the widget");
    expect(planFrame).toContain("0/2");
    expect(planFrame).not.toContain("awaiting approval");
    expect(planFrame).toContain("Design the widget");
    expect(planFrame).not.toContain("ctrl+a");
    await tui.waitForText("Here is my plan.");

    const deadline = Date.now() + 3000;
    let idle = false;
    while (Date.now() < deadline) {
      await tui.screen.renderOnce();
      const text = tui.frame();
      if (text.includes("0/2") && !text.includes("running")) {
        idle = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(idle).toBe(true);
    await tui.type("/build");
    tui.enter();
    await tui.waitForText("Build mode on");
    await tui.type("ship the widget");
    tui.enter();
    const building = await tui.waitForText("Building from the current plan now!");
    expect(building).toContain("current plan");
    const session = tui.daemon.sessions.get([...tui.daemon.sessions.keys()][0]);
    expect(session?.mode).toBe("build");
    expect(session?.plan?.goal).toBe("Ship the widget");
  });

  test("connect modal walks through preset, form, model choice and updates the session", async () => {
    const tui = await mountTui();
    await tui.waitForText("Things to try");
    await tui.type("/connect");
    tui.enter();
    const presetFrame = await tui.waitForText("Connect a provider");
    expect(presetFrame).toContain("UncensoredTokens");
    expect(presetFrame).toContain("Ollama");
    const localIndex = PROVIDER_PRESETS.findIndex((preset) => preset.id === "ollama");
    expect(localIndex).toBeGreaterThan(0);
    for (let index = 0; index < localIndex; index++) {
      tui.key("down");
      await tui.screen.renderOnce();
    }
    await tui.waitForText("❯ Ollama");
    tui.enter();
    const formFrame = await tui.waitForText("Connect · Ollama");
    expect(formFrame).toContain("optional — leave blank for local servers");
    tui.enter();
    const chooseFrame = await tui.waitForText("Choose a model · Ollama");
    expect(chooseFrame).toContain("2 found");
    expect(chooseFrame).toContain("Skip for now");
    tui.key("down");
    tui.enter();
    const connected = await tui.waitForText("Connected Ollama");
    const session = [...tui.daemon.sessions.values()][0];
    expect(session.modelId).not.toBe("demo-small");
    expect(session.providerId).not.toBe("demo");
    expect(session.providerId).toContain("ollama");
    expect(connected).toContain(session.modelId);
    expect(tui.daemon.requests.some((request) => request.method === "POST" && request.path === "/v1/providers")).toBe(true);
    expect(tui.daemon.requests.some((request) => request.method === "PATCH" && request.path === "/v1/config")).toBe(true);
  });

  test("connect modal validates the API key, masks input and submits the typed key", async () => {
    const tui = await mountTui();
    await tui.waitForText("Things to try");
    await tui.type("/provider");
    tui.enter();
    await tui.waitForText("Connect a provider");
    tui.key("escape");
    await new Promise((resolve) => setTimeout(resolve, 80));
    await tui.screen.renderOnce();
    expect(tui.frame()).not.toContain("Connect a provider");

    await tui.type("/connect");
    tui.enter();
    await tui.waitForText("❯ UncensoredTokens");
    tui.enter();
    await tui.waitForText("Connect · UncensoredTokens");
    await tui.type(" team");
    await tui.screen.renderOnce();
    expect(tui.frame()).toContain("UncensoredTokens team");
    tui.key("down");
    await tui.screen.renderOnce();
    tui.key("down");
    await tui.screen.renderOnce();
    expect(tui.frame()).toContain("required · ut_live_...");
    tui.enter();
    const validation = await tui.waitForText("UncensoredTokens requires an API key");
    expect(validation).toContain("Connect · UncensoredTokens");
    expect(tui.daemon.requests.some((request) => request.method === "POST" && request.path === "/v1/providers")).toBe(false);

    await tui.type("ut_live_secret_key");
    await tui.screen.renderOnce();
    const masked = tui.frame();
    expect(masked).toContain("••••••••••••••••••");
    expect(masked).not.toContain("ut_live_secret_key");
    expect(masked).toContain("18 characters");
    tui.enter();
    const modelsFrame = await tui.waitForText("Choose a model · UncensoredTokens");
    expect(modelsFrame).toContain("2 found");
    tui.enter();
    const connected = await tui.waitForText("Connected UncensoredTokens");
    const mainColumnText = connected
      .split("\n")
      .map((line) => line.split("│").slice(0, -1).join(" "))
      .join(" ")
      .replace(/\s+/g, " ");
    expect(mainColumnText).toContain("this session now uses uncensoredtokens-1-small");
    const createRequest = tui.daemon.requests.find((request) => request.method === "POST" && request.path === "/v1/providers");
    expect(createRequest?.body).toMatchObject({
      preset: "uncensoredtokens",
      kind: "uncensoredtokens",
      name: "UncensoredTokens team",
      baseUrl: "https://uncensoredtokens.com/api/v1",
      apiKey: "ut_live_secret_key",
    });
    const session = [...tui.daemon.sessions.values()][0];
    expect(session.providerId).toBe("uncensoredtokens-1");
    expect(session.modelId).toBe("uncensoredtokens-1-small");
  });

  test("/connect with a preset or alias preselects it and invalid input falls back to the list", async () => {
    const tui = await mountTui();
    await tui.waitForText("Things to try");
    await tui.type("/connect ollama");
    tui.enter();
    const ollamaFrame = await tui.waitForText("Connect a provider");
    expect(ollamaFrame).toContain("❯ Ollama");
    expect(ollamaFrame).toContain(`${PROVIDER_PRESETS.findIndex((preset) => preset.id === "ollama") + 1}/${PROVIDER_PRESETS.length}`);
    tui.key("escape");
    await new Promise((resolve) => setTimeout(resolve, 80));
    await tui.screen.renderOnce();
    expect(tui.frame()).not.toContain("Connect a provider");

    await tui.type("/connect lm-studio");
    tui.enter();
    const lmFrame = await tui.waitForText("Connect a provider");
    expect(lmFrame).toContain("❯ LM Studio");
    expect(lmFrame).toContain(`${PROVIDER_PRESETS.findIndex((preset) => preset.id === "lmstudio") + 1}/${PROVIDER_PRESETS.length}`);
    tui.key("escape");
    await new Promise((resolve) => setTimeout(resolve, 80));
    await tui.screen.renderOnce();
    expect(tui.frame()).not.toContain("Connect a provider");

    await tui.type("/connect nope");
    tui.enter();
    const fallbackFrame = await tui.waitForText("Connect a provider");
    expect(fallbackFrame).toContain("❯ UncensoredTokens");
    expect(fallbackFrame).toContain(`1/${PROVIDER_PRESETS.length}`);
    tui.key("escape");
    const notice = await tui.waitForText("Unknown provider preset");
    expect(notice).toContain("showing all presets");
  });

  test("/model with a search query filters models before selecting", async () => {
    const tui = await mountTui();
    await tui.waitForText("Things to try");
    await tui.type("/model large");
    tui.enter();
    const filtered = await tui.waitForText("demo-large");
    expect(filtered).toContain("Models");
    expect(filtered).toContain("filter");
    expect(filtered).not.toContain("demo-small");
    tui.enter();
    const notice = await tui.waitForText("Model set to demo/demo-large");
    expect(notice).toContain("Model set to demo/demo-large");
  });

  test("/model filter accepts typed input and resets the selection", async () => {
    const tui = await mountTui();
    await tui.waitForText("Things to try");
    await tui.type("/model");
    tui.enter();
    await tui.waitForText("demo-small");
    const filterDeadline = Date.now() + 3000;
    let filtered = tui.frame();
    while (Date.now() < filterDeadline && !(filtered.includes("demo-large") && !filtered.includes("demo-small"))) {
      await tui.screen.renderOnce();
      tui.screen.mockInput.pressKey("a", { ctrl: true });
      tui.screen.mockInput.pressKey("k", { ctrl: true });
      await tui.type("large");
      await new Promise((resolve) => setTimeout(resolve, 30));
      await tui.screen.renderOnce();
      filtered = tui.frame();
    }
    expect(filtered).toContain("demo-large");
    expect(filtered).not.toContain("demo-small");
    tui.key("down");
    tui.enter();
    const notice = await tui.waitForText("Model set to demo/demo-large");
    expect(notice).toContain("Model set to demo/demo-large");
  });

  test("/model modal lists models and switches the session model", async () => {
    const tui = await mountTui();
    await tui.waitForText("Things to try");
    await tui.type("/model");
    tui.enter();
    const frame = await tui.waitForText("demo-large");
    expect(frame).toContain("Models");
    expect(frame).toContain("demo-small");
    expect(frame).toContain("128k");
    tui.key("down");
    tui.enter();
    const notice = await tui.waitForText("Model set to demo/demo-large");
    expect(notice).toContain("Model set to demo/demo-large");
    const session = [...tui.daemon.sessions.values()][0];
    expect(session.modelId).toBe("demo-large");
  });

  test("tab completes slash commands and shift+enter inserts a newline", async () => {
    const tui = await mountTui({}, { kittyKeyboard: true });
    await tui.waitForText("Things to try");
    await tui.type("/he");
    await tui.screen.renderOnce();
    tui.key("tab");
    await new Promise((resolve) => setTimeout(resolve, 30));
    await tui.screen.renderOnce();
    expect(tui.frame()).toContain("/help");
    tui.enter();
    await tui.waitForText("Help · commands & shortcuts");
    tui.key("escape");
    await new Promise((resolve) => setTimeout(resolve, 80));
    await tui.screen.renderOnce();
    expect(tui.frame()).not.toContain("Help · commands & shortcuts");

    await tui.type("line one");
    tui.screen.mockInput.pressEnter({ shift: true });
    await new Promise((resolve) => setTimeout(resolve, 40));
    await tui.type("line two");
    await tui.screen.renderOnce();
    expect(tui.frame()).toContain("line two");
    expect(tui.daemon.sessions.size).toBe(1);
    expect([...tui.daemon.sessions.values()][0].messages).toHaveLength(0);
    tui.enter();
    await tui.waitForText("Hello from uncensoredcode!");
    const session = [...tui.daemon.sessions.values()][0];
    const userMessage = session.messages.find((message) => message.role === "user");
    expect(userMessage?.content).toBe("line one\nline two");
  });

  test("swarm goal, compact, undo, redo and escape-to-cancel work from the TUI", async () => {
    const handlers: FakeDaemonHandlers = {
      onSwarm: async (ctx) => {
        const mk = (id: string, title: string, status: "queued" | "running" | "done", extra: Record<string, unknown> = {}) => ({
          id,
          taskId: id,
          title,
          role: "implementer",
          description: "",
          status,
          files: [],
          dependsOn: [],
          acceptance: [],
          ...extra,
        });
        ctx.emit({
          type: "swarm.updated",
          swarm: {
            id: "swarm-ctx",
            goal: ctx.text,
            status: "running",
            concurrency: 2,
            workers: [mk("w1", "Parser lane", "running"), mk("w2", "Test lane", "queued")],
            startedAt: new Date().toISOString(),
          },
        });
        await ctx.sleep(30);
        ctx.emit({
          type: "swarm.updated",
          swarm: {
            id: "swarm-ctx",
            goal: ctx.text,
            status: "done",
            concurrency: 2,
            workers: [mk("w1", "Parser lane", "done", { summary: "parser polished" }), mk("w2", "Test lane", "done", { summary: "six tests added" })],
            summary: "Both lanes merged cleanly",
            startedAt: new Date().toISOString(),
          },
        });
        await ctx.deltas("swarm-msg", ["Swarm wrapped up.\n"], 2);
        ctx.emit({ type: "message.completed", message: ctx.assistantMessage("swarm-msg", "Swarm wrapped up.\n") });
      },
      onMessage: async (ctx) => {
        if (ctx.text.includes("slow")) {
          await ctx.deltas("slow-msg", ["working on it…"], 2);
          await ctx.sleep(700);
          return;
        }
        await ctx.deltas("msg", ["ok\n"], 2);
        ctx.emit({ type: "message.completed", message: ctx.assistantMessage("msg", "ok\n") });
      },
    };
    const tui = await mountTui(handlers);
    await tui.waitForText("Things to try");
    await tui.type("/swarm build two lanes");
    tui.enter();
    const swarmFrame = await tui.waitForText("Parser lane");
    expect(swarmFrame).toContain("⚡ swarm");
    expect(swarmFrame).toContain("Test lane");
    const finalSwarm = await tui.waitForText("Both lanes merged cleanly");
    expect(finalSwarm).toContain("(^‿^)");
    const swarmReq = tui.daemon.requests.find((request) => request.path.endsWith("/swarm"));
    expect(swarmReq?.body).toEqual({ goal: "build two lanes" });
    await waitForIdle(tui);
    expect(tui.frame()).toContain("SWARM");

    await tui.type("/compact");
    tui.enter();
    const compacted = await tui.waitForText("Compacted context");
    expect(compacted).toContain("context compacted");
    expect([...tui.daemon.sessions.values()][0].compactions).toHaveLength(1);
    await waitForIdle(tui);

    await tui.type("/undo");
    tui.enter();
    await tui.waitForText("Undid the last change");
    await tui.type("/redo");
    tui.enter();
    await tui.waitForText("Re-applied the last undone change");

    await tui.type("/build");
    tui.enter();
    await tui.waitForText("Build mode on");
    expect(tui.frame()).toContain("BUILD");

    await tui.type("slow task");
    tui.enter();
    await tui.waitForText("working on it…");
    expect(tui.frame()).toContain("esc interrupt");
    tui.key("escape");
    await tui.waitForText("Cancelling the current run");
    await waitForIdle(tui);
    expect(tui.daemon.requests.some((request) => request.method === "POST" && request.path.endsWith("/cancel"))).toBe(true);
  }, 20000);

  test("loader keeps one persona across planning and tool phases within a turn", async () => {
    const handlers: FakeDaemonHandlers = {
      onMessage: async (ctx) => {
        ctx.emit({ type: "message.started", messageId: "p1", role: "assistant" });
        await ctx.sleep(300);
        ctx.emit({ type: "tool.started", toolCallId: "c1", name: "read", arguments: '{"path":"README.md"}', summary: "Read README.md" });
        await ctx.sleep(300);
        ctx.emit({ type: "tool.completed", toolCallId: "c1", name: "read", result: "hello", isError: false });
        await ctx.sleep(300);
        ctx.emit({ type: "message.completed", message: ctx.assistantMessage("p1", "Hello! How can I help?") });
      },
    };
    const tui = await mountTui(handlers, { width: 110 });
    await tui.waitForText("Things to try");
    await tui.type("/plan");
    tui.enter();
    await tui.waitForText("Plan mode on");
    await tui.type("hi");
    tui.enter();
    const planningFrame = await tui.waitForText("· planning");
    const persona = loaderPersonaName(planningFrame);
    expect(persona).toBeDefined();
    const toolFrame = await tui.waitForText("· read");
    expect(loaderPersonaName(toolFrame)).toBe(persona);
    const backFrame = await tui.waitForText("· planning");
    expect(loaderPersonaName(backFrame)).toBe(persona);
    await waitForIdle(tui);
  }, 20000);

  test("stop shows progress and a second esc force-stops locally when the daemon never confirms", async () => {
    const handlers: FakeDaemonHandlers = {
      onMessage: async (ctx) => {
        await ctx.deltas("stuck-msg", ["working on it…"], 2);
        await ctx.sleep(350);
        // The run keeps producing steps while the stop request is unanswered.
        ctx.emit({ type: "message.started", sessionId: ctx.session.id, runId: ctx.runId, messageId: "stuck-next", role: "assistant" });
        await ctx.sleep(900);
        // Late events from the forced-stopped run must not revive the running state.
        ctx.emit({ type: "message.started", sessionId: ctx.session.id, runId: ctx.runId, messageId: "stuck-late", role: "assistant" });
        ctx.emit({ type: "message.delta", sessionId: ctx.session.id, runId: ctx.runId, messageId: "stuck-late", delta: "late text" });
        await ctx.sleep(250);
      },
      onCancel: () => undefined,
    };
    const tui = await mountTui(handlers);
    await tui.waitForText("Things to try");
    await tui.type("stuck task");
    tui.enter();
    await tui.waitForText("working on it…");
    tui.key("escape");
    const stopping = await tui.waitForText("stopping run");
    await new Promise((resolve) => setTimeout(resolve, 450));
    await tui.screen.renderOnce();
    expect(tui.frame()).toContain("stopping run");
    expect(stopping).toContain("force stop");
    expect(stopping).toContain("Cancelling the current run");
    expect(tui.daemon.requests.some((request) => request.method === "POST" && request.path.endsWith("/cancel"))).toBe(true);
    tui.key("escape");
    const forced = await tui.waitForText("Force-stopped the UI");
    expect(forced).toContain("enter send");
    await new Promise((resolve) => setTimeout(resolve, 900));
    await tui.screen.renderOnce();
    const afterLateEvents = tui.frame();
    expect(afterLateEvents).toContain("enter send");
    expect(afterLateEvents).not.toContain("· running");
    expect(afterLateEvents).not.toContain("late text");
    await waitForIdle(tui);
  }, 20000);

  test("cancel settles the UI from session state when run.completed is never delivered", async () => {
    const handlers: FakeDaemonHandlers = {
      onMessage: async (ctx) => {
        await ctx.deltas("quiet-msg", ["working on it…"], 2);
        await ctx.sleep(2500);
      },
      onCancel: (session) => {
        session.status = "idle";
      },
    };
    const tui = await mountTui(handlers);
    await tui.waitForText("Things to try");
    await tui.type("quiet task");
    tui.enter();
    await tui.waitForText("working on it…");
    tui.key("escape");
    await tui.waitForText("stopping run");
    await waitForIdle(tui, 5000);
    const settled = tui.frame();
    expect(settled).toContain("enter send");
    expect(settled).not.toContain("stopping run");
  }, 20000);

  test("long streamed replies stay pinned to the bottom and page keys scroll the timeline", async () => {
    const lines = Array.from({ length: 44 }, (_, index) => `stream-line-${String(index + 1).padStart(2, "0")} payload`);
    const handlers: FakeDaemonHandlers = {
      onMessage: async (ctx) => {
        await ctx.deltas("msg-long", lines.map((line) => `${line}\n`), 6);
        ctx.emit({ type: "message.completed", message: ctx.assistantMessage("msg-long", `${lines.join("\n")}\n`) });
      },
    };
    const tui = await mountTui(handlers, { width: 90, height: 28 });
    await tui.waitForText("Things to try");
    await tui.type("stream a long answer");
    tui.enter();
    const bottom = await tui.waitForText("stream-line-44");
    expect(bottom).toContain("stream-line-44");
    expect(bottom).not.toContain("stream-line-01 ");
    await waitForIdle(tui);
    await tui.screen.renderOnce();
    expect(tui.frame()).toContain("stream-line-44");

    tui.screen.mockInput.pressKey("\u001b[5~");
    await new Promise((resolve) => setTimeout(resolve, 40));
    await tui.screen.renderOnce();
    const scrolledUp = tui.frame();
    expect(scrolledUp).not.toContain("stream-line-44");
    expect(scrolledUp).not.toContain("stream-line-01 ");
    expect(scrolledUp).toMatch(/stream-line-(1[5-9]|2[0-9]|3[0-5])/);

    tui.screen.mockInput.pressKey("\u001b[6~");
    await new Promise((resolve) => setTimeout(resolve, 40));
    await tui.screen.renderOnce();
    expect(tui.frame()).toContain("stream-line-44");
  });

  test("scrolling up while a run streams keeps the reader's position", async () => {
    const lines = Array.from({ length: 70 }, (_, index) => `scroll-line-${String(index + 1).padStart(2, "0")} payload`);
    const handlers: FakeDaemonHandlers = {
      onMessage: async (ctx) => {
        await ctx.deltas("msg-scroll", lines.map((line) => `${line}\n`), 18);
        ctx.emit({ type: "message.completed", message: ctx.assistantMessage("msg-scroll", `${lines.join("\n")}\n`) });
      },
    };
    const tui = await mountTui(handlers, { width: 90, height: 28 });
    await tui.waitForText("Things to try");
    await tui.type("stream slowly");
    tui.enter();
    const following = await tui.waitForText("scroll-line-30");
    expect(following).toContain("scroll-line-30");
    expect(following).not.toContain("scroll-line-01 payload");

    tui.screen.mockInput.pressKey("\u001b[5~");
    await new Promise((resolve) => setTimeout(resolve, 40));
    await tui.screen.renderOnce();
    const scrolled = tui.frame();
    expect(scrolled).not.toContain("scroll-line-30");
    expect(scrolled).toContain("scroll-line-02 payload");

    await new Promise((resolve) => setTimeout(resolve, 240));
    await tui.screen.renderOnce();
    const held = tui.frame();
    expect(held).not.toContain("scroll-line-52");
    expect(held).toContain("scroll-line-02 payload");

    await new Promise((resolve) => setTimeout(resolve, 1600));
    await tui.screen.renderOnce();
    for (let index = 0; index < 12; index++) {
      tui.screen.mockInput.pressKey("\u001b[6~");
      await new Promise((resolve) => setTimeout(resolve, 15));
      await tui.screen.renderOnce();
      if (tui.frame().includes("scroll-line-70")) break;
    }
    expect(tui.frame()).toContain("scroll-line-70");
  }, 20000);

  test("opening an existing session shows its history pinned to the latest messages", async () => {
    const tui = await mountTui(
      {},
      {
        width: 96,
        height: 30,
        prepare: async (daemon, client, cwd) => {
          const created = await client.createSession({ workspace: cwd, title: "Old chat", mode: "build" });
          for (let index = 1; index <= 14; index++) {
            const stamp = new Date(Date.now() + index * 5).toISOString();
            daemon.emit({ type: "message.completed", sessionId: created.id, message: { id: `u-${index}`, role: "user", content: `history-question-${index}`, createdAt: stamp } });
            daemon.emit({
              type: "message.completed",
              sessionId: created.id,
              message: { id: `a-${index}`, role: "assistant", content: `history-answer-${index}`, createdAt: stamp },
            });
          }
          return created.id;
        },
      },
    );
    const frame = await tui.waitForText("history-answer-14");
    expect(frame).toContain("# Old chat");
    expect(frame).toContain("history-question-14");
    expect(frame).not.toContain("history-question-1 ");
    expect(tui.daemon.sessions.size).toBe(1);
  });

  test("sidebar toggles with ctrl+b and hides automatically on narrow terminals", async () => {
    const wide = await mountTui(undefined, { width: 112, height: 32 });
    const initial = await wide.waitForText("Project overview");
    expect(initial).toContain("Context");
    expect(initial).toContain("UncensoredCode 1.0.8");
    expect(initial).toContain("ctrl+b hide panel");

    wide.key("b", { ctrl: true });
    await wide.waitForText("ctrl+b overview");
    expect(wide.frame()).not.toContain("Project overview");

    wide.key("b", { ctrl: true });
    await wide.waitForText("Project overview");
    expect(wide.frame()).toContain("ctrl+b hide panel");

    const narrow = await mountTui(undefined, { width: 80, height: 28 });
    const narrowFrame = await narrow.waitForText("Things to try");
    expect(narrowFrame).not.toContain("Project overview");
    expect(narrowFrame).toContain("∩(••)∩");
    expect(narrowFrame).toContain("0%");
  });

  test("tool rows stack cleanly on single lines without duplicating the tool name", async () => {
    const tui = await mountTui(undefined, {
      width: 112,
      height: 32,
      prepare: async (daemon, client, cwd) => {
        const session = await client.createSession({ workspace: cwd });
        const record = daemon.sessions.get(session.id);
        if (!record) throw new Error("missing fake session");
        record.messages.push(
          { id: "u-tools", role: "user", content: "find button", createdAt: "2026-01-01T15:16:00.000Z" },
          {
            id: "a-tools",
            role: "assistant",
            content: "Searching now.",
            toolCalls: [
              { id: "c-grep", name: "grep", arguments: '{"pattern":"Home"}' },
              { id: "c-read", name: "read", arguments: '{"path":"README.md"}' },
            ],
            createdAt: "2026-01-01T15:16:01.000Z",
          },
          { id: "t-grep", role: "tool", content: "18 matches found", toolCallId: "c-grep", toolName: "grep", createdAt: "2026-01-01T15:16:02.000Z" },
          { id: "t-read", role: "tool", content: "line1\nline2\nline3", toolCallId: "c-read", toolName: "read", createdAt: "2026-01-01T15:16:03.000Z" },
        );
        record.messageCount = record.messages.length;
        return session.id;
      },
    });
    const frame = await tui.waitForText("Searching now.");
    expect(frame).toContain("* Grep Home (18 matches)");
    expect(frame).toContain("→ Read README.md (3 lines)");
    expect(frame).not.toContain("Read Read");
  });

  test("/sessions modal lists sessions and switches with enter", async () => {
    const tui = await mountTui();
    await tui.waitForText("Things to try");
    await tui.type("first conversation");
    tui.enter();
    await tui.waitForText("Hello from uncensoredcode!");
    await new Promise((resolve) => setTimeout(resolve, 60));
    await tui.type("/new");
    tui.enter();
    await tui.waitForText("Started a new session");
    expect(tui.daemon.sessions.size).toBe(2);
    const newFrame = await tui.waitForText("Things to try");
    expect(newFrame).not.toContain("first conversation");
    await tui.type("/sessions");
    tui.enter();
    const listFrame = await tui.waitForText("2 saved");
    expect(listFrame).toContain("first conversation");
    expect(listFrame).toContain("New session");
    tui.key("down");
    await tui.screen.renderOnce();
    tui.enter();
    const switched = await tui.waitForText("Hello from uncensoredcode!");
    expect(switched).toContain("first conversation");
    expect(switched).not.toContain("2 saved");
  });

  test("/theme switches between UncensoredTokens Light and Dark and toggles with no args", async () => {
    const tui = await mountTui({}, { width: 110, height: 34 });
    await tui.waitForText("Things to try");
    await tui.type("/theme dark");
    tui.enter();
    const darkFrame = await tui.waitForText("Theme set to UncensoredTokens Dark (dark)");
    expect(darkFrame).toContain("Dark");
    await tui.type("/theme");
    tui.enter();
    const lightFrame = await tui.waitForText("Theme set to UncensoredTokens Light (light)");
    expect(lightFrame).toContain("Light");
  });
});

describe("CLI splash", () => {
  async function waitForSplashText(screen: Awaited<ReturnType<typeof testRender>>, text: string, timeoutMs = 2500): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    let frame = "";
    while (Date.now() < deadline) {
      await screen.renderOnce();
      frame = screen.captureCharFrame();
      if (frame.includes(text)) return frame;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Timed out waiting for "${text}" in splash frame:\n${frame}`);
  }

  test("animates distinct grain-spirit frames, growing progress, and playful loader lines", () => {
    expect(splashFrame(0)).not.toEqual(splashFrame(1));
    expect(splashFrame(0, true)).toEqual(splashFrame(5, true));
    expect(splashProgress(0)).toBeLessThan(splashProgress(8));
    expect(splashProgress(50)).toBe(1);
    expect(splashLine(false, 0)).toBe("waking the daemon…");
    expect(splashLine(false, 4)).not.toBe(splashLine(false, 0));
    expect([splashLine(false, 0), splashLine(false, 4), splashLine(false, 8)].join(" ")).toContain("semicolons");
    expect(splashLine(true, 0)).toBe("ready when you are…");
    expect(splashLine(true, 2)).toContain("grain sparkle");
  });

  test("shows the organized brand card and waits for the daemon before handing off", async () => {
    let setReady: ((value: boolean) => void) | undefined;
    let done = 0;
    function Harness() {
      const [ready, updateReady] = useState(false);
      setReady = updateReady;
      return <Splash ready={ready} minMs={60} onDone={() => { done += 1; }} />;
    }
    const screen = await testRender(<Harness />, { width: 100, height: 30 });
    cleanups.push(async () => {
      await screen.dispose();
    });
    const first = await waitForSplashText(screen, "UncensoredTokens.com");
    expect(first).toContain("UncensoredCode");
    expect(first).toContain("by UncensoredTokens.com");
    expect(first).toContain("tiny promise · no tracking · free to use · open source");
    expect(first).toContain("your prompts and keys stay cozy on this machine.");
    expect(first).toContain("waking the daemon…");
    expect(first).toContain("press any key to hop in early");

    await new Promise((resolve) => setTimeout(resolve, 110));
    await screen.renderOnce();
    expect(done).toBe(0);

    act(() => setReady?.(true));
    const readyFrame = await waitForSplashText(screen, "ready when you are…");
    expect(readyFrame).toContain("no tracking");
    const deadline = Date.now() + 1500;
    while (Date.now() < deadline && done === 0) {
      await screen.renderOnce();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(done).toBe(1);
  });

  test("any key skips the splash once the daemon is ready", async () => {
    let done = 0;
    const screen = await testRender(<Splash ready minMs={10000} onDone={() => { done += 1; }} />, { width: 80, height: 24 });
    cleanups.push(async () => {
      await screen.dispose();
    });
    await waitForSplashText(screen, "UncensoredCode");
    await screen.mockInput.pressKey("return");
    const deadline = Date.now() + 1000;
    while (Date.now() < deadline && done === 0) {
      await screen.renderOnce();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(done).toBe(1);
  });
});
