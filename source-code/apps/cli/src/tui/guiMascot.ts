import { clampFraction, type MascotMood } from "./mascot.ts";

export type MascotTone = "blue" | "amber";

export interface MascotCell {
  ch: string;
  fg?: string;
  bg?: string;
}

export interface MascotPalette {
  ink: string;
  primary: string;
  bright: string;
  soft: string;
  ice: string;
  iceLight: string;
  blush: string;
  shine: string;
  sweat: string;
  mouthFill: string;
  shadow: string;
}

const BLUE_PALETTE: MascotPalette = {
  ink: "#1E2A5E",
  primary: "#3B57C6",
  bright: "#5570D2",
  soft: "#9DB2F7",
  ice: "#C7D2FE",
  iceLight: "#EEF2FF",
  blush: "#8EA2F2",
  shine: "#FFFFFF",
  sweat: "#E07070",
  mouthFill: "#283569",
  shadow: "#2A3142",
};

const AMBER_PALETTE: MascotPalette = {
  ink: "#4A3408",
  primary: "#B8861A",
  bright: "#E5B84B",
  soft: "#F5D67A",
  ice: "#FEF3C7",
  iceLight: "#FFFBEB",
  blush: "#F2C96B",
  shine: "#FFFFFF",
  sweat: "#E07070",
  mouthFill: "#6B4A0A",
  shadow: "#3B3322",
};

export const GUI_MASCOT_WIDTH = 14;
export const GUI_MASCOT_HEIGHT = 14; // 7 terminal rows using half-blocks

function paletteForTone(tone: MascotTone): MascotPalette {
  return tone === "amber" ? AMBER_PALETTE : BLUE_PALETTE;
}

export function compactMascotBadge(mood: MascotMood, tick: number, still = false): string {
  const step = still ? 0 : Math.floor(Math.max(0, tick));
  switch (mood) {
    case "thinking":
      return step % 2 === 0 ? "🌱(•_•)" : "🌱(•o•)";
    case "tool":
      return step % 2 === 0 ? "✦(••)╱" : "✧(••)╲";
    case "planning":
      return step % 2 === 0 ? "◈(••)>" : "◇(•_•)>";
    case "compacting":
      return step % 2 === 0 ? "⟳(••)" : "⟳(--)";
    case "waiting":
      return step % 2 === 0 ? "?(•_•)" : " (•_•)";
    case "swarming":
      return step % 2 === 0 ? "·(••)·" : "✦(••)✦";
    case "success":
      return step % 2 === 0 ? "✿(^‿^)" : "✦(^‿^)";
    case "error":
      return step % 2 === 0 ? "(x_x)!" : "(>_<)!";
    case "idle":
    default:
      return step % 2 === 1 ? "∩(-_-)∩" : "∩(••)∩";
  }
}

/**
 * Renders the UncensoredCode GUI grain-silo mascot (from apps/desktop/src/components/Mascot.tsx)
 * into a 14×7 grid of half-block terminal cells with truecolor fg/bg pixels, live waving grain
 * occupancy inside its belly, swaying sprout / success flower bloom, blinking, and mood props.
 */
