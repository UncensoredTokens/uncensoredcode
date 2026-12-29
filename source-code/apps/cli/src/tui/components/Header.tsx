import os from "node:os";
import { TextAttributes } from "@opentui/core";
import { resolveModelBrand, type ThinkingLevel, type ThinkingSupport } from "@uncensoredcode/protocol";
import { formatCost, formatContextWindow, formatTokens, truncate } from "../../format.ts";
import { useTicker } from "../hooks.ts";
import { loaderColor, loaderInterval, loaderParts, loaderStill, type LoaderSelection } from "../loader.ts";
import { MASCOT_LABELS, clampFraction, grainBar, mascotAccent, spinnerFrame, type MascotMood } from "../mascot.ts";
import { reducedMotion, theme } from "../theme.ts";
import { Mascot } from "./Mascot.tsx";

export interface HeaderProps {
  width: number;
  title: string;
  access?: "ask" | "full";
  workspace: string;
  providerId: string;
  modelId: string;
  thinkingLevel?: ThinkingLevel;
  thinkingSupport?: ThinkingSupport;
  mood: MascotMood;
  running: boolean;
  streamDown: boolean;
  contextTokens: number;
  contextWindow?: number;
  totalTokens: number;
  costUsd?: number;
  messageCount: number;
  loader?: LoaderSelection;
}

function displayWorkspace(workspace: string): string {
  const home = os.homedir();
  if (!home) return workspace;
  const normalizedHome = home.replace(/[\\/]+$/, "");
  if (workspace === normalizedHome) return "~";
  if (workspace.toLowerCase().startsWith(`${normalizedHome.toLowerCase()}\\`) || workspace.toLowerCase().startsWith(`${normalizedHome.toLowerCase()}/`)) {
    return `~${workspace.slice(normalizedHome.length)}`;
  }
  return workspace;
}

