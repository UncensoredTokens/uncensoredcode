import { describe, expect, test } from "bun:test";
import { MODEL_BRANDS, PROVIDER_PRESETS, commandsForClient, groupSubagentsByMessage, resolveModelBrand, type Message, type ModelBrandId, type ProviderPreset, type Session, type SubagentSummary, type UncensoredCodeEvent, type SwarmWorker } from "@uncensoredcode/protocol";
import { flagBool, flagNumber, flagString, parseArgs } from "../src/args.ts";
import {
  formatContextWindow,
  formatCost,
  formatPlanLines,
  formatPrice,
  formatRelativeTime,
  formatTokens,
  formatUsageLine,
  pickLastSession,
  shortId,
  summarizeToolArgs,
  table,
  truncate,
  truncateKeepEnds,
} from "../src/format.ts";
import {
  KEY_HINTS,
  MODAL_KEY_HINTS,
  SLASH_COMMANDS,
  commandDisplayName,
  commandUsage,
  composerHint,
  findSlashCommand,
  matchSlashCommands,
  parseSlashCommand,
  resolveConnectPreset,
  slashMenuMatches,
} from "../src/tui/commands.ts";
import {
  MASCOT_FRAMES,
  MASCOT_HEIGHT,
  MASCOT_WIDTH,
  getMascotFrame,
  grainBar,
  moodFromRunState,
  spinnerFrame,
  taskGlyph,
  workerFace,
  workerSymbol,
  type MascotMood,
} from "../src/tui/mascot.ts";
import { parseInline, parseMarkdownBlocks } from "../src/tui/markdown.ts";
import {
  activeToolCount,
  applyTimelineEvent,
  hydrateTimeline,
  itemsFromSession,
  makeNotice,
  makeUserItem,
} from "../src/tui/state.ts";

function event<K extends UncensoredCodeEvent["type"]>(type: K, payload: Omit<Extract<UncensoredCodeEvent, { type: K }>, "id" | "seq" | "ts" | "type">, seq = 1): Extract<UncensoredCodeEvent, { type: K }> {
  return { id: `e${seq}`, seq, ts: new Date(1_700_000_000_000 + seq * 1000).toISOString(), type, ...payload } as Extract<UncensoredCodeEvent, { type: K }>;
}

function baseSession(overrides: Partial<Session> = {}): Session {
  return {
    id: "sess-1",
    title: "Test",
    workspace: "/work/demo",
    mode: "build",
    status: "idle",
    providerId: "demo",
    modelId: "demo-small",
    thinkingLevel: "high",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    contextTokens: 0,
    messageCount: 0,
    messages: [],
    compactions: [],
    checkpoints: [],
    pinnedFacts: [],
    enabledSkills: [],
    undoneCount: 0,
    subagents: [],
    queue: [],
    access: "ask",
    approvedTools: [],
    outsideDirectories: [],
    ...overrides,
  };
}

function worker(id: string, status: SwarmWorker["status"]): SwarmWorker {
  return {
    id,
    taskId: `task-${id}`,
    title: `Worker ${id}`,
    role: "implementer",
    description: "",
    status,
    files: [],
    dependsOn: [],
    acceptance: [],
  };
}

describe("parseArgs", () => {
  test("parses boolean and value flags in both forms", () => {
    const parsed = parseArgs(["--plan", "--cwd", "src/app", "--model=gpt-5", "fix", "the", "bug"], {
      boolean: ["plan"],
      value: ["cwd", "model"],
    });
    expect(parsed.positionals).toEqual(["fix", "the", "bug"]);
    expect(parsed.flags).toEqual({ plan: true, cwd: "src/app", model: "gpt-5" });
    expect(parsed.unknown).toEqual([]);
    expect(parsed.missing).toEqual([]);
    expect(flagBool(parsed.flags, "plan")).toBe(true);
    expect(flagString(parsed.flags, "cwd")).toBe("src/app");
    expect(flagString(parsed.flags, "model")).toBe("gpt-5");
    expect(flagNumber(parsed.flags, "cwd")).toBeUndefined();
  });

  test("supports aliases, negated booleans and inline boolean values", () => {
    const parsed = parseArgs(["-q", "--no-auto", "--json=false", "-s", "last"], {
      boolean: ["quiet", "auto", "json"],
      value: ["session"],
      alias: { q: "quiet", s: "session" },
    });
    expect(parsed.flags).toEqual({ quiet: true, auto: false, json: false, session: "last" });
    expect(parsed.unknown).toEqual([]);
  });

  test("keeps negative values attached to value flags and stops at --", () => {
    const parsed = parseArgs(["--timeout", "-5", "--", "--not-a-flag", "-x"], {
      boolean: ["plan"],
      value: ["timeout"],
    });
    expect(parsed.flags.timeout).toBe("-5");
    expect(parsed.positionals).toEqual(["--not-a-flag", "-x"]);
    expect(parsed.unknown).toEqual([]);
  });

  test("reports unknown flags and missing values", () => {
    const parsed = parseArgs(["--wat", "hello", "--cwd"], { value: ["cwd"] });
    expect(parsed.unknown).toEqual(["--wat"]);
    expect(parsed.missing).toEqual(["cwd"]);
    expect(parsed.positionals).toEqual(["hello"]);
    expect(flagNumber({ timeout: "12.5" }, "timeout")).toBe(12.5);
    expect(flagString({ cwd: "   " }, "cwd")).toBeUndefined();
  });
});

