import { useEffect, useState } from "react";
import { useMotionSetting } from "../hooks/useMotion";
import { cx } from "./ui";

export type AgentTone = "blue" | "amber";

interface Sprite {
  name: string;
  verb: string;
  shape: "grain" | "cube" | "spark" | "leaf" | "orb";
}

const SPRITES: readonly Sprite[] = [
  { name: "Bluebell", verb: "thinking", shape: "grain" },
  { name: "Mochi", verb: "reading", shape: "cube" },
  { name: "Pip", verb: "tinkering", shape: "spark" },
  { name: "Juniper", verb: "exploring", shape: "leaf" },
  { name: "Tofu", verb: "building", shape: "orb" },
];

function SpriteShape({ shape }: { shape: Sprite["shape"] }) {
  switch (shape) {
    case "cube":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 2.5 20 7v10l-8 4.5L4 17V7l8-4.5Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
          <path d="M4 7l8 4.5L20 7M12 11.5V21.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      );
    case "spark":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 2l2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4L12 2Z" fill="currentColor" />
        </svg>
      );
    case "leaf":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M20 4C10.5 4 4.5 9.5 4.5 19.5 14.5 19.5 20 13.5 20 4Z" fill="currentColor" />
          <path d="M6.5 17.5 16 8" fill="none" stroke="rgba(10,12,18,0.45)" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case "orb":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="6.2" fill="currentColor" />
          <ellipse cx="12" cy="12" rx="10" ry="3.8" fill="none" stroke="currentColor" strokeWidth="1.6" opacity="0.7" transform="rotate(-24 12 12)" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="6" y="7" width="12" height="13" rx="5" fill="currentColor" />
          <path d="M12 7c0-3 1.6-4.6 4.2-5-.2 2.8-1.4 4.4-4.2 5Z" fill="currentColor" opacity="0.8" />
          <circle cx="9.8" cy="13" r="1.15" fill="rgba(10,12,18,0.55)" />
          <circle cx="14.2" cy="13" r="1.15" fill="rgba(10,12,18,0.55)" />
        </svg>
      );
  }
}

export interface RunningSpriteProps {
  active?: boolean;
  tone?: AgentTone;
  compact?: boolean;
  className?: string;
}

/**
 * Small playful "agent is running" animation. It cycles names and shapes every
 * couple of seconds; the palette is blue normally and amber/yellow in Plan mode.
 */
export function RunningSprite({ active = true, tone = "blue", compact = false, className }: RunningSpriteProps) {
  const motion = useMotionSetting();
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (!active || motion !== "full") return;
    const timer = window.setInterval(() => {
      setIndex((value) => (value + 1) % SPRITES.length);
    }, 2200);
    return () => window.clearInterval(timer);
  }, [active, motion]);

  if (!active) return null;
  const sprite = SPRITES[motion === "full" ? index % SPRITES.length : 0];
  const caption = `${sprite.name} is ${sprite.verb}…`;

  return (
    <span
      className={cx("running-sprite", `tone-${tone}`, `shape-${sprite.shape}`, compact && "is-compact", className)}
      role="status"
      aria-label={caption}
      title={caption}
    >
      <span className="running-sprite-glyph" aria-hidden="true">
        <SpriteShape shape={sprite.shape} />
      </span>
      {!compact && (
        <span className="running-sprite-label" aria-hidden="true">
          <strong>{sprite.name}</strong> is {sprite.verb}…
        </span>
      )}
    </span>
  );
}

export default RunningSprite;