export function Header(props: HeaderProps) {
  const still = loaderStill(reducedMotion(), process.stdout.isTTY);
  const tickerInterval = props.loader ? loaderInterval(props.loader.persona) : 110;
  const spinnerActive = props.running || props.streamDown || Boolean(props.loader);
  const tick = useTicker(spinnerActive && !still, tickerInterval);
  const frameTick = still ? 0 : tick;
  const infoWidth = Math.max(30, props.width - 10);
  const narrow = props.width < 82;

  const accent = mascotAccent(props.mood, theme);
  const statusText = props.streamDown ? "reconnecting…" : MASCOT_LABELS[props.mood];
  const loaderActive = Boolean(props.loader) && !props.streamDown;
  const statusGlyph = props.running || props.streamDown ? spinnerFrame(frameTick, still) : props.mood === "success" ? "✓" : props.mood === "error" ? "✗" : "·";
  const statusColor = props.streamDown ? theme.red : props.running ? theme.goldBright : accent;

  const percent = props.contextWindow && props.contextWindow > 0 ? clampFraction(props.contextTokens / props.contextWindow) : undefined;
  const bar = grainBar(percent ?? 0, 10);
  const grainColor = percent === undefined ? theme.textDim : percent >= 0.85 ? theme.red : percent >= 0.65 ? theme.amber : theme.leaf;
  const grainRight =
    percent !== undefined
      ? `${Math.round(percent * 100)}% ${formatTokens(props.contextTokens)}/${formatContextWindow(props.contextWindow)}`
      : `${formatTokens(props.contextTokens)} tok`;
  const grainWidth = 6 + bar.length + 1 + grainRight.length;
  const titleMax = Math.max(10, infoWidth - grainWidth - 3);
  const title = truncate(props.title || "new session", titleMax);

  const providerLabel = truncate(props.providerId, narrow ? 14 : 18);
  const modelLabel = truncate(props.modelId, narrow ? 16 : 24);
  const brand = resolveModelBrand(props.modelId, props.providerId);
  const brandWidth = brand ? brand.short.length + 1 : 0;
  const showThinking = props.thinkingSupport === "supported" && Boolean(props.thinkingLevel);
  const thinkingText = showThinking ? ` · thinking ${props.thinkingLevel}` : "";
  const modelRightWidth = providerLabel.length + 1 + modelLabel.length + brandWidth + thinkingText.length;
  const workspaceText = truncate(displayWorkspace(props.workspace), Math.max(12, infoWidth - modelRightWidth - 2));

  const cost = formatCost(props.costUsd);
  const usageParts = [`${formatTokens(props.totalTokens)} tok`];
  if (!narrow && props.messageCount > 0) usageParts.push(`${props.messageCount} msg`);
  if (cost) usageParts.push(cost);
  let usageText = usageParts.join(" · ");
  if (usageText.length + 26 > infoWidth) usageText = `${formatTokens(props.totalTokens)} tok`;
  if (usageText.length + 18 > infoWidth) usageText = "";
  const loaderWidth = Math.max(12, infoWidth - usageText.length - 2);
  const loaderDisplay =
    loaderActive && props.loader ? loaderParts(props.loader.persona, props.loader.context, frameTick, still, loaderWidth) : undefined;

  return (
    <box
      style={{
        flexDirection: "row",
        paddingX: 1,
        backgroundColor: theme.bgPanel,
        border: ["bottom"],
        borderColor: theme.borderSubtle,
        flexShrink: 0,
      }}
    >
      <Mascot mood={props.mood} />
      <box style={{ flexDirection: "column", flexGrow: 1, marginLeft: 1, minWidth: 0 }}>
        <box style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <text>
            <span fg={theme.text} attributes={TextAttributes.BOLD}>
              UNCENSOREDCODE
            </span>
            <span fg={theme.textFaint}> · </span>
            <span fg={theme.text} attributes={TextAttributes.BOLD}>
              {title}
            </span>
            {props.access === "full" ? (
              <>
                <span fg={theme.textFaint}> · </span>
                <span fg={theme.amber} attributes={TextAttributes.BOLD}>
                  FULL ACCESS
                </span>
              </>
            ) : null}
          </text>
          <text wrapMode="none">
            <span fg={theme.textFaint}>grain </span>
            <span fg={grainColor}>{bar}</span>
            <span fg={theme.textDim}> {grainRight}</span>
          </text>
        </box>
        <box style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <text fg={theme.textDim}>{workspaceText}</text>
          <text>
            {brand ? (
              <>
                <span fg={brand.color} attributes={TextAttributes.BOLD}>
                  {brand.short}
                </span>
                <span fg={theme.textFaint}> </span>
              </>
            ) : null}
            <span fg={theme.textDim}>{providerLabel}</span>
            <span fg={theme.textFaint}>/</span>
            <span fg={theme.textDim}>{modelLabel}</span>
            {showThinking ? (
              <span fg={theme.textFaint}>
                {" · thinking "}
                <span fg={props.thinkingLevel === "high" ? theme.leaf : props.thinkingLevel === "off" ? theme.textFaint : theme.gold}>
                  {props.thinkingLevel}
                </span>
              </span>
            ) : null}
          </text>
        </box>
        <box style={{ flexDirection: "row", justifyContent: "space-between" }}>
          {loaderDisplay && props.loader ? (
            <text wrapMode="none">
              <span fg={loaderColor(props.loader.persona, theme.color)} attributes={TextAttributes.BOLD}>
                {loaderDisplay.frame} {loaderDisplay.name}
                {loaderDisplay.verb ? ` ${loaderDisplay.verb}` : ""}
              </span>
              {loaderDisplay.context ? <span fg={theme.textDim}> · {loaderDisplay.context}</span> : null}
            </text>
          ) : (
            <text fg={statusColor} attributes={TextAttributes.BOLD} wrapMode="none">
              {statusGlyph} {statusText}
            </text>
          )}
          <text fg={theme.textFaint} wrapMode="none">
            {usageText}
          </text>
        </box>
      </box>
    </box>
  );
}
