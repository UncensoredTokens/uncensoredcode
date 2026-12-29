import { useRef, useState } from "react";
import { TextAttributes, type MouseEvent, type TextareaRenderable } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { truncate } from "../../format.ts";
import { theme } from "../theme.ts";
import { ModalFrame, modalCardWidth, type Viewport } from "./ModalFrame.tsx";

const EDIT_KEY_BINDINGS = [
  { name: "return", shift: true, action: "newline" as const },
  { name: "kpenter", shift: true, action: "newline" as const },
  { name: "linefeed", action: "newline" as const },
  { name: "j", ctrl: true, action: "newline" as const },
];

const OPTIONS = [
  { key: "E", label: "Edit message", hint: "Change it and run again" },
  { key: "R", label: "Retract message", hint: "Remove it and everything after" },
];

function DialogButton({
  label,
  primary,
  disabled,
  onPress,
}: {
  label: string;
  primary?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <box
      style={{
        border: true,
        borderStyle: "rounded",
        borderColor: primary ? theme.gold : theme.border,
        backgroundColor: primary ? theme.bgElevated : theme.bgPanel,
        paddingX: 1,
      }}
      onMouseDown={(event: MouseEvent) => {
        if (event.button !== 0 || disabled) return;
        event.preventDefault();
        event.stopPropagation();
        onPress();
      }}
    >
      <text fg={disabled ? theme.textFaint : primary ? theme.goldBright : theme.text} attributes={primary ? TextAttributes.BOLD : undefined}>
        {label}
      </text>
    </box>
  );
}

export interface MessageMenuProps {
  viewport: Viewport;
  text: string;
  busy: boolean;
  onEdit: (text: string) => Promise<boolean>;
  onRetract: () => Promise<boolean>;
  onClose: () => void;
}

