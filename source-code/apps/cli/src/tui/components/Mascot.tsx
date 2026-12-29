import { useEffect, useState } from "react";
import { TextAttributes } from "@opentui/core";
import { MASCOT_WIDTH, getMascotFrame, mascotAccent, mascotFrameDelay, type MascotMood } from "../mascot.ts";
import { reducedMotion, theme } from "../theme.ts";

const ANIMATION_LIMIT: Partial<Record<MascotMood, number>> = { success: 6, error: 3 };

export function Mascot({ mood, still: stillOverride }: { mood: MascotMood; still?: boolean }) {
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
