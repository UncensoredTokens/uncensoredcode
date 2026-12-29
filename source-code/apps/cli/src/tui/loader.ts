export type LoaderStyleId = "orbit" | "grain" | "crank" | "granary" | "kaomoji" | "sparkle" | "wave" | "blueprint";

export interface LoaderStyle {
  id: LoaderStyleId;
  frames: string[];
  intervalMs: number;
}

export interface LoaderPersona {
  id: string;
  name: string;
  verb: string;
  color: string;
  style: LoaderStyleId;
}

export type LoaderPhase = "thinking" | "planning" | "tool" | "compacting" | "swarming";

export interface LoaderSelection {
  persona: LoaderPersona;
  phase: LoaderPhase;
  context: string;
}

export interface LoaderSeedInput {
  sessionId: string;
  runId?: string;
  phase: LoaderPhase;
  toolCallId?: string;
}

export interface LoaderSelectOptions {
  turn?: number;
  avoidId?: string;
}

export interface LoaderParts {
  frame: string;
  name: string;
  verb: string;
  context: string;
  text: string;
}

export const LOADER_STYLES: Record<LoaderStyleId, LoaderStyle> = {
  orbit: {
    id: "orbit",
    frames: ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"],
    intervalMs: 100,
  },
  grain: {
    id: "grain",
    frames: [" · ", " • ", " ● ", " • "],
    intervalMs: 150,
  },
  crank: {
    id: "crank",
    frames: ["◐", "◓", "◑", "◒"],
    intervalMs: 160,
  },
  granary: {
    id: "granary",
    frames: ["▁▁▁▁", "▂▂▂▁", "▃▃▃▂", "▄▄▄▃", "▅▅▅▄", "▆▆▆▅", "▇▇▇▆", "████"],
    intervalMs: 180,
  },
  kaomoji: {
    id: "kaomoji",
    frames: ["(•‿•)", "(•ᴗ•)", "(◕‿◕)", "(•◡•)"],
    intervalMs: 200,
  },
  sparkle: {
    id: "sparkle",
    frames: ["  ✧  ", " ✦✧✦ ", "✧✦✶✦✧", " ✦✧✦ ", "  ✧  "],
    intervalMs: 140,
  },
  wave: {
    id: "wave",
    frames: ["▁▂▃", "▂▃▄", "▃▄▅", "▄▅▆", "▅▆▇", "▆▇█", "▇█▇", "█▇▆", "▇▆▅", "▆▅▄", "▅▄▃", "▄▃▂", "▃▂▁"],
    intervalMs: 110,
  },
  blueprint: {
    id: "blueprint",
    frames: ["┌··", "┌─·", "┌──", "├──", "└──", "·──"],
    intervalMs: 160,
  },
};

export const LOADER_STYLE_LIST: LoaderStyle[] = Object.values(LOADER_STYLES);

export const LOADER_PERSONAS: LoaderPersona[] = [
  { id: "bluebell", name: "Bluebell", verb: "is hoisting grain", color: "#5570D2", style: "orbit" },
  { id: "mochi", name: "Mochi", verb: "is stacking blocks", color: "#F2A27E", style: "crank" },
  { id: "pip", name: "Pip", verb: "is filling the granary", color: "#3B57C6", style: "granary" },
  { id: "sprout", name: "Sprout", verb: "is sorting seeds", color: "#7DD3C7", style: "grain" },
  { id: "grainne", name: "Grainne", verb: "is sweeping chaff", color: "#E8BF6A", style: "wave" },
  { id: "biscuit", name: "Biscuit", verb: "is packing the crate", color: "#E79AC2", style: "kaomoji" },
  { id: "pebble", name: "Pebble", verb: "is tracing blueprints", color: "#9DB2F7", style: "blueprint" },
  { id: "tofu", name: "Tofu", verb: "is stirring the pot", color: "#B6A2F5", style: "sparkle" },
  { id: "noodle", name: "Noodle", verb: "is turning the crank", color: "#EF8B8B", style: "crank" },
  { id: "marlow", name: "Marlow", verb: "is reading the manual", color: "#6FC7E8", style: "kaomoji" },
  { id: "clover", name: "Clover", verb: "is sowing seeds", color: "#7C93F0", style: "grain" },
  { id: "button", name: "Button", verb: "is polishing buttons", color: "#F6C96B", style: "sparkle" },
];

