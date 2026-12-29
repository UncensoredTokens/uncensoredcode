import type { SwarmWorkerStatus } from "@uncensoredcode/protocol";
import type { TuiTheme } from "./theme.ts";

export type MascotMood =
  | "idle"
  | "thinking"
  | "tool"
  | "planning"
  | "compacting"
  | "waiting"
  | "swarming"
  | "success"
  | "error";

export const MASCOT_WIDTH = 7;
export const MASCOT_HEIGHT = 3;

export const MASCOT_FRAMES: Record<MascotMood, string[][]> = {
  idle: [
    ["  ∩∩   ", " (••)  ", " (‿‿)  "],
    ["  ∩∩   ", " (-_-) ", " (‿‿)  "],
  ],
  thinking: [
    ["  ∩∩  ·", " (•_•) ", " (‿‿)  "],
    ["  ∩∩ ··", " (•_•) ", " (‿ )  "],
    ["  ∩∩···", " (•o•) ", " (‿‿)  "],
  ],
  tool: [
    ["  ∩∩   ", " (••)╱ ", " (‿‿)  "],
    ["  ∩∩   ", " (••)= ", " (‿‿)  "],
    ["  ∩∩   ", " (••)╲ ", " (‿‿)  "],
  ],
  planning: [
    ["  ∩∩   ", " (••)> ", " [==]  "],
    ["  ∩∩   ", " (•_•)>", " [==]  "],
    ["  ∩∩   ", " (••)> ", " [≡≡]  "],
  ],
  compacting: [
    ["  ∩∩   ", " (••)  ", " [≡≡]  "],
    ["  ∩∩   ", " (••)⌄ ", " [≡≡≡] "],
    ["   ∩   ", " (--)> ", " [≡≡≡≡]"],
  ],
  waiting: [
    ["  ∩∩  ?", " (•_•) ", " (‿‿)  "],
    ["  ∩∩   ", " (•_•) ", " (‿ )  "],
  ],
  swarming: [
    ["  ∩∩   ", "<(••)> ", " (‿‿)  "],
    ["  ∩∩   ", " (••)  ", "<(‿‿)> "],
    ["  ∩∩   ", "<(••)> ", " (‿‿)  "],
  ],
  success: [
    ["  ∩∩  *", " (^‿^) ", " (‿‿)  "],
    ["  ∩∩ * ", " (^‿^) ", " (‿‿)  "],
  ],
  error: [
    ["  ∩∩   ", " (x_x) ", " (~~)  "],
    ["  ∩∩   ", " (>_<) ", " (~~)  "],
  ],
};

export const MASCOT_LABELS: Record<MascotMood, string> = {
  idle: "ready",
  thinking: "thinking",
  tool: "working",
  planning: "planning",
  compacting: "compacting",
  waiting: "waiting for you",
  swarming: "swarming",
  success: "done",
  error: "error",
};

export function getMascotFrame(mood: MascotMood, frameIndex: number, still = false): string[] {
  const frames = MASCOT_FRAMES[mood] ?? MASCOT_FRAMES.idle;
  if (still) return frames[0];
  const safe = Number.isFinite(frameIndex) ? Math.floor(frameIndex) : 0;
  const index = ((safe % frames.length) + frames.length) % frames.length;
  return frames[index];
}

export function mascotFrameDelay(mood: MascotMood, tick: number): number {
  switch (mood) {
    case "thinking":
    case "tool":
    case "planning":
    case "compacting":
    case "swarming":
      return 170;
    case "waiting":
      return 520;
    case "success":
    case "error":
      return 240;
    case "idle":
      return tick % 2 === 0 ? 2600 : 190;
  }
}

export function mascotAccent(mood: MascotMood, colors: TuiTheme): string | undefined {
  switch (mood) {
    case "success":
      return colors.leaf;
    case "error":
      return colors.red;
    case "waiting":
      return colors.goldBright;
    case "idle":
      return colors.gold;
    default:
      return colors.gold;
  }
}

export const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export function spinnerFrame(tick: number, still = false): string {
  if (still) return SPINNER_FRAMES[0];
  const index = ((Math.floor(tick) % SPINNER_FRAMES.length) + SPINNER_FRAMES.length) % SPINNER_FRAMES.length;
  return SPINNER_FRAMES[index];
}

export function workerFace(status: SwarmWorkerStatus): string {
  switch (status) {
    case "queued":
      return "(-_-)";
    case "running":
      return "(•_•)";
    case "done":
      return "(^‿^)";
    case "failed":
      return "(x_x)";
    case "conflict":
      return "(>_<)";
    case "cancelled":
      return "(u_u)";
    case "blocked":
      return "(o_o)";
  }
}

export function workerSymbol(status: SwarmWorkerStatus, tick = 0, still = false): string {
  switch (status) {
    case "queued":
      return "○";
    case "running":
      return spinnerFrame(tick, still);
    case "done":
      return "●";
    case "failed":
      return "✗";
    case "conflict":
      return "!";
    case "cancelled":
      return "×";
    case "blocked":
      return "⊘";
  }
}

type WorkerTone = "leaf" | "red" | "gold" | "textFaint" | "textDim";

export function workerTone(status: SwarmWorkerStatus): WorkerTone {
  switch (status) {
    case "done":
      return "leaf";
    case "failed":
    case "blocked":
      return "red";
    case "running":
    case "conflict":
      return "gold";
    case "cancelled":
      return "textFaint";
    case "queued":
      return "textDim";
  }
}

export function workerColor(status: SwarmWorkerStatus, colors: TuiTheme): string | undefined {
  return colors[workerTone(status)];
}

export const TASK_GLYPHS: Record<string, string> = {
  pending: "○",
  in_progress: "◐",
  done: "●",
  blocked: "!",
  cancelled: "×",
};

export function taskGlyph(status: string): string {
  return TASK_GLYPHS[status] ?? "○";
}

export function taskColor(status: string, colors: TuiTheme): string | undefined {
  switch (status) {
    case "done":
      return colors.leaf;
    case "in_progress":
      return colors.gold;
    case "blocked":
      return colors.red;
    case "cancelled":
      return colors.textFaint;
    default:
      return colors.textDim;
  }
}

export function grainBar(fraction: number, width = 10): string {
  const safe = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
  const filled = Math.round(safe * width);
  return `${"█".repeat(filled)}${"░".repeat(Math.max(0, width - filled))}`;
}

export function clampFraction(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function moodFromRunState(input: {
  running: boolean;
  waitingApproval: boolean;

  streaming: boolean;
  reasoning: boolean;
  activeTools: number;
  compacting: boolean;
  swarming: boolean;
  planMode: boolean;
  lastOutcome?: "success" | "error";
  modalOpen?: boolean;
}): MascotMood {
  if (input.waitingApproval) return "waiting";
  if (input.compacting) return "compacting";
  if (input.swarming) return "swarming";
  if (input.running) {
    if (input.activeTools > 0) return "tool";
    if (input.streaming || input.reasoning) return "thinking";
    if (input.planMode) return "planning";
    return "thinking";
  }
  if (input.modalOpen) return "idle";
  if (input.lastOutcome === "error") return "error";
  if (input.lastOutcome === "success") return "success";
  return "idle";
}
