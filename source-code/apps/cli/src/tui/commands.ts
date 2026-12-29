import {
  PROVIDER_PRESETS,
  commandsForClient,
  parseUncensoredCodeCommand,
  type ProviderPreset,
  type ProviderPresetInfo,
  type UncensoredCodeCommandSpec,
} from "@uncensoredcode/protocol";

export interface SlashCommandSpec {
  name: string;
  aliases?: string[];
  args?: string;
  summary: string;
  keyHint?: string;
}

const TUI_KEY_HINTS: Record<string, string> = {
  details: "ctrl+t",
};

function adaptCommand(spec: UncensoredCodeCommandSpec): SlashCommandSpec {
  const keyHint = TUI_KEY_HINTS[spec.name];
  return {
    name: spec.name,
    ...(spec.aliases.length > 0 ? { aliases: [...spec.aliases] } : {}),
    ...(spec.args ? { args: spec.args } : {}),
    summary: spec.summary,
    ...(keyHint ? { keyHint } : {}),
  };
}

export const SLASH_COMMANDS: SlashCommandSpec[] = commandsForClient("tui").map(adaptCommand);

export interface ParsedSlashCommand {
  name: string;
  args: string;
  raw: string;
  known: boolean;
  spec?: SlashCommandSpec;
}

export function findSlashCommand(name: string): SlashCommandSpec | undefined {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return undefined;
  return SLASH_COMMANDS.find((spec) => spec.name === wanted || (spec.aliases ?? []).includes(wanted));
}

export function parseSlashCommand(input: string): ParsedSlashCommand | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/")) return null;
  const parsed = parseUncensoredCodeCommand(trimmed, "tui");
  if (parsed) {
    const spec = findSlashCommand(parsed.spec.name);
    if (spec) {
      return { name: parsed.name, args: parsed.args, raw: parsed.raw, known: true, spec };
    }
  }
  const match = trimmed.match(/^\/([a-zA-Z?][a-zA-Z0-9-]*)(?:\s+([\s\S]*))?$/);
  if (!match) return null;
  const name = match[1].toLowerCase();
  const args = (match[2] ?? "").trim();
  return { name, args, raw: trimmed, known: false };
}

function slashQuery(draft: string): string | null {
  const trimmed = draft.trimStart();
  if (!trimmed.startsWith("/") || /\s/.test(trimmed)) return null;
  return trimmed.slice(1).toLowerCase();
}

function isSubsequence(needle: string, haystack: string): boolean {
  let cursor = 0;
  for (const char of haystack) {
    if (char === needle[cursor]) cursor += 1;
    if (cursor === needle.length) return true;
  }
  return needle.length === 0;
}

function editDistance(left: string, right: string): number {
  const rows = left.length + 1;
  const cols = right.length + 1;
  let previous = Array.from({ length: cols }, (_, index) => index);
  for (let i = 1; i < rows; i++) {
    const current = [i, ...Array<number>(cols - 1).fill(0)];
    for (let j = 1; j < cols; j++) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }
  return previous[cols - 1];
}

function commandNames(spec: SlashCommandSpec): string[] {
  return [spec.name, ...(spec.aliases ?? [])];
}

function nameScore(spec: SlashCommandSpec, query: string): number {
  const names = commandNames(spec);
  if (names.includes(query)) return 1000;
  let best = 0;
  for (const name of names) {
    if (name.startsWith(query)) best = Math.max(best, 900 - (name.length - query.length));
    else if (query.length >= 4 && isSubsequence(query, name)) best = Math.max(best, 650 - (name.length - query.length));
  }
  return best;
}

function keywordScore(spec: SlashCommandSpec, query: string): number {
  if (query.length < 3) return 0;
  const haystack = `${commandNames(spec).join(" ")} ${spec.summary}`.toLowerCase();
  const words = haystack.split(/[^a-z0-9?]+/).filter(Boolean);
  let best = words.some((word) => word.startsWith(query)) ? 520 : 0;
  if (haystack.includes(query)) best = Math.max(best, 430);
  return best;
}

function nearestDistance(spec: SlashCommandSpec, query: string): number {
  let best = Number.POSITIVE_INFINITY;
  for (const name of commandNames(spec)) {
    if (Math.abs(name.length - query.length) > 2) continue;
    best = Math.min(best, editDistance(query, name));
  }
  return best;
}

