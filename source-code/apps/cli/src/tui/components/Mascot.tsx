import { useEffect, useMemo, useState } from "react";
import { TextAttributes } from "@opentui/core";
import { MASCOT_WIDTH, getMascotFrame, mascotAccent, mascotFrameDelay, type MascotMood } from "../mascot.ts";
import { GUI_MASCOT_WIDTH, buildGuiMascotGrid, type MascotTone } from "../guiMascot.ts";
import { getThemeMode, reducedMotion, theme } from "../theme.ts";

const ANIMATION_LIMIT: Partial<Record<MascotMood, number>> = { success: 6, error: 3 };

export interface MascotProps {
  mood: MascotMood;
  still?: boolean;
  /** Context fill level (0..1) visualized inside the grain-silo buddy's belly. */
  grain?: number;
  /** Optional tone override ("amber" matches GUI Plan mode). */
  tone?: MascotTone;
  /** Force compact 3-line ASCII/Unicode art instead of the GUI half-block buddy. */
  ascii?: boolean;
}

export function Mascot({ mood, still: stillOverride, grain = 0.35, tone, ascii = false }: MascotProps) {
  const still = stillOverride ?? reducedMotion();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    setTick(0);
    if (still) return;
    const limit = ANIMATION_LIMIT[mood];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    const step = (current: number) => {
      if (limit !== undefined && current >= limit) return;
      timer = setTimeout(() => {
        if (cancelled) return;
        const next = current + 1;
        setTick(next);
        step(next);
      }, mascotFrameDelay(mood, current));
    };
    step(0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [mood, still]);

  const useGuiArt = !ascii && theme.color;
  const darkBg = getThemeMode() === "dark";
  const resolvedTone: MascotTone = tone ?? (mood === "planning" ? "amber" : "blue");

  const grid = useMemo(
    () => (useGuiArt ? buildGuiMascotGrid({ mood, tick, grain, tone: resolvedTone, still, darkBg }) : undefined),
    [useGuiArt, mood, tick, grain, resolvedTone, still, darkBg],
  );

  if (useGuiArt && grid) {
    return (
      <box style={{ flexDirection: "column", width: GUI_MASCOT_WIDTH, flexShrink: 0 }}>
        {grid.map((row, rowIndex) => (
          <text key={rowIndex} wrapMode="none">
            {row.map((cell, colIndex) =>
              cell.fg || cell.bg ? (
                <span key={colIndex} fg={cell.fg} bg={cell.bg}>
                  {cell.ch}
                </span>
              ) : (
                <span key={colIndex}>{cell.ch}</span>
              ),
            )}
          </text>
        ))}
      </box>
    );
  }

  const frame = getMascotFrame(mood, tick, still);
  const accent = mascotAccent(mood, theme);
  return (
    <box style={{ flexDirection: "column", width: MASCOT_WIDTH, flexShrink: 0 }}>
      <text fg={theme.leaf}>{frame[0]}</text>
      <text fg={accent} attributes={TextAttributes.BOLD}>
        {frame[1]}
      </text>
      <text fg={theme.gold}>{frame[2]}</text>
    </box>
  );
}