function cellLength(text: string): number {
  return Array.from(text).length;
}

function clipText(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  if (max <= 1) return chars.slice(0, Math.max(0, max)).join("");
  return `${chars.slice(0, max - 1).join("")}…`;
}

export function loaderSeed(input: LoaderSeedInput): string {
  return `${input.sessionId}:${input.runId ?? ""}:${input.phase}:${input.toolCallId ?? ""}`;
}

export function hashLoaderSeed(seed: string): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index++) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function selectLoaderPersona(seed: string, options: LoaderSelectOptions = {}): LoaderPersona {
  const total = LOADER_PERSONAS.length;
  const turn = Number.isFinite(options.turn) ? Math.floor(options.turn as number) : 0;
  let index = hashLoaderSeed(`${seed}:${turn}`) % total;
  if (options.avoidId && total > 1 && LOADER_PERSONAS[index].id === options.avoidId) {
    const offset = 1 + (hashLoaderSeed(`${seed}:shift:${turn}`) % (total - 1));
    index = (index + offset) % total;
  }
  return LOADER_PERSONAS[index];
}

export function pickLoaderPersona(input: LoaderSeedInput & LoaderSelectOptions): LoaderPersona {
  return selectLoaderPersona(loaderSeed(input), { turn: input.turn, avoidId: input.avoidId });
}

export function loaderStyle(persona: LoaderPersona): LoaderStyle {
  return LOADER_STYLES[persona.style] ?? LOADER_STYLE_LIST[0];
}

export function loaderInterval(persona: LoaderPersona): number {
  return loaderStyle(persona).intervalMs;
}

export function loaderFrame(persona: LoaderPersona, tick: number, still = false): string {
  const frames = loaderStyle(persona).frames;
  if (still) return frames[0];
  const safe = Number.isFinite(tick) ? Math.floor(tick) : 0;
  const index = ((safe % frames.length) + frames.length) % frames.length;
  return frames[index];
}

export function loaderStill(reduced: boolean, isTTY: boolean | undefined): boolean {
  return reduced || isTTY !== true;
}

export function loaderColor(persona: LoaderPersona, colorEnabled: boolean): string | undefined {
  return colorEnabled ? persona.color : undefined;
}

export function loaderParts(
  persona: LoaderPersona,
  context: string,
  tick: number,
  still = false,
  maxWidth = Number.POSITIVE_INFINITY,
): LoaderParts {
  const frame = loaderFrame(persona, tick, still);
  const cleanContext = context.replace(/\s+/g, " ").trim();
  const fullName = persona.name;
  const fullVerb = persona.verb;
  const suffix = cleanContext ? ` · ${cleanContext}` : "";
  const full = `${frame} ${fullName} ${fullVerb}${suffix}`;
  const limit = Number.isFinite(maxWidth) ? Math.max(1, Math.floor(maxWidth)) : Number.POSITIVE_INFINITY;
  if (cellLength(full) <= limit) {
    return { frame, name: fullName, verb: fullVerb, context: cleanContext, text: full };
  }
  const prefix = `${frame} `;
  if (limit <= cellLength(prefix)) {
    const glyph = clipText(frame, limit);
    return { frame: glyph, name: "", verb: "", context: "", text: glyph };
  }
  const core = `${prefix}${fullName} ${fullVerb}`;
  if (cellLength(core) <= limit) {
    const room = limit - cellLength(core) - 3;
    if (cleanContext && room >= 2) {
      const clipped = clipText(cleanContext, room);
      return { frame, name: fullName, verb: fullVerb, context: clipped, text: `${core} · ${clipped}` };
    }
    return { frame, name: fullName, verb: fullVerb, context: "", text: core };
  }
  const bodyRoom = limit - cellLength(prefix);
  const body = clipText(`${fullName} ${fullVerb}`, bodyRoom);
  return {
    frame,
    name: body,
    verb: "",
    context: "",
    text: `${prefix}${body}`,
  };
}