describe("format helpers", () => {
  test("truncates and shortens ids", () => {
    expect(truncate("hello   world", 8)).toBe("hello w…");
    expect(truncate("short", 10)).toBe("short");
    expect(truncate("abcdef", 1)).toBe("a");
    expect(truncateKeepEnds("http://127.0.0.1:11434/v1", 12)).toBe("http:/…34/v1");
    expect(shortId("1234567890", 8)).toBe("12345678");
    expect(shortId("abc", 8)).toBe("abc");
  });

  test("formats time, tokens, cost and prices", () => {
    const now = Date.parse("2026-01-01T12:00:00.000Z");
    expect(formatRelativeTime("2026-01-01T11:59:30.000Z", now)).toBe("30s ago");
    expect(formatRelativeTime("2026-01-01T11:55:00.000Z", now)).toBe("5m ago");
    expect(formatRelativeTime("2026-01-01T09:00:00.000Z", now)).toBe("3h ago");
    expect(formatRelativeTime("2025-12-30T12:00:00.000Z", now)).toBe("2d ago");
    expect(formatRelativeTime("2025-11-01T12:00:00.000Z", now)).toBe("2025-11-01");
    expect(formatRelativeTime("not-a-date", now)).toBe("—");
    expect(formatTokens(999)).toBe("999");
    expect(formatTokens(1500)).toBe("1.5k");
    expect(formatTokens(2_300_000)).toBe("2.3M");
    expect(formatContextWindow(32768)).toBe("32.8k");
    expect(formatContextWindow(128000)).toBe("128k");
    expect(formatContextWindow(1_000_000)).toBe("1M");
    expect(formatCost(0)).toBe("$0");
    expect(formatCost(0.00123)).toBe("$0.0012");
    expect(formatCost(1.234)).toBe("$1.23");
    expect(formatPrice(0.1, 0.2)).toBe("$0.1/$0.2");
    expect(formatPrice(undefined, undefined)).toBe("—");
    expect(formatUsageLine({ inputTokens: 1200, outputTokens: 340, totalTokens: 1540, costUsd: 0.012 }, "demo-small")).toBe(
      "tokens 1.2k in · 340 out · $0.012 · demo-small",
    );
  });

  test("summarizes tool arguments", () => {
    expect(summarizeToolArgs("read", '{"path":"src/index.ts"}')).toBe("src/index.ts");
    expect(summarizeToolArgs("bash", '{"command":"bun test"}')).toBe("bun test");
    expect(summarizeToolArgs("grep", '{"pattern":"TODO","path":"src"}')).toBe("TODO in src");
    expect(summarizeToolArgs("glob", '{"pattern":"**/*.ts"}')).toBe("**/*.ts");
    expect(summarizeToolArgs("submit_plan", '{"summary":"Refactor"}')).toBe("Refactor");
    expect(summarizeToolArgs("update_task", '{"taskId":"t1","status":"done"}')).toBe("t1 → done");
    expect(summarizeToolArgs("bash", "not json")).toBe("not json");
  });

  test("renders aligned tables", () => {
    const rendered = table(["ID", "N"], [["a", "12"], ["bbb", "3"]], ["left", "right"]);
    const lines = rendered.split("\n");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe("ID    N");
    expect(lines[2]).toBe("a    12");
    expect(lines[3]).toBe("bbb   3");
  });

  test("formats plans and picks the last workspace session", () => {
    const plan = {
      id: "p1",
      goal: "Ship it",
      summary: "A plan",
      tasks: [
        { id: "t1", title: "First", description: "First task", status: "done" as const },
        { id: "t2", title: "Second", description: "Second task", status: "pending" as const, owner: "w1" },
      ],
      risks: ["Might break"],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const lines = formatPlanLines(plan);
    expect(lines[0]).toBe("Plan · Ship it");
    expect(lines[2]).toContain("1/2 tasks");
    expect(lines.some((line) => line.includes("Second @w1"))).toBe(true);
    expect(lines.some((line) => line.includes("Might break"))).toBe(true);

    const sessions = [
      baseSession({ id: "old", workspace: "/work/other", updatedAt: "2026-01-01T00:00:00.000Z" }),
      baseSession({ id: "mine-old", workspace: "/work/demo", updatedAt: "2026-01-02T00:00:00.000Z" }),
      baseSession({ id: "mine-new", workspace: "/work/demo/", updatedAt: "2026-01-03T00:00:00.000Z" }),
      baseSession({ id: "other-new", workspace: "/work/other", updatedAt: "2026-01-04T00:00:00.000Z" }),
    ];
    expect(pickLastSession(sessions, "/work/demo")?.id).toBe("mine-new");
    expect(pickLastSession(sessions, "/work/nowhere")?.id).toBe("other-new");
    expect(pickLastSession(sessions, "/work/nowhere", false)).toBeUndefined();
    expect(pickLastSession([], "/work/demo")).toBeUndefined();
  });
});

describe("slash commands", () => {
  test("parses known commands, aliases and arguments", () => {
    expect(parseSlashCommand("/plan")).toMatchObject({ name: "plan", args: "", known: true });
    expect(parseSlashCommand("  /provider  ")).toMatchObject({ name: "provider", known: true, spec: { name: "connect" } });
    expect(parseSlashCommand("/swarm refactor the parser\nand add tests")).toMatchObject({
      name: "swarm",
      args: "refactor the parser\nand add tests",
      known: true,
    });
    expect(parseSlashCommand("/approve")).toMatchObject({ name: "approve", known: false });
    expect(parseSlashCommand("/nope arg")).toMatchObject({ name: "nope", args: "arg", known: false });
  });

  test("rejects non-commands and malformed input", () => {
    expect(parseSlashCommand("hello /plan")).toBeNull();
    expect(parseSlashCommand("plan")).toBeNull();
    expect(parseSlashCommand("/")).toBeNull();
    expect(parseSlashCommand("/123")).toBeNull();
    expect(parseSlashCommand("")).toBeNull();
  });

  test("matches completions and composer hints", () => {
    expect(matchSlashCommands("/co").map((spec) => spec.name)).toEqual(["connect", "compact"]);
    expect(matchSlashCommands("/zzz")).toEqual([]);
    expect(matchSlashCommands("hello")).toEqual([]);
    expect(matchSlashCommands("/plan now")).toEqual([]);

    expect(composerHint({ draft: "" })).toEqual({ kind: "idle" });
    expect(composerHint({ draft: "/co" })).toMatchObject({ kind: "completion" });
    expect(composerHint({ draft: "/plan" })).toEqual({ kind: "idle" });
    expect(composerHint({ draft: "/plan now" })).toEqual({ kind: "idle" });
    expect(composerHint({ draft: "", approvalTool: "bash" })).toEqual({ kind: "approval", toolName: "bash" });
    expect(composerHint({ draft: "", approvalTool: "read", approvalOutside: true })).toEqual({ kind: "approval", toolName: "read", outside: true });
    expect(composerHint({ draft: "", running: true })).toEqual({ kind: "running", canCancel: true });
  });

  test("adapts every shared TUI command and hides GUI-only commands", () => {
    const shared = commandsForClient("tui");
    expect(SLASH_COMMANDS.map((spec) => spec.name)).toEqual(shared.map((spec) => spec.name));
    expect(SLASH_COMMANDS.map((spec) => spec.name)).toEqual([
      "connect",
      "model",
      "thinking",
      "usage",
      "permissions",
      "new",
      "sessions",
      "delete",
      "rename",
      "queue",
      "stop",
      "plan",
      "build",
      "swarm",
      "agents",
      "allow",
      "allow-session",
      "deny",
      "compact",
      "undo",
      "redo",
      "skills",
      "reasoning",
      "details",
      "theme",
      "update",
      "help",
      "quit",
    ]);
    for (const manifest of shared) {
      const adapted = SLASH_COMMANDS.find((spec) => spec.name === manifest.name);
      expect(adapted).toBeDefined();
      expect(adapted?.summary).toBe(manifest.summary);
      expect(adapted?.args).toBe(manifest.args);
      expect(adapted?.aliases ?? []).toEqual(manifest.aliases);
      expect(adapted?.summary.length).toBeGreaterThan(0);
    }
    expect(findSlashCommand("details")?.keyHint).toBe("ctrl+t");

    for (const hidden of ["settings", "preferences", "animations", "motion"]) {
      expect(SLASH_COMMANDS.some((spec) => spec.name === hidden || (spec.aliases ?? []).includes(hidden))).toBe(false);
      expect(findSlashCommand(hidden)).toBeUndefined();
      expect(matchSlashCommands(`/${hidden}`)).toEqual([]);
      expect(parseSlashCommand(`/${hidden}`)).toMatchObject({ name: hidden, known: false });
      expect(parseSlashCommand(`/${hidden}`)?.spec).toBeUndefined();
    }
    expect(matchSlashCommands("/sett")).toEqual([]);
    expect(matchSlashCommands("/moti")).toEqual([]);
    expect(composerHint({ draft: "/sett" })).toEqual({ kind: "idle" });
    expect(composerHint({ draft: "/co" })).toMatchObject({ kind: "completion" });

    // /permissions is shared with the terminal so session access can be changed there.
    for (const alias of ["permissions", "perms", "access"]) {
      expect(findSlashCommand(alias)?.name).toBe("permissions");
      expect(parseSlashCommand(`/${alias} full`)).toMatchObject({ args: "full", known: true, spec: { name: "permissions" } });
    }
    expect(parseSlashCommand("/permissions")?.spec?.args).toBe("[ask|full]");
    expect(findSlashCommand("allow-session")?.summary).toContain("session");
  });

  test("opens the full command menu on bare slash and guesses typos or intent", () => {
    const all = slashMenuMatches("/");
    expect(all?.items.map((spec) => spec.name)).toEqual(SLASH_COMMANDS.map((spec) => spec.name));
    expect(all?.guessed).toBe(false);
    expect(slashMenuMatches("/co")?.items.map((spec) => spec.name)).toEqual(["connect", "compact"]);
    expect(slashMenuMatches("/cnct")?.items.map((spec) => spec.name)).toEqual(["connect"]);
    expect(slashMenuMatches("/modle")).toMatchObject({ guessed: true, items: [{ name: "model" }] });
    expect(slashMenuMatches("/compcat")).toMatchObject({ guessed: true, items: [{ name: "compact" }] });
    expect(slashMenuMatches("/summar")?.items.map((spec) => spec.name)).toEqual(["compact"]);
    expect(slashMenuMatches("/zzzzzz")).toEqual({ items: [], guessed: false, query: "zzzzzz" });
    expect(slashMenuMatches("/plan now")).toBeNull();
    expect(slashMenuMatches("hello")).toBeNull();
  });

  test("routes manifest aliases to their canonical TUI commands", () => {
    const aliases: Array<[string, string]> = [
      ["?", "help"],
      ["provider", "connect"],
      ["models", "model"],
      ["resume", "sessions"],
      ["cancel", "stop"],
      ["expand", "details"],
      ["tools", "details"],
      ["exit", "quit"],
      ["show-reasoning", "reasoning"],
      ["allow-all", "allow-session"],
      ["allow-run", "allow-session"],
    ];
    for (const [alias, canonical] of aliases) {
      expect(findSlashCommand(alias)?.name).toBe(canonical);
      expect(findSlashCommand(canonical)?.name).toBe(canonical);
      const parsed = parseSlashCommand(`/${alias}`);
      expect(parsed).toMatchObject({ name: alias, args: "", known: true, spec: { name: canonical } });
    }
    expect(parseSlashCommand("/models gpt")).toMatchObject({ name: "models", args: "gpt", known: true, spec: { name: "model" } });
    expect(parseSlashCommand("/thinking")).toMatchObject({ name: "thinking", known: true, spec: { name: "thinking" } });
    expect(parseSlashCommand("/allow-all")).toMatchObject({ name: "allow-all", known: true, spec: { name: "allow-session" } });
    expect(parseSlashCommand("/allow-run")).toMatchObject({ name: "allow-run", known: true, spec: { name: "allow-session" } });
    expect(parseSlashCommand("/?")).toMatchObject({ name: "?", known: true, spec: { name: "help" } });
    expect(matchSlashCommands("/mod").map((spec) => spec.name)).toEqual(["model"]);
    expect(matchSlashCommands("/res").map((spec) => spec.name)).toEqual(["sessions"]);
    expect(matchSlashCommands("/thi").map((spec) => spec.name)).toEqual(["thinking"]);
    expect(matchSlashCommands("/allow-").map((spec) => spec.name)).toEqual(["allow-session"]);
    expect(composerHint({ draft: "/thi" })).toMatchObject({ kind: "completion", items: [{ name: "thinking" }] });
    expect(composerHint({ draft: "/models" })).toEqual({ kind: "idle" });
  });

  test("resolves /connect preset names and aliases", () => {
    const cases: Array<[string, ProviderPreset]> = [
      ["uncensoredtokens", "uncensoredtokens"],
      ["ut", "uncensoredtokens"],
      ["Ollama", "ollama"],
      ["lmstudio", "lmstudio"],
      ["lm-studio", "lmstudio"],
      ["llamacpp", "llamacpp"],
      ["llama.cpp", "llamacpp"],
      ["vllm", "vllm"],
      ["openai", "openai"],
      ["openrouter", "openrouter"],
      ["anthropic", "anthropic"],
      ["claude", "anthropic"],
      ["gemini", "google"],
      ["grok", "xai"],
      ["qwen", "alibaba"],
      ["hf", "huggingface"],
      ["custom", "custom"],
    ];
    for (const [query, expected] of cases) {
      expect(resolveConnectPreset(query, PROVIDER_PRESETS)?.id).toBe(expected);
    }
    expect(resolveConnectPreset("mock", PROVIDER_PRESETS)).toBeUndefined();
    expect(resolveConnectPreset("demo", PROVIDER_PRESETS)).toBeUndefined();
    expect(PROVIDER_PRESETS.some((preset) => preset.id === "mock" || (preset.kind as string) === "mock")).toBe(false);
    expect(resolveConnectPreset("  /UT ", PROVIDER_PRESETS)?.id).toBe("uncensoredtokens");
    expect(resolveConnectPreset("unknown", PROVIDER_PRESETS)).toBeUndefined();
    expect(resolveConnectPreset("", PROVIDER_PRESETS)).toBeUndefined();
  });

  test("keeps usage formatting and key hints stable", () => {
    expect(commandUsage(findSlashCommand("plan")!)).toBe("/plan");
    expect(commandUsage(findSlashCommand("details")!)).toBe("/details");
    expect(commandDisplayName(findSlashCommand("connect")!)).toBe("/connect (/provider)");
    expect(commandDisplayName(findSlashCommand("details")!)).toBe("/details (/expand, /tools)");
    expect(commandDisplayName(findSlashCommand("help")!)).toBe("/help (/?)");
    expect(commandDisplayName(findSlashCommand("new")!)).toBe("/new");
    expect(KEY_HINTS).toEqual([
      { keys: "enter", label: "send" },
      { keys: "shift+enter", label: "newline" },
      { keys: "pgup/pgdn", label: "scroll" },
      { keys: "esc", label: "cancel run" },
      { keys: "ctrl+c", label: "quit" },
      { keys: "/help", label: "commands" },
    ]);
    expect(MODAL_KEY_HINTS).toBe("↑/↓ move · enter select · esc close");
  });
});

describe("mascot", () => {
  test("every mood has fixed-size frames", () => {
    const moods = Object.keys(MASCOT_FRAMES) as MascotMood[];
    for (const mood of moods) {
      expect(MASCOT_FRAMES[mood].length).toBeGreaterThan(0);
      for (const frame of MASCOT_FRAMES[mood]) {
        expect(frame).toHaveLength(MASCOT_HEIGHT);
        for (const line of frame) {
          expect(Array.from(line)).toHaveLength(MASCOT_WIDTH);
        }
      }
    }
  });

  test("cycles frames, respects still mode and degrades unknown input", () => {
    const frames = MASCOT_FRAMES.thinking;
    expect(getMascotFrame("thinking", 0)).toEqual(frames[0]);
    expect(getMascotFrame("thinking", 1)).toEqual(frames[1]);
    expect(getMascotFrame("thinking", frames.length)).toEqual(frames[0]);
    expect(getMascotFrame("thinking", 2, true)).toEqual(frames[0]);
    expect(getMascotFrame("thinking", -1)).toEqual(frames[frames.length - 1]);
    expect(getMascotFrame("idle", 1)).toEqual(MASCOT_FRAMES.idle[1]);
  });

  test("maps worker and task states to glyphs", () => {
    expect(workerFace("queued")).toBe("(-_-)");
    expect(workerFace("running")).toBe("(•_•)");
    expect(workerFace("done")).toBe("(^‿^)");
    expect(workerFace("failed")).toBe("(x_x)");
    expect(workerFace("conflict")).toBe("(>_<)");
    expect(workerFace("cancelled")).toBe("(u_u)");
    expect(workerFace("blocked")).toBe("(o_o)");
    expect(workerSymbol("queued")).toBe("○");
    expect(workerSymbol("done")).toBe("●");
    expect(workerSymbol("failed")).toBe("✗");
    expect(workerSymbol("conflict")).toBe("!");
    expect(workerSymbol("cancelled")).toBe("×");
    expect(workerSymbol("blocked")).toBe("⊘");
    expect(workerSymbol("running", 0)).toBe("⠋");
    expect(workerSymbol("running", 1)).toBe("⠙");
    expect(workerSymbol("running", 10)).toBe("⠋");
    expect(spinnerFrame(3, true)).toBe("⠋");
    expect(taskGlyph("pending")).toBe("○");
    expect(taskGlyph("in_progress")).toBe("◐");
    expect(taskGlyph("done")).toBe("●");
    expect(taskGlyph("blocked")).toBe("!");
    expect(taskGlyph("cancelled")).toBe("×");
    expect(taskGlyph("weird")).toBe("○");
  });

  test("renders grain bars and derives moods", () => {
    expect(grainBar(0, 5)).toBe("░░░░░");
    expect(grainBar(1, 5)).toBe("█████");
    expect(grainBar(0.5, 10)).toBe("█████░░░░░");
    expect(grainBar(Number.NaN, 4)).toBe("░░░░");

    const base = {
      running: true,
      waitingApproval: false,
      streaming: false,
      reasoning: false,
      activeTools: 0,
      compacting: false,
      swarming: false,
      planMode: false,
      lastOutcome: undefined,
      modalOpen: false,
    };
    expect(moodFromRunState({ ...base, running: false })).toBe("idle");
    expect(moodFromRunState(base)).toBe("thinking");
    expect(moodFromRunState({ ...base, activeTools: 2 })).toBe("tool");
    expect(moodFromRunState({ ...base, activeTools: 1, swarming: true })).toBe("swarming");
    expect(moodFromRunState({ ...base, waitingApproval: true, activeTools: 3 })).toBe("waiting");
    expect(moodFromRunState({ ...base, compacting: true })).toBe("compacting");
    expect(moodFromRunState({ ...base, running: false, lastOutcome: "success" })).toBe("success");
    expect(moodFromRunState({ ...base, running: false, lastOutcome: "error" })).toBe("error");
  });
});

describe("markdown", () => {
  test("parses headings, lists, quotes, rules and code fences", () => {
    const blocks = parseMarkdownBlocks(
      [
        "# Title",
        "",
        "Some **bold** text with `code` and *emphasis*.",
        "- first",
        "  - nested",
        "1. one",
        "> quoted",
        "---",
        "```ts",
        "const x = 1;",
        "```",
        "```",
        "unclosed",
      ].join("\n"),
    );
    expect(blocks.map((block) => block.kind)).toEqual([
      "heading",
      "blank",
      "paragraph",
      "bullet",
      "bullet",
      "numbered",
      "quote",
      "rule",
      "code",
      "code",
    ]);
    const bullets = blocks.filter((block) => block.kind === "bullet") as Array<Extract<(typeof blocks)[number], { kind: "bullet" }>>;
    expect(bullets[0]).toMatchObject({ indent: 0, marker: "•", text: "first" });
    expect(bullets[1]).toMatchObject({ indent: 1, marker: "◦", text: "nested" });
    const numbered = blocks.find((block) => block.kind === "numbered");
    expect(numbered).toMatchObject({ marker: "1.", text: "one" });
    const codeBlocks = blocks.filter((block) => block.kind === "code") as Array<Extract<(typeof blocks)[number], { kind: "code" }>>;
    expect(codeBlocks[0]).toEqual({ kind: "code", lang: "ts", lines: ["const x = 1;"], open: false });
    expect(codeBlocks[1]).toEqual({ kind: "code", lang: undefined, lines: ["unclosed"], open: true });
  });

  test("parses inline styles and leaves unmatched markers alone", () => {
    expect(parseInline("a **b** c")).toEqual([
      { text: "a ", style: "plain" },
      { text: "b", style: "bold" },
      { text: " c", style: "plain" },
    ]);
    expect(parseInline("use `npm test` now")).toEqual([
      { text: "use ", style: "plain" },
      { text: "npm test", style: "code" },
      { text: " now", style: "plain" },
    ]);
    expect(parseInline("__bold__ and _italic_ and ~~gone~~")).toEqual([
      { text: "bold", style: "bold" },
      { text: " and ", style: "plain" },
      { text: "italic", style: "italic" },
      { text: " and ", style: "plain" },
      { text: "gone", style: "strike" },
    ]);
    expect(parseInline("see [docs](https://example.com)")).toEqual([
      { text: "see ", style: "plain" },
      { text: "docs", style: "link" },
    ]);
    expect(parseInline("unclosed **bold and `code")).toEqual([{ text: "unclosed **bold and `code", style: "plain" }]);
    expect(parseInline("escaped \\*star\\*")).toEqual([{ text: "escaped *star*", style: "plain" }]);
  });
});

describe("timeline state", () => {
  test("builds timeline items from persisted session messages", () => {
    const messages: Message[] = [
      { id: "u1", role: "user", content: "fix the parser", createdAt: "2026-01-01T00:00:01.000Z" },
      {
        id: "a1",
        role: "assistant",
        content: "On it.",
        reasoning: "Need to read the file",
        toolCalls: [{ id: "call-1", name: "read", arguments: '{"path":"src/parser.ts"}' }],
        usage: { inputTokens: 10, outputTokens: 4, totalTokens: 14 },
        createdAt: "2026-01-01T00:00:02.000Z",
      },
      {
        id: "t1",
        role: "tool",
        content: "file contents",
        toolCallId: "call-1",
        toolName: "read",
        createdAt: "2026-01-01T00:00:03.000Z",
      },
      {
        id: "a2",
        role: "assistant",
        content: "Done.",
        toolCalls: [{ id: "call-2", name: "bash", arguments: '{"command":"bun test"}' }],
        createdAt: "2026-01-01T00:00:04.000Z",
      },
      {
        id: "t2",
        role: "tool",
        content: "1 test failed",
        toolCallId: "call-2",
        toolName: "bash",
        isError: true,
        createdAt: "2026-01-01T00:00:05.000Z",
      },
      {
        id: "t3",
        role: "tool",
        content: "orphan result",
        toolCallId: "call-3",
        toolName: "glob",
        createdAt: "2026-01-01T00:00:06.000Z",
      },
    ];
    const session = baseSession({
      messages,
      messageCount: messages.length,
      plan: undefined,
      swarm: {
        id: "swarm-1",
        goal: "Parallel work",
        status: "done",
        concurrency: 2,
        workers: [worker("w1", "done")],
        startedAt: "2026-01-01T00:00:07.000Z",
      },
      compactions: [
        {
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
          beforeTokens: 100,
          afterTokens: 20,
          removedMessageCount: 2,
          createdAt: "2026-01-01T00:00:08.000Z",
        },
      ],
    });
    const items = itemsFromSession(session);
    expect(items.map((item) => item.kind)).toEqual([
      "user",
      "assistant",
      "tool",
      "assistant",
      "tool",
      "tool",
      "swarm",
      "compaction",
    ]);
    const firstTool = items[2];
    expect(firstTool).toMatchObject({ kind: "tool", name: "read", status: "done", result: "file contents" });
    const failedTool = items[4];
    expect(failedTool).toMatchObject({ kind: "tool", name: "bash", status: "error", result: "1 test failed" });
    const orphan = items[5];
    expect(orphan).toMatchObject({ kind: "tool", name: "glob", status: "done" });
    const assistant = items[1];
    expect(assistant).toMatchObject({ kind: "assistant", streaming: false, reasoning: "Need to read the file" });
  });

  test("applies streaming events incrementally", () => {
    let items = [] as ReturnType<typeof itemsFromSession>;
    items = applyTimelineEvent(items, event("message.started", { sessionId: "s", messageId: "m1", role: "assistant" }, 1));
    expect(items).toHaveLength(1);
    items = applyTimelineEvent(items, event("reasoning.delta", { sessionId: "s", messageId: "m1", delta: "thinking " }, 2));
    items = applyTimelineEvent(items, event("reasoning.delta", { sessionId: "s", messageId: "m1", delta: "hard" }, 3));
    items = applyTimelineEvent(items, event("message.delta", { sessionId: "s", messageId: "m1", delta: "Hel" }, 4));
    items = applyTimelineEvent(items, event("message.delta", { sessionId: "s", messageId: "m1", delta: "lo" }, 5));
    expect(items[0]).toMatchObject({ kind: "assistant", text: "Hello", reasoning: "thinking hard", streaming: true });
    items = applyTimelineEvent(
      items,
      event("message.completed", { sessionId: "s", message: { id: "m1", role: "assistant", content: "Hello", createdAt: "t", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } } }, 6),
    );
    expect(items[0]).toMatchObject({ kind: "assistant", streaming: false, text: "Hello", usage: { totalTokens: 2 } });
  });

  test("represents stopped assistant messages and cancelled tools without marking them done", () => {
    const session = baseSession({
      messages: [
        { id: "u1", role: "user", content: "work", createdAt: "2026-01-01T00:00:01.000Z" },
        {
          id: "a1",
          role: "assistant",
          content: "Partial answer",
          reasoning: "Still thinking",
          interrupted: "cancelled",
          createdAt: "2026-01-01T00:00:02.000Z",
        },
        {
          id: "t1",
          role: "tool",
          content: "Tool call cancelled because the run was stopped.",
          toolCallId: "c1",
          toolName: "bash",
          interrupted: "cancelled",
          createdAt: "2026-01-01T00:00:03.000Z",
        },
      ],
    });
    const items = itemsFromSession(session);
    expect(items[1]).toMatchObject({ kind: "assistant", text: "Partial answer", reasoning: "Still thinking", interrupted: "cancelled" });
    expect(items[2]).toMatchObject({ kind: "tool", status: "cancelled", name: "bash" });

    let live = [] as ReturnType<typeof itemsFromSession>;
    live = applyTimelineEvent(live, event("message.started", { sessionId: "s", messageId: "a2", role: "assistant" }, 1));
    live = applyTimelineEvent(
      live,
      event("message.completed", { sessionId: "s", message: { id: "a2", role: "assistant", content: "Stopped here", interrupted: "cancelled", createdAt: "t" } }, 2),
    );
    expect(live[0]).toMatchObject({ kind: "assistant", text: "Stopped here", streaming: false, interrupted: "cancelled" });
    live = applyTimelineEvent(
      live,
      event("tool.completed", { sessionId: "s", toolCallId: "c2", name: "write", result: "Tool call cancelled", isError: false, interrupted: "cancelled" }, 3),
    );
    expect(live[1]).toMatchObject({ kind: "tool", status: "cancelled", name: "write" });
  });

  test("replaces the timeline from a session.rewound event", () => {
    const rewound = baseSession({
      id: "s",
      title: "Edited prompt",
      messages: [
        { id: "u2", role: "user", content: "Edited prompt", createdAt: "2026-01-01T00:00:04.000Z" },
        { id: "a2", role: "assistant", content: "Edited answer", createdAt: "2026-01-01T00:00:05.000Z" },
      ],
    });
    const items = applyTimelineEvent(
      [
        { kind: "user", id: "u1", text: "Original prompt", createdAt: "2026-01-01T00:00:01.000Z" },
        { kind: "assistant", id: "a1", text: "Original answer", reasoning: "", streaming: false, createdAt: "2026-01-01T00:00:02.000Z" },
        { kind: "notice", id: "n1", level: "info", text: "old notice", createdAt: "2026-01-01T00:00:03.000Z", ephemeral: true },
      ],
      event("session.rewound", { sessionId: "s", session: rewound }, 1),
    );
    expect(items.map((item) => item.kind)).toEqual(["user", "assistant", "notice"]);
    expect(items[0]).toMatchObject({ kind: "user", text: "Edited prompt" });
    expect(items[1]).toMatchObject({ kind: "assistant", text: "Edited answer" });
    expect(items[2]).toMatchObject({ kind: "notice", text: "old notice" });
    expect(items.some((item) => "text" in item && item.text === "Original prompt")).toBe(false);
  });

  test("tracks tools, notices, errors, swarm and compaction", () => {
    let items = [] as ReturnType<typeof itemsFromSession>;
    items = applyTimelineEvent(items, event("tool.started", { sessionId: "s", toolCallId: "c1", name: "bash", arguments: '{"command":"ls"}', summary: "ls" }, 1));
    expect(items[0]).toMatchObject({ kind: "tool", status: "running", args: '{"command":"ls"}', summary: "ls" });
    expect(activeToolCount(items)).toBe(1);
    items = applyTimelineEvent(items, event("tool.completed", { sessionId: "s", toolCallId: "c1", name: "bash", result: "boom", isError: true }, 2));
    expect(items[0]).toMatchObject({ kind: "tool", status: "error", result: "boom" });
    expect(activeToolCount(items)).toBe(0);

    items = applyTimelineEvent(items, event("notice", { sessionId: "s", level: "info", message: "hello" }, 3));
    items = applyTimelineEvent(items, event("error", { sessionId: "s", message: "bad thing", code: "E_BAD" }, 4));
    expect(items[1]).toMatchObject({ kind: "notice", level: "info", text: "hello" });
    expect(items[2]).toMatchObject({ kind: "notice", level: "error", text: "bad thing (E_BAD)" });

    const swarm = {
      id: "sw1",
      goal: "goal",
      status: "running" as const,
      concurrency: 2,
      workers: [worker("w1", "running")],
      startedAt: "2026-01-01T00:00:00.000Z",
    };
    items = applyTimelineEvent(items, event("swarm.updated", { sessionId: "s", swarm }, 5));
    items = applyTimelineEvent(items, event("swarm.updated", { sessionId: "s", swarm: { ...swarm, status: "done", summary: "all good" } }, 6));
    const swarmItems = items.filter((item) => item.kind === "swarm");
    expect(swarmItems).toHaveLength(1);
    expect(swarmItems[0]).toMatchObject({ kind: "swarm", swarm: { status: "done", summary: "all good" } });

    const record = {
      id: "cmp-1",
      reason: "manual" as const,
      summary: { goal: "g", constraints: [], decisions: [], files: [], changes: [], tests: [], openTasks: [], keyFacts: [] },
      beforeTokens: 100,
      afterTokens: 30,
      removedMessageCount: 4,
      createdAt: "t",
    };
    items = applyTimelineEvent(items, event("compaction.completed", { sessionId: "s", compaction: record }, 7));
    items = applyTimelineEvent(items, event("compaction.completed", { sessionId: "s", compaction: { ...record, afterTokens: 25 } }, 8));
    const compactions = items.filter((item) => item.kind === "compaction");
    expect(compactions).toHaveLength(1);
    expect(compactions[0]).toMatchObject({ kind: "compaction", record: { afterTokens: 25 } });
  });

  test("keeps repeated tool call ids from separate messages and runs distinct", () => {
    const repeated: Message[] = [
      { id: "u1", role: "user", content: "first", createdAt: "2026-01-01T00:00:01.000Z" },
      {
        id: "a1",
        role: "assistant",
        content: "",
        toolCalls: [{ id: "call_demo_write", name: "write", arguments: '{"path":"a.txt"}' }],
        createdAt: "2026-01-01T00:00:02.000Z",
      },
      { id: "t1", role: "tool", content: "wrote a.txt", toolCallId: "call_demo_write", toolName: "write", createdAt: "2026-01-01T00:00:03.000Z" },
      { id: "u2", role: "user", content: "second", createdAt: "2026-01-01T00:00:04.000Z" },
      {
        id: "a2",
        role: "assistant",
        content: "",
        toolCalls: [
          { id: "call_demo_write", name: "write", arguments: '{"path":"b.txt"}' },
          { id: "call_demo_write", name: "write", arguments: '{"path":"c.txt"}' },
        ],
        createdAt: "2026-01-01T00:00:05.000Z",
      },
      { id: "t2", role: "tool", content: "wrote b.txt", toolCallId: "call_demo_write", toolName: "write", createdAt: "2026-01-01T00:00:06.000Z" },
      { id: "t3", role: "tool", content: "wrote c.txt", toolCallId: "call_demo_write", toolName: "write", createdAt: "2026-01-01T00:00:07.000Z" },
    ];
    const items = itemsFromSession(baseSession({ messages: repeated }));
    const toolItems = items.filter((item) => item.kind === "tool");
    expect(toolItems).toHaveLength(3);
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
    expect(toolItems.map((item) => (item.kind === "tool" ? item.result : ""))).toEqual([
      "wrote a.txt",
      "wrote b.txt",
      "wrote c.txt",
    ]);

    let live = items;
    const started = applyTimelineEvent(
      live,
      event("tool.started", { sessionId: "s", toolCallId: "call_demo_write", name: "write", arguments: '{"path":"d.txt"}', summary: "d.txt" }, 20),
    );
    const running = started.filter((item) => item.kind === "tool" && item.status === "running");
    expect(running).toHaveLength(1);
    expect(running[0]).toMatchObject({ kind: "tool", args: '{"path":"d.txt"}' });
    const completed = applyTimelineEvent(
      started,
      event("tool.completed", { sessionId: "s", toolCallId: "call_demo_write", name: "write", result: "wrote d.txt", isError: false }, 21),
    );
    const tools = completed.filter((item) => item.kind === "tool");
    expect(tools).toHaveLength(4);
    expect(new Set(completed.map((item) => item.id)).size).toBe(completed.length);
    expect(tools.at(-1)).toMatchObject({ kind: "tool", status: "done", result: "wrote d.txt", summary: "d.txt" });
    expect(tools[0]).toMatchObject({ kind: "tool", status: "done", result: "wrote a.txt" });
    const duplicateCompletion = applyTimelineEvent(
      completed,
      event("tool.completed", { sessionId: "s", toolCallId: "call_demo_write", name: "write", result: "wrote d.txt", isError: false }, 22),
    );
    expect(duplicateCompletion).toBe(completed);
    live = duplicateCompletion;
  });

  test("reconciles optimistic user messages with server messages", () => {
    let items = [makeUserItem("fix it", "local-user-1")];
    items = applyTimelineEvent(items, event("message.completed", { message: { id: "u-real", role: "user", content: "fix it", createdAt: "2026-01-01T00:00:00.000Z" } }, 1));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "user", id: "u-real", text: "fix it" });
    items = applyTimelineEvent(items, event("message.completed", { message: { id: "u-real", role: "user", content: "fix it again", createdAt: "2026-01-01T00:00:00.000Z" } }, 2));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: "u-real", text: "fix it again" });
    items = applyTimelineEvent(items, event("message.completed", { message: { id: "u-2", role: "user", content: "next", createdAt: "2026-01-01T00:01:00.000Z" } }, 3));
    expect(items).toHaveLength(2);
  });

  test("hydrates from the server while keeping ephemeral notices", () => {
    const notice = makeNotice("success", "Connected provider", "notice:1");
    const live = [
      { kind: "user" as const, id: "local-user-1", text: "hello", createdAt: "2026-01-01T00:00:00.000Z", optimistic: true },
      notice,
    ];
    const emptySession = baseSession();
    expect(hydrateTimeline(live, emptySession)).toBe(live);
    const fresh = baseSession({
      messages: [{ id: "u1", role: "user", content: "hello", createdAt: "2026-01-01T00:00:00.000Z" }],
      messageCount: 1,
    });
    const hydrated = hydrateTimeline(live, fresh);
    expect(hydrated.map((item) => item.kind)).toEqual(["user", "notice"]);
    expect(hydrated[0]).toMatchObject({ id: "u1", text: "hello" });
  });

  test("ignores events that do not change the timeline", () => {
    const items = [makeUserItem("hi", "local-user-1")];
    const same = applyTimelineEvent(items, event("usage.updated", { usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 } }));
    expect(same).toBe(items);
  });
});

