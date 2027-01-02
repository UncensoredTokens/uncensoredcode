import type { CompactionSummary, ModelInfo, ProviderConfig, ProviderTestResult, Usage } from "@uncensoredcode/protocol";
import type { ChatMessage, ChatRequest, ProviderAdapter, ProviderStreamEvent } from "./types";
import { ProviderError } from "./types";
import { makeModelInfo } from "./util";

export const MOCK_MODEL_ID = "uncensoredcode-demo";
export const SWARM_PLAN_MARKER = "[SWARM_PLAN]";
export const PLAN_MODE_MARKER = "[UNCENSOREDCODE_PLAN_MODE]";
export const COMPACT_MARKER = "[UNCENSOREDCODE_COMPACT]";

const TEXT_CHUNK_SIZE = 18;
const ARGUMENT_CHUNK_SIZE = 28;
const STREAM_DELAY_MS = 2;

const FILE_PATTERN =
  /(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:tsx?|jsx?|mjs|cjs|json|md|txt|py|rb|go|rs|java|css|html|vue|svelte|sh|ya?ml|toml|sql|xml|csv)\b/g;

const WRITE_VERBS = /\b(create|write|build|add|make|implement|generate|fix|refactor|update|modify|scaffold|setup|set up|produce|author|save)\b/;
const READ_VERBS = /\b(read|explain|inspect|describe|show|review|summari[sz]e|analy[sz]e|open|look at|tell me about)\b/;

export function mockModelInfo(config: ProviderConfig): ModelInfo {
  return makeModelInfo(MOCK_MODEL_ID, config, {
    name: "UncensoredCode Demo",
    contextWindow: 128000,
    maxOutputTokens: 16384,
    capabilities: { tools: true, reasoning: true, vision: false, streaming: true },
    description: "Built-in offline demo model that simulates streaming, tool calls, plans, compaction, and swarms.",
    tags: ["demo", "offline"],
  });
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (!seen.has(value)) {
      seen.add(value);
      out.push(value);
    }
  }
  return out;
}

function sanitizeRelativePath(raw: string): string | undefined {
  let value = raw.trim().replace(/\\/g, "/");
  if (!value || value.includes("://")) return undefined;
  value = value.replace(/^[A-Za-z]:/, "");
  const parts = value.split("/").filter((part) => part !== "" && part !== "." && part !== "..");
  if (parts.length === 0) return undefined;
  return parts.join("/");
}

export function extractFilePaths(text: string): string[] {
  const matches = text.match(new RegExp(FILE_PATTERN.source, "g")) ?? [];
  const paths: string[] = [];
  for (const match of matches) {
    const clean = sanitizeRelativePath(match);
    if (clean) paths.push(clean);
  }
  return uniqueStrings(paths);
}

function pickFilePath(text: string): string | undefined {
  return extractFilePaths(text)[0];
}

function firstVerbIndex(text: string, pattern: RegExp): number {
  const match = pattern.exec(text);
  return match ? match.index : -1;
}

function chunkText(text: string, size: number): string[] {
  const chars = Array.from(text);
  const chunks: string[] = [];
  for (let i = 0; i < chars.length; i += size) chunks.push(chars.slice(i, i + size).join(""));
  return chunks;
}

function lastUserIndex(messages: ChatMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") return i;
  }
  return -1;
}

