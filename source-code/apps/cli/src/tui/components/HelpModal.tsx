import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { SLASH_COMMANDS, commandUsage, type SlashCommandSpec } from "../commands.ts";
import { truncate, visibleLength } from "../../format.ts";
import { theme } from "../theme.ts";
import { ModalFrame, modalCardWidth, type Viewport } from "./ModalFrame.tsx";

const KEY_LINES = [
  "/ opens all commands · enter send · shift+enter newline · tab complete · pgup/pgdn scroll",
  "esc cancel run · ctrl+c quit · ctrl+t expand tool details · /reasoning hide reasoning",
  "approvals: A allow once · S allow for this session · D deny · F full access (empty composer)",
  "/permissions: open the Access popup · /permissions ask|full switches this session directly",
  "right-click your message: edit message or retract it and everything after it",
  "/skills n: paste SKILL.md or starter name · tab scope · ctrl+s save",
  "queue: follow-ups wait in the bottom dock and stay marked sent · /queue manages history",
  "/agents: manage subagents · n new · enter transcript · c cancel · r retry",
];

function CommandCell({ spec, columnWidth }: { spec: SlashCommandSpec | undefined; columnWidth: number }) {
  if (!spec) return <box style={{ width: columnWidth, flexShrink: 0 }} />;
  const usage = commandUsage(spec);
  const summaryMax = Math.max(8, columnWidth - visibleLength(usage) - 2);
  return (
    <box style={{ width: columnWidth, flexShrink: 0 }}>
      <text wrapMode="none">
        <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
          {usage}
        </span>
        <span fg={theme.textDim}>{"  " + truncate(spec.summary, summaryMax)}</span>
      </text>
    </box>
  );
}

export function HelpModal({ viewport, onClose }: { viewport: Viewport; onClose: () => void }) {
  useKeyboard((key) => {
    if (key.eventType === "release") return;
    if (key.name === "escape" || key.name === "return" || key.name === "kpenter" || key.name === "q" || key.name === "?") {
      key.preventDefault();
      onClose();
    }
  });

  const width = modalCardWidth(viewport, 98);
  const inner = Math.max(24, width - 6);
  const twoColumns = inner >= 66 || viewport.height < 28;
  const rows = twoColumns ? Math.ceil(SLASH_COMMANDS.length / 2) : SLASH_COMMANDS.length;
  const colWidth = twoColumns ? Math.floor((inner - 3) / 2) : inner;
  const keyCount = Math.max(1, Math.min(KEY_LINES.length, viewport.height - rows - 7));

  return (
    <ModalFrame title="Help · commands & shortcuts" subtitle="esc to close" viewport={viewport} preferredWidth={98} footer="esc / enter / q to close">
      <box style={{ height: 1 }} />
      {twoColumns ? (
        <box style={{ flexDirection: "column" }}>
          {Array.from({ length: rows }, (_, row) => (
            <box key={row} style={{ flexDirection: "row" }}>
              <CommandCell spec={SLASH_COMMANDS[row]} columnWidth={colWidth} />
              <box style={{ width: 3, flexShrink: 0 }} />
              <CommandCell spec={SLASH_COMMANDS[row + rows]} columnWidth={colWidth} />
            </box>
          ))}
        </box>
      ) : (
        <box style={{ flexDirection: "column" }}>
          {SLASH_COMMANDS.map((spec) => (
            <CommandCell key={spec.name} spec={spec} columnWidth={colWidth} />
          ))}
        </box>
      )}
      <box style={{ height: 1 }} />
      {KEY_LINES.slice(0, keyCount).map((line, index) => (
        <text key={index} fg={theme.textDim} wrapMode="none">
          {truncate(line, inner)}
        </text>
      ))}
      <box style={{ height: 1 }} />
      <text fg={theme.textFaint} wrapMode="none">
        {truncate("UncensoredCode runs a local daemon; sessions are saved in your UncensoredCode home. Ctrl+C leaves the TUI and keeps the daemon running.", inner)}
      </text>
    </ModalFrame>
  );
}