describe("model brand tags", () => {
  test("maps model ids and provider prefixes to the real AI brand", () => {
    const cases: Array<[string, ModelBrandId]> = [
      ["deepseek-v3", "deepseek"],
      ["deepseek/deepseek-r1", "deepseek"],
      ["deepseek-r1-distill-llama-70b", "deepseek"],
      ["claude-sonnet-4", "anthropic"],
      ["anthropic/claude-3.7-sonnet", "anthropic"],
      ["gpt-4.1-mini", "openai"],
      ["openai/o3-mini", "openai"],
      ["o4-mini", "openai"],
      ["gemini-2.5-flash", "google"],
      ["google/gemma-3-27b", "google"],
      ["grok-4", "xai"],
      ["x-ai/grok-3-mini", "xai"],
      ["mistral-large-latest", "mistral"],
      ["mixtral-8x7b", "mistral"],
      ["meta-llama/llama-3.3-70b-instruct", "meta"],
      ["qwen3-coder", "qwen"],
      ["qwen/qwq-32b", "qwen"],
      ["kimi-k2", "moonshot"],
      ["z-ai/glm-4.6", "zhipu"],
      ["command-r-plus", "cohere"],
      ["sonar-pro", "perplexity"],
      ["phi-4", "microsoft"],
      ["amazon/nova-pro", "amazon"],
      ["nvidia/llama-3.1-nemotron-70b", "nvidia"],
    ];
    for (const [modelId, brand] of cases) {
      expect(resolveModelBrand(modelId)?.id).toBe(brand);
      expect(MODEL_BRANDS[brand].label.length).toBeGreaterThan(0);
    }
    // Provider presets act as a fallback when the model id has no brand hint.
    expect(resolveModelBrand("my-local-model", "anthropic")?.id).toBe("anthropic");
    expect(resolveModelBrand("my-local-model", "custom")).toBeUndefined();
    expect(resolveModelBrand(undefined)).toBeUndefined();
  });
});