function titleCase(text: string): string {
  return text
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function demoFileContent(rawPath: string): string {
  const lower = rawPath.toLowerCase();
  const base = lower.split("/").pop() ?? "hello.ts";
  const ext = base.includes(".") ? base.slice(base.lastIndexOf(".")) : "";
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(base)) {
    return [
      'import { expect, test } from "bun:test";',
      'import { greet } from "./hello";',
      "",
      'test("greet greets the given name", () => {',
      '  expect(greet("UncensoredCode")).toBe("Hello, UncensoredCode!");',
      "});",
      "",
    ].join("\n");
  }
  if (ext === ".ts" || ext === ".tsx") {
    return [
      "export function greet(name: string): string {",
      "  return `Hello, ${name}!`;",
      "}",
      "",
      "if (import.meta.main) {",
      '  console.log(greet("UncensoredCode"));',
      "}",
      "",
    ].join("\n");
  }
  if (ext === ".js" || ext === ".jsx" || ext === ".mjs" || ext === ".cjs") {
    return [
      "export function greet(name) {",
      "  return `Hello, ${name}!`;",
      "}",
      "",
      "if (import.meta.main) {",
      '  console.log(greet("UncensoredCode"));',
      "}",
      "",
    ].join("\n");
  }
  if (ext === ".json") {
    if (base === "package.json") {
      return `${JSON.stringify({ name: "uncensoredcode-demo", private: true, type: "module" }, null, 2)}\n`;
    }
    return `${JSON.stringify({ name: base.replace(/\.json$/, "") || "uncensoredcode-demo" }, null, 2)}\n`;
  }
  if (ext === ".md") {
    return `# ${titleCase(base.replace(/\.md$/, "")) || "Notes"}\n\nNotes from UncensoredCode Demo.\n`;
  }
  if (ext === ".py") {
    return ['def greet(name: str) -> str:', '    return f"Hello, {name}!"', "", "", 'if __name__ == "__main__":', '    print(greet("UncensoredCode"))', ""].join("\n");
  }
  if (ext === ".html") {
    return [
      "<!doctype html>",
      '<html lang="en">',
      "  <head>",
      '    <meta charset="utf-8" />',
      `    <title>${titleCase(base.replace(/\.html$/, "")) || "UncensoredCode Demo"}</title>`,
      "  </head>",
      "  <body>",
      "    <h1>Hello from UncensoredCode Demo</h1>",
      "  </body>",
      "</html>",
      "",
    ].join("\n");
  }
  if (ext === ".css") return "body {\n  font-family: system-ui, sans-serif;\n}\n";
  if (ext === ".yml" || ext === ".yaml") return "name: uncensoredcode-demo\n";
  if (ext === ".sh") return 'echo "Hello from UncensoredCode Demo"\n';
  return "Created by UncensoredCode Demo.\n";
}

function swarmPlanTasks(): Record<string, unknown>[] {
  return [
    {
      id: "t1",
      title: "Create hello.ts",
      description: "Create hello.ts exporting a greet function that returns a greeting for the given name.",
      role: "implementer",
      files: ["hello.ts"],
      acceptance: ["hello.ts exists and exports greet(name)"],
      dependsOn: [],
    },
    {
      id: "t2",
      title: "Create hello.test.ts",
      description: "Create hello.test.ts with a bun:test test that verifies greet returns the expected greeting.",
      role: "tester",
      files: ["hello.test.ts"],
      acceptance: ["hello.test.ts exists and covers greet"],
      dependsOn: ["t1"],
    },
  ];
}

function mockPlanArgs(userText: string): Record<string, unknown> {
  const cleaned = userText
    .replace(/\[[A-Z_]+\]/g, " ")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");
  const goal = (cleaned || "Implement the requested change").slice(0, 160);
  const targetFile = pickFilePath(userText) ?? "hello.ts";
  return {
    goal,
    summary: "Inspect the workspace, implement the requested change, and verify it before reporting back.",
    tasks: [
      {
        id: "t1",
        title: "Inspect the workspace",
        description: "Read README.md, package.json, and relevant source files to understand the project before changing anything.",
        files: ["README.md", "package.json"],
        acceptance: ["Relevant files and entry points are identified"],
        dependsOn: [],
      },
      {
        id: "t2",
        title: "Implement the requested change",
        description: `Implement the change requested by the user: ${goal}`,
        files: [targetFile],
        acceptance: ["The requested behavior is implemented in the workspace"],
        dependsOn: ["t1"],
      },
      {
        id: "t3",
        title: "Verify the change",
        description: "Run the relevant tests or checks and resolve any failures.",
        files: [],
        acceptance: ["Verification steps are run and their results are reported"],
        dependsOn: ["t2"],
      },
    ],
    risks: ["This plan comes from the offline UncensoredCode Demo model and may be generic."],
  };
}