export function matchSlashCommands(draft: string): SlashCommandSpec[] {
  const query = slashQuery(draft);
  if (query === null) return [];
  if (query === "") return SLASH_COMMANDS;
  const ranked = (score: (spec: SlashCommandSpec, needle: string) => number) =>
    SLASH_COMMANDS.map((spec, index) => ({ spec, index, score: score(spec, query) }))
      .filter((entry) => entry.score > 0)
      .sort((left, right) => right.score - left.score || left.index - right.index)
      .map((entry) => entry.spec);
  const named = ranked(nameScore);
  return named.length > 0 ? named : ranked(keywordScore);
}

export interface SlashMenuMatch {
  items: SlashCommandSpec[];
  guessed: boolean;
  query: string;
}

export function slashMenuMatches(draft: string): SlashMenuMatch | null {
  const query = slashQuery(draft);
  if (query === null) return null;
  const direct = matchSlashCommands(draft);
  if (query === "" || direct.length > 0) return { items: direct, guessed: false, query };
  const limit = query.length <= 4 ? 1 : 2;
  const guesses = SLASH_COMMANDS.map((spec, index) => ({ spec, index, distance: nearestDistance(spec, query) }))
    .filter((entry) => entry.distance <= limit)
    .sort((left, right) => left.distance - right.distance || left.index - right.index)
    .slice(0, 4)
    .map((entry) => entry.spec);
  return { items: guesses, guessed: guesses.length > 0, query };
}

export function commandUsage(spec: SlashCommandSpec): string {
  return `/${spec.name}${spec.args ? ` ${spec.args}` : ""}`;
}

export function commandDisplayName(spec: SlashCommandSpec): string {
  if (!spec.aliases || spec.aliases.length === 0) return `/${spec.name}`;
  return `/${spec.name} (/${spec.aliases.join(", /")})`;
}

export type ComposerHint =
  | { kind: "completion"; items: SlashCommandSpec[] }
  | { kind: "approval"; toolName: string; outside?: boolean }
  | { kind: "running"; canCancel: boolean }
  | { kind: "idle" };

export function composerHint(input: {
  draft: string;
  approvalTool?: string;
  approvalOutside?: boolean;
  running?: boolean;
}): ComposerHint {
  const trimmed = input.draft.trim();
  if (trimmed.startsWith("/") && trimmed.length > 1 && !/\s/.test(trimmed)) {
    const exact = findSlashCommand(trimmed.slice(1));
    if (!exact) {
      const completions = matchSlashCommands(trimmed);
      if (completions.length > 0) return { kind: "completion", items: completions };
    }
  }
  if (input.approvalTool) return { kind: "approval", toolName: input.approvalTool, ...(input.approvalOutside ? { outside: true } : {}) };
  if (input.running) return { kind: "running", canCancel: true };
  return { kind: "idle" };
}

export const KEY_HINTS: Array<{ keys: string; label: string }> = [
  { keys: "enter", label: "send" },
  { keys: "shift+enter", label: "newline" },
  { keys: "pgup/pgdn", label: "scroll" },
  { keys: "esc", label: "cancel run" },
  { keys: "ctrl+c", label: "quit" },
  { keys: "/help", label: "commands" },
];

export const MODAL_KEY_HINTS = "↑/↓ move · enter select · esc close";

const PRESET_ALIASES: Record<string, ProviderPreset> = {
  ut: "uncensoredtokens",
  uncensored: "uncensoredtokens",
  gemini: "google",
  googleai: "google",
  grok: "xai",
  claude: "anthropic",
  together: "together",
  fireworks: "fireworks",
  pplx: "perplexity",
  kimi: "moonshot",
  glm: "zai",
  qwen: "alibaba",
  dashscope: "alibaba",
  hf: "huggingface",
  gemma: "google",
  lms: "lmstudio",
  llama: "llamacpp",
  kobold: "koboldcpp",
  ooba: "textgen",
  textgenwebui: "textgen",
  demo: "mock",
  offline: "mock",
};

function compactPresetName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function resolveConnectPreset(query: string, presets: ProviderPresetInfo[]): ProviderPresetInfo | undefined {
  const raw = query.trim().toLowerCase().replace(/^\//, "");
  const wanted = compactPresetName(raw);
  if (!wanted) return undefined;
  const pool = presets.length > 0 ? presets : PROVIDER_PRESETS;
  const direct = pool.find((preset) => preset.id === raw || compactPresetName(preset.id) === wanted || compactPresetName(preset.label) === wanted);
  if (direct) return direct;
  const alias = PRESET_ALIASES[wanted];
  return alias ? pool.find((preset) => preset.id === alias) : undefined;
}
