import type { RefObject } from "react";
import { TextAttributes, type TextareaRenderable } from "@opentui/core";
import type { ThinkingLevel, ThinkingSupport } from "@uncensoredcode/protocol";
import { displayModelName, truncate } from "../../format.ts";
import { modeAccentColor, theme } from "../theme.ts";

const COMPOSER_KEY_BINDINGS = [
  { name: "return", shift: true, action: "newline" as const },
  { name: "kpenter", shift: true, action: "newline" as const },
  { name: "return", meta: true, action: "newline" as const },
  { name: "kpenter", meta: true, action: "newline" as const },
  { name: "return", ctrl: true, action: "newline" as const },
  { name: "kpenter", ctrl: true, action: "newline" as const },
  { name: "linefeed", action: "newline" as const },
  { name: "j", ctrl: true, action: "newline" as const },
];

const MODE_LABELS: Record<"build" | "plan" | "swarm", string> = {
  build: "Build",
  plan: "Plan",
  swarm: "Swarm",
};

export interface ComposerProps {
  textareaRef: RefObject<TextareaRenderable | null>;
  focused: boolean;
  mode: "build" | "plan" | "swarm";
  running: boolean;
  heightLines: number;
  placeholder: string;
  modelId?: string;
  providerId?: string;
  thinkingLevel?: ThinkingLevel;
  thinkingSupport?: ThinkingSupport;
  width?: number;
  onContentChange: () => void;
}

export function Composer({
  textareaRef,
  focused,
  mode,
  running,
  heightLines,
  placeholder,
  modelId,
  providerId,
  thinkingLevel,
  thinkingSupport,
  width = 80,
  onContentChange,
}: ComposerProps) {
  const modeAccent = modeAccentColor(mode);
  const borderColor = focused ? modeAccent : theme.border;
  const showThinking = thinkingSupport === "supported" && Boolean(thinkingLevel);
  const innerWidth = Math.max(20, width - 6);
  const modelText = modelId ? displayModelName(modelId) : "";
  const modeLabel = MODE_LABELS[mode];
  const providerText = providerId ?? "";
  const rightMeta = running ? "● running" : showThinking ? `thinking: ${thinkingLevel}` : "";
  const leftBudget = Math.max(12, innerWidth - rightMeta.length - 2);
  const modelBudget = Math.max(6, leftBudget - modeLabel.length - 2);
  const modelShown = truncate(modelText, modelBudget);
  const providerBudget = Math.max(0, modelBudget - modelShown.length - 2);
  const providerShown = providerBudget >= 3 ? truncate(providerText, providerBudget) : "";

  return (
    <box style={{ flexDirection: "column", paddingX: 1, flexShrink: 0 }}>
      <box
        style={{
          flexDirection: "column",
          border: ["left"],
          borderColor,
          backgroundColor: theme.bgComposer,
          paddingX: 2,
          paddingY: 0,
        }}
      >
        <textarea
          ref={textareaRef}
          focused={focused}
          placeholder={placeholder}
          placeholderColor={theme.textFaint}
          textColor={theme.text}
          backgroundColor={theme.bgComposer}
          focusedBackgroundColor={theme.bgComposer}
          focusedTextColor={theme.text}
          cursorColor={modeAccent ?? theme.goldBright}
          selectionBg={theme.bgElevated}
          selectionFg={theme.text}
          keyBindings={COMPOSER_KEY_BINDINGS}
          wrapMode="word"
          height={heightLines}
          onContentChange={onContentChange}
        />
        <box style={{ flexDirection: "row", justifyContent: "space-between", paddingTop: 0 }}>
          <text wrapMode="none">
            <span fg={modeAccent} attributes={TextAttributes.BOLD}>
              {modeLabel}
            </span>
            {modelShown ? (
              <>
                <span fg={theme.textFaint}>{"  "}</span>
                <span fg={theme.textDim}>{modelShown}</span>
              </>
            ) : null}
            {providerShown ? (
              <>
                <span fg={theme.textFaint}>{"  "}</span>
                <span fg={theme.textFaint}>{providerShown}</span>
              </>
            ) : null}
          </text>
          {rightMeta ? (
            <text fg={running ? modeAccent : theme.textFaint} wrapMode="none">
              {rightMeta}
            </text>
          ) : null}
        </box>
      </box>
    </box>
  );
}
