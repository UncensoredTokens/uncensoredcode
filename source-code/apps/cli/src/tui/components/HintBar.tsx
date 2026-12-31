import { TextAttributes } from "@opentui/core";
import { commandUsage, type ComposerHint } from "../commands.ts";
import { theme } from "../theme.ts";

interface HintPart {
  key?: string;
  text: string;
}

function fitParts(parts: HintPart[], maxWidth: number, separator: string): HintPart[] {
  const out: HintPart[] = [];
  let used = 0;
  for (const part of parts) {
    const keyLength = part.key ? part.key.length : 0;
    const separatorLength = out.length > 0 ? separator.length : 0;
    if (used + separatorLength + keyLength + part.text.length <= maxWidth) {
      out.push(part);
      used += separatorLength + keyLength + part.text.length;
      continue;
    }
    if (out.length === 0) {
      const available = maxWidth - keyLength;
      if (available >= 4) {
        out.push({ key: part.key, text: `${part.text.slice(0, available - 1)}…` });
      } else if (part.key) {
        out.push({ key: part.key, text: "" });
      }
      break;
    }
    break;
  }
  return out;
}

function buildHint(hint: ComposerHint, draftEmpty: boolean, maxWidth: number, cancelling: boolean): { parts: HintPart[]; separator: string } {
  let separator = " · ";
  let parts: HintPart[] = [];
  if (cancelling && hint.kind === "running") {
    return {
      parts: fitParts(
        [
          { text: "stopping run…" },
          { key: "esc", text: " force stop" },
          { key: "ctrl+c", text: " quit" },
        ],
        maxWidth,
        separator,
      ),
      separator,
    };
  }
  switch (hint.kind) {
    case "completion":
      separator = "   ";
      parts = hint.items.map((spec) => ({ key: commandUsage(spec), text: ` — ${spec.summary}` }));
      break;
    case "approval":
      parts = hint.outside
        ? draftEmpty
          ? [
              { key: "A", text: " allow folder" },
              { key: "D", text: " deny" },
              { text: "outside workspace folder" },
            ]
          : [
              { key: "/allow", text: " folder" },
              { key: "/deny", text: " deny" },
              { text: "outside workspace folder" },
            ]
        : draftEmpty
          ? [
              { key: "A", text: " allow once" },
              { key: "S", text: " allow for this session" },
              { key: "D", text: " deny" },
              { key: "F", text: " full access" },
              { text: "or /allow · /allow-session · /deny" },
            ]
          : [
              { key: "/allow", text: " once" },
              { key: "/allow-session", text: " this session" },
              { key: "/deny", text: " deny" },
              { key: "/permissions", text: " access popup" },
            ];
      break;
    case "running":
      parts = [
        { key: "esc", text: " cancel run" },
        { key: "type", text: " to compose the next message" },
        { key: "pgup/pgdn", text: " scroll" },
        { key: "ctrl+t", text: " tool details" },
      ];
      break;
    default:
      parts = [
        { key: "enter", text: " send" },
        { key: "shift+enter", text: " newline" },
        { key: "tab", text: " complete /command" },
        { key: "pgup/pgdn", text: " scroll" },
        { key: "esc", text: " cancel run" },
        { key: "ctrl+t", text: " tool details" },
        { key: "ctrl+c", text: " quit" },
      ];
  }
  return { parts: fitParts(parts, maxWidth, separator), separator };
}

export function HintBar({
  hint,
  draftEmpty,
  width,
  cancelling = false,
}: {
  hint: ComposerHint;
  draftEmpty: boolean;
  width: number;
  cancelling?: boolean;
}) {
  const maxWidth = Math.max(20, width - 2);
  const { parts, separator } = buildHint(hint, draftEmpty, maxWidth, cancelling);
  const flat: Array<{ key: string; content: string }> = [];
  if (parts.length === 0) {
    flat.push({ key: "empty", content: separator });
  }
  parts.forEach((part, index) => {
    if (index > 0) {
      flat.push({ key: `sep-${index}`, content: separator });
    }
    if (part.key) flat.push({ key: `k-${index}`, content: part.key });
    if (part.text) flat.push({ key: `t-${index}`, content: part.text });
  });
  const keyIndices = new Set<number>();
  let cursor = 0;
  parts.forEach((part, index) => {
    if (index > 0) cursor += 1;
    if (part.key) {
      keyIndices.add(cursor);
      cursor += 1;
    }
    if (part.text) cursor += 1;
  });
  return (
    <box
      style={{
        paddingX: 1,
        backgroundColor: theme.bgPanel,
        border: ["top"],
        borderColor: theme.borderSubtle,
        flexShrink: 0,
      }}
    >
      <text wrapMode="none">
        {flat.map((entry, index) =>
          keyIndices.has(index) ? (
            <span key={entry.key} fg={theme.text} attributes={TextAttributes.BOLD}>
              {entry.content}
            </span>
          ) : (
            <span key={entry.key} fg={theme.textDim}>
              {entry.content}
            </span>
          ),
        )}
      </text>
    </box>
  );
}
