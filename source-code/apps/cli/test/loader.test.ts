import { describe, expect, test } from "bun:test";
import {
  LOADER_PERSONAS,
  LOADER_STYLES,
  LOADER_STYLE_LIST,
  hashLoaderSeed,
  loaderColor,
  loaderFrame,
  loaderInterval,
  loaderParts,
  loaderSeed,
  loaderStill,
  loaderStyle,
  pickLoaderPersona,
  selectLoaderPersona,
  type LoaderPhase,
} from "../src/tui/loader.ts";

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

const REQUIRED_COLORS = [
  "#3B57C6",
  "#5570D2",
  "#7C93F0",
  "#9DB2F7",
  "#7DD3C7",
  "#F2A27E",
  "#E79AC2",
  "#E8BF6A",
  "#B6A2F5",
  "#EF8B8B",
  "#6FC7E8",
];

function cellWidth(text: string): number {
  return Array.from(text).length;
}

describe("loader catalog", () => {
  test("has a varied roster of personas with valid colors, verbs and styles", () => {
    expect(LOADER_PERSONAS.length).toBeGreaterThanOrEqual(10);
    expect(new Set(LOADER_PERSONAS.map((persona) => persona.id)).size).toBe(LOADER_PERSONAS.length);
    expect(new Set(LOADER_PERSONAS.map((persona) => persona.name)).size).toBe(LOADER_PERSONAS.length);
    for (const persona of LOADER_PERSONAS) {
      expect(persona.id.length).toBeGreaterThan(0);
      expect(persona.name.length).toBeGreaterThan(0);
      expect(persona.verb.startsWith("is ")).toBe(true);
      expect(persona.verb.length).toBeGreaterThan(4);
      expect(persona.color).toMatch(HEX_COLOR);
      expect(LOADER_STYLES[persona.style]).toBeDefined();
    }
    const colors = new Set(LOADER_PERSONAS.map((persona) => persona.color.toUpperCase()));
    expect(colors.size).toBeGreaterThanOrEqual(10);
    for (const color of REQUIRED_COLORS) {
      expect(colors.has(color)).toBe(true);
    }
    const usedStyles = new Set(LOADER_PERSONAS.map((persona) => persona.style));
    expect(usedStyles.size).toBeGreaterThanOrEqual(6);
    expect(LOADER_STYLE_LIST.length).toBeGreaterThanOrEqual(6);
  });

  test("every animation style has stable-width frames and a smooth interval", () => {
    const styleIds = new Set<string>();
    for (const persona of LOADER_PERSONAS) {
      const style = loaderStyle(persona);
      styleIds.add(style.id);
      expect(style).toBe(LOADER_STYLES[persona.style]);
      expect(style.frames.length).toBeGreaterThan(1);
      expect(style.intervalMs).toBeGreaterThanOrEqual(100);
      expect(style.intervalMs).toBeLessThanOrEqual(200);
      const width = cellWidth(style.frames[0]);
      expect(width).toBeGreaterThan(0);
      for (const frame of style.frames) {
        expect(frame.length).toBeGreaterThan(0);
        expect(frame.trim().length).toBeGreaterThan(0);
        expect(frame).not.toContain("\n");
        expect(frame).not.toContain("\u001b");
        expect(cellWidth(frame)).toBe(width);
      }
    }
    expect(styleIds.size).toBeGreaterThanOrEqual(6);
  });

  test("selection is deterministic for the same seed and varies across seeds", () => {
    const first = pickLoaderPersona({ sessionId: "sess-1", runId: "run-1", phase: "thinking" });
    const again = pickLoaderPersona({ sessionId: "sess-1", runId: "run-1", phase: "thinking" });
    expect(again.id).toBe(first.id);
    expect(selectLoaderPersona(loaderSeed({ sessionId: "sess-1", runId: "run-1", phase: "thinking" }))).toBe(first);

    const picked = [];
    for (let index = 0; index < 24; index++) {
      picked.push(pickLoaderPersona({ sessionId: `sess-${index}`, runId: `run-${index}`, phase: "thinking" }));
    }
    expect(new Set(picked.map((persona) => persona.name)).size).toBeGreaterThanOrEqual(6);
    expect(new Set(picked.map((persona) => persona.color)).size).toBeGreaterThanOrEqual(6);
    expect(new Set(picked.map((persona) => persona.style)).size).toBeGreaterThanOrEqual(5);

    const turns = new Set<string>();
    for (let turn = 0; turn < 12; turn++) {
      turns.add(pickLoaderPersona({ sessionId: "sess-1", runId: "run-1", phase: "thinking", turn }).id);
    }
    expect(turns.size).toBeGreaterThanOrEqual(4);
    expect(hashLoaderSeed("sess-1:run-1:thinking:")).toBe(hashLoaderSeed("sess-1:run-1:thinking:"));
    expect(hashLoaderSeed("sess-1:run-1:thinking:")).not.toBe(hashLoaderSeed("sess-2:run-1:thinking:"));
  });

  test("never immediately repeats a persona across phases, tools and requests", () => {
    const phases: Array<{ phase: LoaderPhase; toolCallId?: string }> = [
      { phase: "thinking" },
      { phase: "planning" },
      { phase: "tool", toolCallId: "call-1" },
      { phase: "tool", toolCallId: "call-2" },
      { phase: "compacting" },
      { phase: "swarming" },
    ];
    const run = () => {
      const picked: string[] = [];
      let lastId: string | undefined;
      for (let turn = 1; turn <= 12; turn++) {
        const steps = turn % 2 === 0 ? [phases[0], phases[1]] : [phases[0], phases[2], phases[3], phases[4], phases[5]];
        for (const step of steps) {
          const persona = pickLoaderPersona({
            sessionId: "sess-1",
            runId: `run-${turn}`,
            phase: step.phase,
            toolCallId: step.toolCallId,
            avoidId: lastId,
          });
          if (lastId !== undefined) expect(persona.id).not.toBe(lastId);
          picked.push(persona.id);
          lastId = persona.id;
        }
      }
      return picked;
    };
    const first = run();
    expect(first).toEqual(run());
    expect(new Set(first).size).toBeGreaterThanOrEqual(8);
  });

  test("avoidId shifts deterministically when the hash lands on the previous persona", () => {
    const seed = loaderSeed({ sessionId: "sess-9", runId: "run-3", phase: "tool", toolCallId: "call-7" });
    for (const persona of LOADER_PERSONAS) {
      const next = selectLoaderPersona(seed, { avoidId: persona.id });
      expect(next.id).not.toBe(persona.id);
      expect(selectLoaderPersona(seed, { avoidId: persona.id }).id).toBe(next.id);
    }
  });
});