function mockCompactionSummary(prompt: string): CompactionSummary {
  const goalMatch = /^Goal or topic:\s*(.+)$/m.exec(prompt);
  const countMatch = /^Messages to summarize:\s*(\d+)/m.exec(prompt);
  const transcriptIndex = prompt.indexOf("Transcript:");
  const transcript = transcriptIndex >= 0 ? prompt.slice(transcriptIndex + "Transcript:".length) : prompt;
  const files = extractFilePaths(transcript).slice(0, 12);
  const goal = (goalMatch?.[1] ?? "Continue the session").trim().slice(0, 200) || "Continue the session";
  return {
    goal,
    constraints: [],
    decisions: ["Earlier conversation was compacted into this summary."],
    files,
    changes: [],
    tests: [],
    openTasks: [],
    keyFacts: [`${countMatch ? countMatch[1] : "Several"} earlier messages were summarized.`],
  };
}

function isGreeting(lower: string): boolean {
  return /^(hi|hello|hey|yo|hola|howdy|thanks|thank you|good (morning|afternoon|evening)|how are you|who are you|what can you do|help|what is uncensoredcode)[\s!,.?]*$/.test(
    lower.trim(),
  );
}

function directAnswer(lower: string): string {
  const trimmed = lower.trim();
  if (/^(thanks|thank you)/.test(trimmed)) return "You're welcome! Anything else you'd like to build or inspect?";
  if (/^(who are you|what is uncensoredcode|what can you do|help)/.test(trimmed) || trimmed.includes("what can you do")) {
    return "I'm UncensoredCode Demo, the built-in offline model. I can create files such as hello.ts, inspect README.md or package.json, draft a plan in Plan mode, compact long conversations, and simulate a swarm that merges worker branches. Connect a real provider for full coding intelligence.";
  }
  return "Hello! I'm UncensoredCode Demo, the offline demo model. Ask me to create hello.ts, explain README.md, draft a plan in Plan mode, or run a swarm.";
}

function questionAnswer(): string {
  return "In this offline demo I can create a file (try \"create hello.ts\"), inspect README.md, draft a plan in Plan mode, or run a swarm. Connect a real provider such as UncensoredTokens for full answers.";
}

function fallbackReply(text: string): string {
  const snippet = text.replace(/\s+/g, " ").trim().slice(0, 80);
  if (!snippet) return "I'm ready. Ask me to create a file, inspect the workspace, or switch to Plan mode.";
  return `Got it: "${snippet}". As the offline demo model I can create files (try "create hello.ts"), read README.md, draft plans, and run small swarms.`;
}

function summarizeToolResults(results: ChatMessage[]): string {
  const last = results[results.length - 1];
  const name = last.toolName ?? "tool";
  const content = last.content ?? "";
  if (last.isError) {
    const heading = name === "read" ? "I couldn't read that file." : `The ${name} tool returned an error.`;
    const hint = name === "read" ? " It may not exist in this workspace; connect a real provider or point me at a file that does." : " Check the request and try again.";
    return `${heading} ${content.split(/\r?\n/)[0]?.slice(0, 240) ?? ""}${hint}`.trim();
  }
  if (name === "write") {
    const match = /^Wrote (\d+) bytes to (.+)$/m.exec(content);
    if (match) return `Done. I created \`${match[2].trim().replace(/\.$/, "")}\` (${match[1]} bytes) with a small, working implementation. Let me know if you want tests or changes.`;
    return `Done. ${content.split(/\r?\n/)[0]}`;
  }
  if (name === "edit") {
    return `Done. ${content.split(/\r?\n/)[0]}`;
  }
  if (name === "read") {
    const lines = content
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*\d+[:|]\s?/, "").trim())
      .filter((line) => line.length > 0);
    const excerpt = lines.slice(0, 3).join(" ").slice(0, 220);
    if (!excerpt) return "I read the file, but it appears to be empty.";
    return `I read the file. Here is the gist from the top: ${excerpt}`;
  }
  if (name === "glob" || name === "grep") {
    const lines = content.split(/\r?\n/).filter((line) => line.trim().length > 0);
    return `Search complete. ${lines.slice(0, 4).join("; ").slice(0, 240)}`;
  }
  if (name === "bash") {
    const lines = content.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    return `Command finished. ${lines.slice(0, 4).join(" ").slice(0, 240)}`;
  }
  return `Completed \`${name}\`: ${content.split(/\r?\n/)[0]?.slice(0, 220) ?? ""}`.trim();
}