export function MessageMenu({ viewport, text, busy, onEdit, onRetract, onClose }: MessageMenuProps) {
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState(0);
  const [draft, setDraft] = useState(text);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const textareaRef = useRef<TextareaRenderable | null>(null);
  const blocked = busy || working;

  const edit = () => {
    if (blocked) return;
    setError("");
    setEditing(true);
  };

  const retract = async () => {
    if (blocked) return;
    setWorking(true);
    setError("");
    const ok = await onRetract();
    setWorking(false);
    if (ok) onClose();
    else setError("Could not retract this message.");
  };

  const submitEdit = async () => {
    const next = (textareaRef.current?.plainText ?? draft).trim();
    if (!next || blocked) return;
    setWorking(true);
    setError("");
    const ok = await onEdit(next);
    setWorking(false);
    if (ok) {
      onClose();
      return;
    }
    setError("Could not update this message.");
  };

  useKeyboard((key) => {
    if (key.eventType === "release") return;
    if (editing) {
      if (key.name === "escape") {
        key.preventDefault();
        key.stopPropagation();
        setEditing(false);
        setError("");
        return;
      }
      if (key.name === "s" && key.ctrl) {
        key.preventDefault();
        key.stopPropagation();
        void submitEdit();
      }
      return;
    }
    if (key.name === "escape") {
      key.preventDefault();
      key.stopPropagation();
      onClose();
      return;
    }
    if (key.name === "up" || key.name === "k") {
      key.preventDefault();
      key.stopPropagation();
      setSelected((value) => (value + OPTIONS.length - 1) % OPTIONS.length);
      return;
    }
    if (key.name === "down" || key.name === "j") {
      key.preventDefault();
      key.stopPropagation();
      setSelected((value) => (value + 1) % OPTIONS.length);
      return;
    }
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault();
      key.stopPropagation();
      if (selected === 0) edit();
      else void retract();
      return;
    }
    if (key.name === "e") {
      key.preventDefault();
      key.stopPropagation();
      edit();
      return;
    }
    if (key.name === "r") {
      key.preventDefault();
      key.stopPropagation();
      void retract();
    }
  });

  const width = modalCardWidth(viewport, editing ? 76 : 58);
  const inner = Math.max(24, width - 6);
  const lines = Math.min(8, Math.max(2, text.split("\n").length + 1));

  if (editing) {
    return (
      <ModalFrame
        title="Edit message"
        subtitle="ctrl+s to resend"
        viewport={viewport}
        preferredWidth={76}
        footer="ctrl+s save & resend · esc back · messages after this one will be replaced"
      >
        <box style={{ height: 1 }} />
        <box
          style={{
            border: true,
            borderStyle: "rounded",
            borderColor: theme.borderFocus,
            backgroundColor: theme.bgComposer,
            paddingX: 1,
          }}
        >
          <textarea
            ref={textareaRef}
            focused
            initialValue={text}
            textColor={theme.text}
            backgroundColor={theme.bgComposer}
            focusedBackgroundColor={theme.bgComposer}
            focusedTextColor={theme.text}
            cursorColor={theme.goldBright}
            selectionBg={theme.bgElevated}
            selectionFg={theme.text}
            keyBindings={EDIT_KEY_BINDINGS}
            wrapMode="word"
            height={lines}
            onContentChange={() => setDraft(textareaRef.current?.plainText ?? "")}
          />
        </box>
        {error ? (
          <text fg={theme.red} wrapMode="word">
            {truncate(error, inner)}
          </text>
        ) : null}
        <box style={{ height: 1 }} />
        <box style={{ flexDirection: "row", justifyContent: "flex-end" }}>
          <DialogButton label="Cancel" disabled={working} onPress={() => setEditing(false)} />
          <box style={{ width: 1 }} />
          <DialogButton label={working ? "Saving…" : "Save & resend"} primary disabled={blocked || !draft.trim()} onPress={() => void submitEdit()} />
        </box>
      </ModalFrame>
    );
  }

  return (
    <ModalFrame
      title="Message"
      subtitle="right-click actions"
      viewport={viewport}
      preferredWidth={58}
      footer={blocked ? "wait for the current run to finish" : "↑↓ choose · enter run · e edit · r retract · esc close"}
    >
      <box style={{ height: 1 }} />
      <text fg={theme.textDim} wrapMode="word">
        {truncate(text.replace(/\s+/g, " ").trim(), inner)}
      </text>
      <box style={{ height: 1 }} />
      {OPTIONS.map((option, index) => {
        const active = index === selected;
        return (
          <box
            key={option.key}
            style={{
              flexDirection: "row",
              paddingX: 1,
              backgroundColor: active ? theme.bgElevated : theme.bgPanel,
              border: ["left"],
              borderColor: active ? theme.gold : theme.borderSubtle,
            }}
            onMouseDown={(event: MouseEvent) => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.stopPropagation();
              if (index === 0) edit();
              else void retract();
            }}
          >
            <text fg={active ? theme.goldBright : theme.textFaint} attributes={TextAttributes.BOLD}>
              {option.key}
            </text>
            <text fg={blocked ? theme.textFaint : active ? theme.text : theme.textDim}>
              {`  ${option.label}`}
            </text>
            <text fg={theme.textFaint}>{`  ${option.hint}`}</text>
          </box>
        );
      })}
      {blocked ? (
        <>
          <box style={{ height: 1 }} />
          <text fg={theme.amber} wrapMode="word">
            Wait for the current run to finish before editing or retracting.
          </text>
        </>
      ) : null}
      {error ? (
        <>
          <box style={{ height: 1 }} />
          <text fg={theme.red} wrapMode="word">
            {truncate(error, inner)}
          </text>
        </>
      ) : null}
      <box style={{ height: 1 }} />
      <text fg={theme.textFaint} wrapMode="word">
        Retracting removes this prompt and everything after it. Workspace files are not reverted.
      </text>
    </ModalFrame>
  );
}
