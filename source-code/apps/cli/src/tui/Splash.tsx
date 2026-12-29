import { useEffect, useState } from "react";
import { TextAttributes } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { useTicker } from "./hooks.ts";
import { grainBar, spinnerFrame } from "./mascot.ts";
import { reducedMotion, theme } from "./theme.ts";

export const SPLASH_MIN_MS = 1900;
export const SPLASH_REDUCED_MS = 500;

const SPLASH_FACES = ["(•ᴗ•)", "(•‿•)", "(^‿^)", "(•o•)", "(^‿^)", "(•ᴗ•)"];
const SPLASH_TOPS = ["·", "✦", "✦ · ✦", "· ✦ ·", "✦", "· ✦ ·"];
const SPLASH_BOTTOMS = ["✦", "·", "·", "✦", "· ✦ ·", "✦"];

export const SPLASH_FRAMES: string[][] = SPLASH_FACES.map((face, index) => [SPLASH_TOPS[index], "∩∩", face, "(‿‿)", SPLASH_BOTTOMS[index]]);

const BUSY_LINES = ["waking the daemon…", "sweeping up semicolons…", "counting tiny grains…"];
const READY_LINES = ["ready when you are…", "chasing a grain sparkle…", "hopping in…"];

export function splashFrame(tick: number, still = false): string[] {
  if (still) return SPLASH_FRAMES[0];
  const safe = Number.isFinite(tick) ? Math.floor(tick) : 0;
  return SPLASH_FRAMES[((safe % SPLASH_FRAMES.length) + SPLASH_FRAMES.length) % SPLASH_FRAMES.length];
}

export function splashProgress(tick: number, still = false): number {
  if (still) return 1;
  return Math.min(1, Math.max(0.08, (tick + 1) / 12));
}

export function splashLine(ready: boolean, tick: number, still = false): string {
  const lines = ready ? READY_LINES : BUSY_LINES;
  const index = still ? 0 : Math.floor(Math.max(0, tick) / 2) % lines.length;
  return lines[index];
}

export interface SplashProps {
  ready: boolean;
  onDone: () => void;
  onCancel?: () => void;
  minMs?: number;
}

export function Splash({ ready, onDone, onCancel, minMs }: SplashProps) {
  const { width, height } = useTerminalDimensions();
  const still = reducedMotion();
  const tick = useTicker(true, 110);
  const [elapsed, setElapsed] = useState(false);
  const duration = minMs ?? (still ? SPLASH_REDUCED_MS : SPLASH_MIN_MS);
  const compact = width < 62 || height < 21;
  const cardWidth = Math.max(36, Math.min(64, width - 4));

  useEffect(() => {
    const timer = setTimeout(() => setElapsed(true), duration);
    return () => clearTimeout(timer);
  }, [duration]);

  useEffect(() => {
    if (ready && elapsed) onDone();
  }, [elapsed, onDone, ready]);

  useKeyboard((key) => {
    if (key.eventType === "release") return;
    if (key.ctrl && key.name === "c") {
      key.preventDefault();
      onCancel?.();
      return;
    }
    if (key.ctrl || key.meta || key.option) return;
    key.preventDefault();
    setElapsed(true);
  });

  const frame = splashFrame(tick, still);
  const spinner = spinnerFrame(tick, still);
  const baseProgress = splashProgress(tick, still);
  const progressValue = ready ? baseProgress : Math.min(baseProgress, 0.84);
  const progress = grainBar(progressValue, compact ? 8 : 12);
  const percent = `${String(Math.round(progressValue * 100)).padStart(3)}%`;
  const status = splashLine(ready, tick, still);

  if (compact) {
    return (
      <box style={{ width: "100%", height: "100%", alignItems: "center", justifyContent: "center", backgroundColor: theme.bg }}>
        <box style={{ alignItems: "center", flexDirection: "column", width: Math.min(width, 52) }}>
          <text fg={theme.goldBright} wrapMode="none">
            {`${spinner}  ∩∩  ${frame[2]}  (‿‿)  ${frame[0]}`}
          </text>
          <box style={{ height: 1 }} />
          <text attributes={TextAttributes.BOLD} wrapMode="none">
            <span fg={theme.goldBright}>UncensoredCode</span>
          </text>
          <text fg={theme.textDim} wrapMode="none">
            by UncensoredTokens.com
          </text>
          <box style={{ height: 1 }} />
          <text fg={theme.leaf} wrapMode="none">
            tiny promise · no tracking · free to use · open source
          </text>
          <text fg={theme.textFaint} wrapMode="word">
            your prompts and keys stay cozy on this machine.
          </text>
          <box style={{ height: 1 }} />
          <text wrapMode="none">
            <span fg={theme.textDim}>{`${spinner}  ${status}  `}</span>
            <span fg={theme.gold}>{progress}</span>
            <span fg={theme.textFaint}>{` ${percent}`}</span>
          </text>
        </box>
      </box>
    );
  }

  return (
    <box style={{ width: "100%", height: "100%", alignItems: "center", justifyContent: "center", backgroundColor: theme.bg }}>
      <box
        style={{
          width: cardWidth,
          alignItems: "center",
          flexDirection: "column",
          border: true,
          borderStyle: "rounded",
          borderColor: theme.border,
          backgroundColor: theme.bgPanel,
          paddingX: 3,
        }}
      >
        <box style={{ height: 1 }} />
        <box style={{ alignItems: "center", flexDirection: "column" }}>
          {frame.map((line, index) => (
            <text key={index} fg={index === 2 ? theme.goldBright : index === 1 || index === 3 ? theme.gold : theme.goldDim} wrapMode="none">
              {line}
            </text>
          ))}
        </box>
        <box style={{ height: 1 }} />
        <text attributes={TextAttributes.BOLD} wrapMode="none">
          <span fg={theme.goldBright}>UncensoredCode</span>
        </text>
        <text fg={theme.textDim} wrapMode="none">
          by UncensoredTokens.com
        </text>
        <box style={{ height: 1 }} />
        <text fg={theme.leaf} wrapMode="none">
          tiny promise · no tracking · free to use · open source
        </text>
        <text fg={theme.textFaint} wrapMode="none">
          your prompts and keys stay cozy on this machine.
        </text>
        <box style={{ height: 1 }} />
        <text fg={theme.border} wrapMode="none">
          {"─".repeat(Math.max(24, cardWidth - 10))}
        </text>
        <box style={{ height: 1 }} />
        <text wrapMode="none">
          <span fg={theme.goldBright}>{spinner}</span>
          <span fg={theme.textDim}>{`  ${status.padEnd(25)}  `}</span>
          <span fg={theme.gold}>{progress}</span>
          <span fg={theme.textFaint}>{` ${percent}`}</span>
        </text>
        <box style={{ height: 1 }} />
      </box>
      <box style={{ height: 1 }} />
      <text fg={theme.textFaint} wrapMode="none">
        press any key to hop in early
      </text>
    </box>
  );
}