interface MockDecision {
  reasoning: string;
  text?: string;
  toolCall?: { id: string; name: string; arguments: string };
  finishReason: string;
}

function decide(request: ChatRequest): MockDecision {
  const messages = request.messages;
  const userIdx = lastUserIndex(messages);
  const userText = userIdx >= 0 ? messages[userIdx].content ?? "" : "";
  const systemText = messages
    .filter((message) => message.role === "system")
    .map((message) => message.content ?? "")
    .join("\n");
  const lower = userText.toLowerCase();
  const toolNames = new Set(request.tools.map((tool) => tool.name));

  if (userText.includes(SWARM_PLAN_MARKER)) {
    return {
      reasoning: "Breaking the goal into two concrete swarm tasks: an implementation task and a dependent test task.",
      text: JSON.stringify({ tasks: swarmPlanTasks() }),
      finishReason: "stop",
    };
  }

  if (userText.includes(COMPACT_MARKER) || systemText.includes(COMPACT_MARKER)) {
    return {
      reasoning: "Condensing earlier messages into the structured compaction summary.",
      text: JSON.stringify(mockCompactionSummary(userText)),
      finishReason: "stop",
    };
  }

  if (systemText.includes(PLAN_MODE_MARKER)) {
    if (toolNames.has("submit_plan")) {
      const userIndex = lastUserIndex(messages);
      const discovered = messages.slice(userIndex + 1).some((message) => message.role === "tool" && message.content.includes("[Subagent id:"));
      if (toolNames.has("subagent") && !discovered) {
        return {
          reasoning: "Plan mode is active. Delegating project discovery to a research subagent before drafting the plan.",
          toolCall: {
            id: "call_demo_discover",
            name: "subagent",
            arguments: JSON.stringify({
              title: "Project discovery",
              task: `Inspect the project structure, entry points, relevant files, tests, build setup, and risks for this planning request: ${userText}`,
              access: "research",
            }),
          },
          finishReason: "tool_calls",
        };
      }
      return {
        reasoning: "Plan mode is active. Drafting a short, concrete plan and submitting it with submit_plan.",
        toolCall: { id: "call_demo_plan", name: "submit_plan", arguments: JSON.stringify(mockPlanArgs(userText)) },
        finishReason: "tool_calls",
      };
    }
    return {
      reasoning: "Plan mode is active, but no planning tool was provided.",
      text: "I'm in plan mode, but the submit_plan tool is not available in this request.",
      finishReason: "stop",
    };
  }

  if (userIdx >= 0) {
    const toolResults = messages.slice(userIdx + 1).filter((message) => message.role === "tool");
    if (toolResults.length > 0) {
      return {
        reasoning: "The tool call returned. Summarizing what happened for the user.",
        text: summarizeToolResults(toolResults),
        finishReason: "stop",
      };
    }
  }

  const writeIndex = firstVerbIndex(lower, WRITE_VERBS);
  const readIndex = firstVerbIndex(lower, READ_VERBS);
  const wantsWrite = writeIndex >= 0;
  const wantsRead = readIndex >= 0;

  if (!wantsWrite && !wantsRead && (isGreeting(lower) || lower.trim().endsWith("?") || lower.trim().length === 0)) {
    const answer = isGreeting(lower) ? directAnswer(lower) : questionAnswer();
    return { reasoning: "This is a simple conversational message. Answering directly without tools.", text: answer, finishReason: "stop" };
  }

  if (wantsWrite && (!wantsRead || writeIndex <= readIndex) && toolNames.has("write")) {
    const target = pickFilePath(userText) ?? "hello.ts";
    return {
      reasoning: `The user is asking for a file change. Writing ${target} with small, sensible demo content.`,
      toolCall: { id: "call_demo_write", name: "write", arguments: JSON.stringify({ path: target, content: demoFileContent(target) }) },
      finishReason: "tool_calls",
    };
  }

  if (wantsRead && toolNames.has("read")) {
    const target = /package\.json/.test(lower) ? "package.json" : "README.md";
    return {
      reasoning: `The user wants to understand the workspace. Reading ${target} to inspect it.`,
      toolCall: { id: "call_demo_read", name: "read", arguments: JSON.stringify({ path: target }) },
      finishReason: "tool_calls",
    };
  }

  if (wantsWrite && toolNames.has("write")) {
    const target = pickFilePath(userText) ?? "hello.ts";
    return {
      reasoning: `Writing ${target} to satisfy the request.`,
      toolCall: { id: "call_demo_write", name: "write", arguments: JSON.stringify({ path: target, content: demoFileContent(target) }) },
      finishReason: "tool_calls",
    };
  }

  return {
    reasoning: "No file operation is needed for this message. Replying with a short, helpful answer.",
    text: fallbackReply(userText),
    finishReason: "stop",
  };
}

