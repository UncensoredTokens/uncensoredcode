import { TextAttributes } from "@opentui/core";
import { formatCost, formatExactTokens, formatTokens, truncate } from "../../format.ts";
import { compactMascotBadge } from "../guiMascot.ts";
import { useTicker } from "../hooks.ts";
import { loaderStill } from "../loader.ts";
import { clampFraction, grainBar, mascotAccent, type MascotMood } from "../mascot.ts";
import { modeAccentColor, reducedMotion, theme } from "../theme.ts";

export interface HeaderProps {
  width: number;
  title: string;
  mode: "build" | "plan" | "swarm";
  mood: MascotMood;
  running: boolean;
  streamDown: boolean;
  contextTokens: number;
  contextWindow?: number;
  costUsd?: number;
  sidebarVisible: boolean;
}

export function Header(props: HeaderProps) {
  const still = loaderStill(reducedMotion(), process.stdout.isTTY);
  const tick = useTicker((props.running || props.streamDown) && !still, 180);
  const inner = Math.max(20, props.width - 4);
  const modeAccent = modeAccentColor(props.mode);

  const percent =
    props.contextWindow && props.contextWindow > 0 ? clampFraction(props.contextTokens / props.contextWindow) : undefined;
  const pctText = percent !== undefined ? `${Math.round(percent * 100)}%` : "";
  const cost = formatCost(props.costUsd);
  const grainColor =
    percent === undefined ? theme.textDim : percent >= 0.85 ? theme.red : percent >= 0.65 ? theme.amber : theme.leaf;

  const compactMetrics = props.sidebarVisible
    ? [
        formatExactTokens(props.contextTokens),
        pctText,
        cost ? `(${cost})` : "",
      ]
        .filter(Boolean)
        .join("  ")
    : [
        formatTokens(props.contextTokens),
        pctText,
        cost ? `(${cost})` : "",
      ]
        .filter(Boolean)
        .join(" ");

  const bar = !props.sidebarVisible ? grainBar(percent ?? 0, 6) : "";
  const buddy = !props.sidebarVisible ? compactMascotBadge(props.mood, tick, still) : "";
  const reconnectText = props.streamDown ? "⟳ reconnecting…  " : "";

  const rightWidth =
    reconnectText.length +
    (buddy ? buddy.length + 2 : 0) +
    (bar ? bar.length + 1 : 0) +
    compactMetrics.length;
  const titleMax = Math.max(8, inner - rightWidth - 4);
  const titleText = truncate(props.title || "New session", titleMax);

  return (
    <box
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingX: 2,
        backgroundColor: theme.bgPanel,
        border: ["left", "bottom"],
        borderColor: modeAccent ?? theme.borderSubtle,
        flexShrink: 0,
      }}
    >
      <text wrapMode="none">
        <span fg={theme.textFaint} attributes={TextAttributes.BOLD}>
          {"# "}
        </span>
        <span fg={theme.text} attributes={TextAttributes.BOLD}>
          {titleText}
        </span>
      </text>
      <text wrapMode="none">
        {props.streamDown ? (
          <span fg={theme.red} attributes={TextAttributes.BOLD}>
            {reconnectText}
          </span>
        ) : null}
        {buddy ? (
          <>
            <span fg={mascotAccent(props.mood, theme)}>{buddy}</span>
            <span fg={theme.textFaint}>{"  "}</span>
          </>
        ) : null}
        {bar ? (
          <>
            <span fg={grainColor}>{bar}</span>
            <span fg={theme.textFaint}>{" "}</span>
          </>
        ) : null}
        <span fg={theme.textDim}>{compactMetrics}</span>
      </text>
    </box>
  );
}