export function buildGuiMascotGrid(input: {
  mood: MascotMood;
  tick: number;
  grain?: number;
  tone?: MascotTone;
  still?: boolean;
  darkBg?: boolean;
}): MascotCell[][] {
  const { mood, grain = 0.35, still = false, darkBg = true } = input;
  const tone: MascotTone = input.tone ?? (mood === "planning" ? "amber" : "blue");
  const p = paletteForTone(tone);
  const frame = still ? 0 : Math.floor(Math.max(0, input.tick));
  const level = clampFraction(grain);

  const W = GUI_MASCOT_WIDTH;
  const H = GUI_MASCOT_HEIGHT;
  const px: Array<Array<string | undefined>> = Array.from({ length: H }, () => Array<string | undefined>(W).fill(undefined));

  const set = (x: number, y: number, color: string | undefined) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || xi >= W || yi < 0 || yi >= H) return;
    px[yi][xi] = color;
  };

  // Gentle vertical bob (1px up on active frames)
  const bob =
    still
      ? 0
      : mood === "swarming" || mood === "tool" || mood === "success"
        ? frame % 2 === 0
          ? 0
          : -1
        : mood === "idle"
          ? 0
          : 0;

  // Shadow at bottom row (stays grounded when body bobs)
  const shadowColor = darkBg ? p.shadow : "#CBD2E0";
  for (let x = 4; x <= 9; x++) set(x, 13, shadowColor);

  const by = bob; // vertical offset for body/cap/sprout

  // --- Sprout (or flower bloom on success!) ---
  const sway = !still && (mood === "thinking" || mood === "tool" || mood === "planning" || mood === "swarming") ? (frame % 2 === 0 ? 0 : 1) : 0;
  if (mood === "success") {
    // 5-petal bloom on top
    set(6, 0 + by, p.ice);
    set(7, 0 + by, p.bright);
    set(5, 1 + by, p.ice);
    set(6, 1 + by, p.bright);
    set(7, 1 + by, p.soft);
    set(8, 1 + by, p.ice);
    set(6, 2 + by, p.ink);
    set(7, 2 + by, p.primary);
  } else {
    // Two-leaf sprout matching GUI <g className="m-sprout">
    set(4 + sway, 1 + by, p.bright);
    set(5 + sway, 1 + by, p.bright);
    set(8 + sway, 0 + by, p.soft);
    set(9 + sway, 0 + by, p.soft);
    set(8 + sway, 1 + by, p.soft);
    set(6, 1 + by, p.ink);
    set(7, 1 + by, p.bright);
    set(6, 2 + by, p.ink);
    set(7, 2 + by, p.bright);
  }

  // --- Dome cap (rows 2..4) ---
  for (let x = 4; x <= 9; x++) set(x, 2 + by, p.ink);
  for (let x = 3; x <= 10; x++) {
    if (x === 3 || x === 10) set(x, 3 + by, p.ink);
    else if (x === 4) set(x, 3 + by, p.ice); // specular dome highlight
    else set(x, 3 + by, p.bright);
  }
  // Cap brim bar (row 4)
  for (let x = 2; x <= 11; x++) {
    if (x === 2 || x === 11) set(x, 4 + by, p.ink);
    else set(x, 4 + by, p.primary);
  }

  // Planning beacon glow on cap center
  if (mood === "planning") {
    const glow = !still && frame % 2 === 1 ? p.iceLight : p.soft;
    set(6, 3 + by, glow);
    set(7, 3 + by, p.iceLight);
  }

  // --- Silo body (rows 5..11, cols 3..10) ---
  const grainTopRow = 11 - Math.round(level * 4.5); // rises from row 11 up to row 6/7
  const waveShift = still ? 0 : frame;
  const scanRow = mood === "tool" && !still ? 6 + (frame % 5) : -1;

  for (let y = 5; y <= 11; y++) {
    for (let x = 3; x <= 10; x++) {
      const isSideBorder = x === 3 || x === 10;
      const isBottomBorder = y === 11 && (x === 3 || x === 4 || x === 9 || x === 10);
      if (isSideBorder || (y === 11 && x >= 4 && x <= 9 && (x === 4 || x === 9))) {
        set(x, y + by, p.ink);
        continue;
      }
      if (isBottomBorder) continue;
      // Inner glass fill
      const waveOffset = (x + waveShift) % 3 === 0 ? 0 : 1;
      const filledByGrain = level > 0.02 && y >= grainTopRow + (y === 11 ? 0 : waveOffset === 0 ? 0 : 0);
      if (y === 11) {
        set(x, y + by, filledByGrain ? p.primary : p.ink);
      } else if (mood === "compacting" && y >= 8) {
        const swirl = (x + y + waveShift) % 2 === 0;
        set(x, y + by, swirl ? p.iceLight : p.bright);
      } else if (filledByGrain && y >= 8) {
        const isSurface = y === grainTopRow;
        const isKernel = (x * 7 + y * 3 + (mood === "idle" ? 0 : waveShift)) % 9 === 0;
        if (isKernel) set(x, y + by, p.iceLight);
        else if (isSurface) set(x, y + by, p.soft);
        else if (y >= 10) set(x, y + by, p.primary);
        else set(x, y + by, p.bright);
      } else if (x === 4 && y <= 9) {
        set(x, y + by, p.shine); // cute glass shine stripe from GUI
      } else {
        set(x, y + by, p.iceLight);
      }

      // Tool scan shimmer
      if (y === scanRow && x >= 4 && x <= 9) {
        set(x, y + by, p.ice);
      }
    }
  }

  // --- Feet (row 12) ---
  set(4, 12 + by, p.ink);
  set(5, 12 + by, p.iceLight);
  set(8, 12 + by, p.iceLight);
  set(9, 12 + by, p.ink);

  // --- Arms (cols 2 & 11) ---
  const armsUp = mood === "success" || mood === "swarming" || (mood === "tool" && frame % 2 === 0);
  if (armsUp) {
    set(2, 6 + by, p.ink);
    set(1, 6 + by, p.iceLight);
    set(11, 6 + by, p.ink);
    set(12, 6 + by, p.iceLight);
  } else {
    set(2, 8 + by, p.ink);
    set(11, 8 + by, p.ink);
  }

  // --- Face (eyes, blush cheeks, mouth) ---
  const blink = mood === "idle" && !still && frame % 2 === 1;
  const eyeShift = mood === "thinking" && !still ? (frame % 3 === 1 ? 1 : frame % 3 === 2 ? -1 : 0) : 0;

  // Blush cheeks
  set(4, 8 + by, p.blush);
  set(9, 8 + by, p.blush);

  // Eyes
  if (blink) {
    set(5, 7 + by, p.ink);
    set(8, 7 + by, p.ink);
  } else if (mood === "success") {
    // Happy curved ^ eyes
    set(5, 6 + by, p.ink);
    set(8, 6 + by, p.ink);
    set(4, 7 + by, p.ink);
    set(9, 7 + by, p.ink);
  } else if (mood === "error") {
    // Worried eyes
    set(5, 6 + by, p.ink);
    set(8, 6 + by, p.ink);
    set(5, 7 + by, p.ink);
    set(8, 7 + by, p.ink);
  } else {
    // Classic bright GUI eyes
    set(5 + (eyeShift > 0 ? 0 : 0), 7 + by, p.ink);
    set(8 + (eyeShift < 0 ? 0 : 0), 7 + by, p.ink);
    set(5, 6 + by, p.ink);
    set(8, 6 + by, p.ink);
    // Tiny eye glint on dark iris
    if (mood === "thinking" || mood === "waiting") {
      set(5, 6 + by, p.soft);
      set(8, 6 + by, p.soft);
    }
  }

  // Mouth
  if (mood === "thinking") {
    set(6, 9 + by, p.ink);
    set(7, 9 + by, p.ink);
  } else if (mood === "error") {
    set(6, 9 + by, p.ink);
    set(7, 9 + by, p.ink);
    set(5, 10 + by, p.ink);
    set(8, 10 + by, p.ink);
  } else if (mood === "success") {
    set(6, 9 + by, p.mouthFill);
    set(7, 9 + by, p.mouthFill);
  } else {
    set(6, 9 + by, p.ink);
    set(7, 9 + by, p.ink);
  }

  // --- Mood flourishes / props (matching GUI) ---
  if (mood === "thinking") {
    const step = still ? 0 : frame % 3;
    set(11, 4 - (step === 0 ? 0 : 1), p.soft);
    if (step >= 1) set(12, 2, p.bright);
    if (step >= 2) set(13, 1, p.ice);
  } else if (mood === "waiting") {
    const qy = still ? 0 : frame % 2;
    set(12, 2 + qy, p.soft);
    set(12, 4 + qy, p.bright);
  } else if (mood === "error") {
    const sy = still ? 0 : frame % 2;
    set(12, 4 + sy, p.sweat);
    set(12, 5 + sy, p.sweat);
  } else if (mood === "success") {
    const sp = still ? 0 : frame % 2;
    set(1 + sp, 3, p.soft);
    set(12 - sp, 2, p.ice);
    set(13, 7, p.soft);
  } else if (mood === "swarming") {
    const leftY = !still && frame % 2 === 0 ? 5 : 4;
    const rightY = !still && frame % 2 === 0 ? 4 : 5;
    // Two tiny mini-buddies orbiting left & right
    set(0, leftY, p.bright);
    set(0, leftY + 1, p.iceLight);
    set(13, rightY, p.bright);
    set(13, rightY + 1, p.iceLight);
  } else if (mood === "tool") {
    // Tiny sparkle glint beside waving arm
    if (still || frame % 2 === 0) set(13, 5, p.soft);
    else set(0, 5, p.soft);
  }

  // Convert 14×14 pixels to 14×7 half-block cells
  const rows: MascotCell[][] = [];
  for (let row = 0; row < H; row += 2) {
    const cells: MascotCell[] = [];
    for (let x = 0; x < W; x++) {
      const top = px[row][x];
      const bottom = px[row + 1]?.[x];
      if (!top && !bottom) {
        cells.push({ ch: " " });
      } else if (top && bottom && top === bottom) {
        cells.push({ ch: "█", fg: top });
      } else if (top && bottom) {
        cells.push({ ch: "▀", fg: top, bg: bottom });
      } else if (top) {
        cells.push({ ch: "▀", fg: top });
      } else {
        cells.push({ ch: "▄", fg: bottom });
      }
    }
    rows.push(cells);
  }
  return rows;
}
