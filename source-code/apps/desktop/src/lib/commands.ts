import { COMMAND_CATEGORIES, commandsForClient, findUncensoredCodeCommand, parseUncensoredCodeCommand } from "@uncensoredcode/protocol";
import type { CommandCategory, CommandCategoryInfo, UncensoredCodeCommandSpec } from "@uncensoredcode/protocol";

export type { CommandCategory, CommandCategoryInfo, UncensoredCodeCommandSpec };

export const GUI_COMMANDS: UncensoredCodeCommandSpec[] = commandsForClient("gui");

export const GUI_COMMAND_CATEGORIES: CommandCategoryInfo[] = COMMAND_CATEGORIES;

export interface GuiCommandGroup {
  category: CommandCategoryInfo;
  commands: UncensoredCodeCommandSpec[];
}

export interface ParsedGuiCommand {
  spec: UncensoredCodeCommandSpec;
  name: string;
  args: string;
  raw: string;
}

export function findGuiCommand(nameOrAlias: string): UncensoredCodeCommandSpec | undefined {
  const spec = findUncensoredCodeCommand(nameOrAlias);
  if (!spec || !spec.clients.includes("gui")) return undefined;
  return spec;
}

export function parseGuiCommand(text: string): ParsedGuiCommand | null {
  return parseUncensoredCodeCommand(text, "gui");
}

export function commandCategory(id: CommandCategory): CommandCategoryInfo {
  return GUI_COMMAND_CATEGORIES.find((item) => item.id === id) ?? { id, label: id, description: "" };
}

export function commandUsage(spec: UncensoredCodeCommandSpec): string {
  return spec.args ? `/${spec.name} ${spec.args}` : `/${spec.name}`;
}

export function insertTextFor(spec: UncensoredCodeCommandSpec): string {
  return spec.takesArgs ? `/${spec.name} ` : `/${spec.name}`;
}

export function groupCommands(commands: UncensoredCodeCommandSpec[]): GuiCommandGroup[] {
  const groups: GuiCommandGroup[] = [];
  for (const category of GUI_COMMAND_CATEGORIES) {
    const matched = commands.filter((spec) => spec.category === category.id);
    if (matched.length > 0) groups.push({ category, commands: matched });
  }
  return groups;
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
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i++) {
    const current = [i];
    for (let j = 1; j <= right.length; j++) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }
  return previous[right.length];
}

function nearestCommandName(spec: UncensoredCodeCommandSpec, needle: string): number {
  let best = Number.POSITIVE_INFINITY;
  for (const name of [spec.name, ...spec.aliases]) {
    if (Math.abs(name.length - needle.length) > 2) continue;
    best = Math.min(best, editDistance(needle, name));
  }
  return best;
}

export function commandMatchScore(spec: UncensoredCodeCommandSpec, query: string): number {
  const needle = query.trim().toLowerCase().replace(/^\//, "");
  if (!needle) return 0;
  if (spec.name === needle) return 100;
  if (spec.aliases.includes(needle)) return 90;
  if (spec.name.startsWith(needle)) return 80;
  if (spec.aliases.some((alias) => alias.startsWith(needle))) return 70;
  if (spec.name.includes(needle)) return 60;
  if (spec.aliases.some((alias) => alias.includes(needle))) return 50;
  if (needle.length >= 4 && isSubsequence(needle, spec.name)) return 45;
  if (needle.length >= 4 && spec.aliases.some((alias) => isSubsequence(needle, alias))) return 42;
  if (spec.summary.toLowerCase().includes(needle)) return 30;
  if (spec.category.includes(needle) || commandCategory(spec.category).label.toLowerCase().includes(needle)) return 10;
  return -1;
}

export function matchCommandsForQuery(commands: UncensoredCodeCommandSpec[], query: string): UncensoredCodeCommandSpec[] {
  const needle = query.trim().toLowerCase().replace(/^\//, "");
  if (!needle) return commands;
  const scored = commands.map((spec, index) => ({ spec, index, score: commandMatchScore(spec, query) }));
  const ranked = (entries: typeof scored) => entries.sort((left, right) => right.score - left.score || left.index - right.index).map((entry) => entry.spec);
  const primary = scored.filter((entry) => entry.score >= 70);
  if (primary.length > 0) return ranked(primary);
  const loose = scored.filter((entry) => entry.score >= 30);
  if (loose.length > 0) return ranked(loose);
  const limit = needle.length <= 4 ? 1 : 2;
  const guesses = commands
    .map((spec, index) => ({ spec, index, distance: nearestCommandName(spec, needle) }))
    .filter((entry) => entry.distance <= limit)
    .sort((left, right) => left.distance - right.distance || left.index - right.index)
    .slice(0, 4)
    .map((entry) => entry.spec);
  return guesses;
}

export function matchCommandTokens(spec: UncensoredCodeCommandSpec, query: string): boolean {
  return commandMatchScore(spec, query) >= 0;
}

export function sortCommandsForQuery(commands: UncensoredCodeCommandSpec[], query: string): UncensoredCodeCommandSpec[] {
  if (!query.trim()) return commands;
  return [...commands].sort((a, b) => commandMatchScore(b, query) - commandMatchScore(a, query));
}