describe("loader rendering", () => {
  test("animates frames, wraps deterministically and freezes on frame zero", () => {
    for (const persona of LOADER_PERSONAS) {
      const frames = loaderStyle(persona).frames;
      expect(loaderFrame(persona, 0)).toBe(frames[0]);
      expect(loaderFrame(persona, 1)).toBe(frames[1]);
      expect(loaderFrame(persona, frames.length)).toBe(frames[0]);
      expect(loaderFrame(persona, -1)).toBe(frames[frames.length - 1]);
      expect(loaderFrame(persona, 0)).not.toBe(loaderFrame(persona, 1));
      expect(loaderFrame(persona, 7, true)).toBe(frames[0]);
      expect(loaderFrame(persona, Number.NaN)).toBe(frames[0]);
      expect(loaderInterval(persona)).toBe(loaderStyle(persona).intervalMs);
    }
  });

  test("freezes for reduced motion and non-TTY output, and omits color when disabled", () => {
    expect(loaderStill(true, true)).toBe(true);
    expect(loaderStill(true, false)).toBe(true);
    expect(loaderStill(false, false)).toBe(true);
    expect(loaderStill(false, undefined)).toBe(true);
    expect(loaderStill(false, true)).toBe(false);
    for (const persona of LOADER_PERSONAS) {
      expect(loaderColor(persona, true)).toBe(persona.color);
      expect(loaderColor(persona, false)).toBeUndefined();
    }
  });

  test("formats cute persona lines with state context", () => {
    const bluebell = LOADER_PERSONAS.find((persona) => persona.name === "Bluebell")!;
    const mochi = LOADER_PERSONAS.find((persona) => persona.name === "Mochi")!;
    const pip = LOADER_PERSONAS.find((persona) => persona.name === "Pip")!;
    expect(loaderParts(bluebell, "thinking", 0, true)).toMatchObject({
      frame: "⠋",
      name: "Bluebell",
      verb: "is hoisting grain",
      context: "thinking",
      text: "⠋ Bluebell is hoisting grain · thinking",
    });
    expect(loaderParts(mochi, "write", 0, true).text).toBe("◐ Mochi is stacking blocks · write");
    expect(loaderParts(pip, "thinking", 0, true).text).toBe("▁▁▁▁ Pip is filling the granary · thinking");
    expect(loaderParts(pip, "thinking", 4, false).text).toBe("▅▅▅▄ Pip is filling the granary · thinking");
    expect(loaderParts(pip, "", 0, true).text).toBe("▁▁▁▁ Pip is filling the granary");
  });

  test("truncates safely at narrow widths", () => {
    const persona = LOADER_PERSONAS.find((entry) => entry.name === "Bluebell")!;
    for (const width of [1, 2, 3, 4, 8, 12, 20, 28, 30, 36, 44, 80]) {
      const parts = loaderParts(persona, "compacting", 0, true, width);
      expect(cellWidth(parts.text)).toBeLessThanOrEqual(width);
      expect(parts.text.length).toBeGreaterThan(0);
      expect(parts.text).not.toContain("\n");
      expect(parts.text).not.toContain("\u001b");
      expect(parts.text).toBe(`${parts.frame}${parts.name ? ` ${parts.name}` : ""}${parts.verb ? ` ${parts.verb}` : ""}${parts.context ? ` · ${parts.context}` : ""}`.trimEnd());
    }
    const wide = loaderParts(persona, "compacting", 0, true, 80);
    expect(wide.text).toBe("⠋ Bluebell is hoisting grain · compacting");
    const medium = loaderParts(persona, "compacting", 0, true, 24);
    expect(medium.text).toContain("Bluebell");
    expect(cellWidth(medium.text)).toBeLessThanOrEqual(24);
    const coreOnly = loaderParts(persona, "compacting", 0, true, 29);
    expect(coreOnly.text).toBe("⠋ Bluebell is hoisting grain");
    expect(coreOnly.context).toBe("");
    const tiny = loaderParts(persona, "compacting", 0, true, 1);
    expect(tiny.text).toBe("⠋");
  });
});
