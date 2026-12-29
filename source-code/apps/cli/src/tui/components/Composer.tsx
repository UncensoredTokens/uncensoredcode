import type { RefObject } from "react";
import type { TextareaRenderable } from "@opentui/core";
import { theme } from "../theme.ts";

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

export interface ComposerProps {
  textareaRef: RefObject<TextareaRenderable | null>;
  focused: boolean;
  access?: "ask" | "full";
  mode: "build" | "plan" | "swarm";
  running: boolean;
  heightLines: number;
  placeholder: string;
  onContentChange: () => void;
}

export function Composer({ textareaRef, focused, access = "ask", mode, running, heightLines, placeholder, onContentChange }: ComposerProps) {
  const modeColor = access === "full" ? theme.amber : mode === "plan" ? theme.info : mode === "swarm" ? theme.leaf : theme.textDim;
  const accessLabel = access === "full" ? "FULL ACCESS" : "ASK";
  const title = ` ${accessLabel} · ${mode.toUpperCase()}${running ? " · running" : ""} `;
  return (
    <box style={{ flexDirection: "column", paddingX: 1, flexShrink: 0 }}>
      <box
        title={title}
        titleAlignment="left"
        titleColor={modeColor}
        style={{
          border: true,
          borderStyle: "rounded",
          borderColor: focused ? theme.borderFocus : theme.border,
          backgroundColor: theme.bgComposer,
          paddingX: 1,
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
          cursorColor={theme.goldBright}
          selectionBg={theme.bgElevated}
          selectionFg={theme.text}
          keyBindings={COMPOSER_KEY_BINDINGS}
          wrapMode="word"
          height={heightLines}
          onContentChange={onContentChange}
        />
      </box>
    </box>
  );
}