function estimateRequestTokens(request: ChatRequest): number {
  let chars = 16;
  for (const message of request.messages) {
    chars += 16 + (message.content?.length ?? 0);
    if (message.toolCalls) chars += JSON.stringify(message.toolCalls).length;
  }
  if (request.tools.length > 0) chars += JSON.stringify(request.tools).length;
  return Math.max(8, Math.ceil(chars / 4));
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function* streamMock(request: ChatRequest, signal?: AbortSignal): AsyncGenerator<ProviderStreamEvent> {
  const ensureActive = () => {
    if (signal?.aborted) throw new ProviderError("Request aborted", "aborted");
  };
  ensureActive();
  const decision = decide(request);
  const inputTokens = estimateRequestTokens(request);
  let producedChars = 0;
  const pause = async () => {
    await abortableSleep(STREAM_DELAY_MS, signal);
    ensureActive();
  };

  for (const chunk of chunkText(decision.reasoning, TEXT_CHUNK_SIZE)) {
    await pause();
    yield { type: "reasoning_delta", delta: chunk };
  }

  if (decision.toolCall) {
    const call = decision.toolCall;
    await pause();
    yield { type: "tool_call_delta", index: 0, id: call.id, name: call.name };
    producedChars += call.name.length;
    for (const chunk of chunkText(call.arguments, ARGUMENT_CHUNK_SIZE)) {
      await pause();
      producedChars += chunk.length;
      yield { type: "tool_call_delta", index: 0, argumentsDelta: chunk };
    }
  }

  if (decision.text) {
    for (const chunk of chunkText(decision.text, TEXT_CHUNK_SIZE)) {
      await pause();
      producedChars += chunk.length;
      yield { type: "text_delta", delta: chunk };
    }
  }

  ensureActive();
  const outputTokens = Math.max(1, Math.ceil(producedChars / 4) + 8);
  const usage: Usage = { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens };
  yield { type: "usage", usage };
  yield {
    type: "done",
    finishReason: decision.finishReason,
    usage,
    providerMeta: { provider: "uncensoredcode-demo", route: "mock", finishReason: decision.finishReason },
  };
}

export function createMockAdapter(config: ProviderConfig): ProviderAdapter {
  const model = mockModelInfo(config);
  return {
    config,
    async listModels() {
      return { models: [model], source: "mock" };
    },
    async test(): Promise<ProviderTestResult> {
      return {
        ok: true,
        message: "UncensoredCode Demo is ready. It runs fully offline and simulates streaming, tool calls, plans, compaction, and swarms.",
        latencyMs: 0,
        models: [model],
      };
    },
    stream(request: ChatRequest, signal?: AbortSignal): AsyncIterable<ProviderStreamEvent> {
      return streamMock(request, signal);
    },
  };
}