describe("subagent grouping in history", () => {
  function agent(overrides: Partial<SubagentSummary>): SubagentSummary {
    return {
      id: "sub-1",
      title: "Probe subagent",
      task: "probe the file",
      access: "research",
      status: "done",
      createdAt: "2026-01-01T00:00:10.000Z",
      ...overrides,
    };
  }

  const messages = [
    { id: "u1", role: "user" as const, createdAt: "2026-01-01T00:00:00.000Z" },
    {
      id: "a1",
      role: "assistant" as const,
      createdAt: "2026-01-01T00:00:05.000Z",
      toolCalls: [{ id: "call-1", name: "subagent", arguments: "{}" }],
    },
    { id: "u2", role: "user" as const, createdAt: "2026-01-01T00:01:00.000Z" },
  ];

  test("agents attach to the assistant message that spawned them", () => {
    const linked = agent({ id: "linked", toolCallId: "call-1", createdAt: "2026-01-01T00:00:30.000Z" });
    const groups = groupSubagentsByMessage([linked], messages);
    expect(groups.get("a1")?.map((item) => item.id)).toEqual(["linked"]);
    expect(groups.has("u2")).toBe(false);
  });

  test("legacy agents without a tool call id attach to the latest earlier message", () => {
    const earlier = agent({ id: "earlier", createdAt: "2026-01-01T00:00:10.000Z" });
    const later = agent({ id: "later", createdAt: "2026-01-01T00:01:30.000Z" });
    const groups = groupSubagentsByMessage([earlier, later], messages);
    expect(groups.get("a1")?.map((item) => item.id)).toEqual(["earlier"]);
    expect(groups.get("u2")?.map((item) => item.id)).toEqual(["later"]);
  });

  test("agents created before every message attach to the earliest message, not the latest", () => {
    const early = agent({ id: "early", createdAt: "2025-12-31T23:59:00.000Z" });
    const groups = groupSubagentsByMessage([early], messages);
    expect(groups.get("u1")?.map((item) => item.id)).toEqual(["early"]);
    expect(groups.has("u2")).toBe(false);
  });

  test("agents without messages have no group", () => {
    expect(groupSubagentsByMessage([agent({})], []).size).toBe(0);
  });
});
