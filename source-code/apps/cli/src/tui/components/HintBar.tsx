import { TextAttributes } from "@opentui/core";
import { commandUsage, type ComposerHint } from "../commands.ts";
import { useTicker } from "../hooks.ts";
import { loaderColor, loaderInterval, loaderParts, loaderStill, type LoaderSelection } from "../loader.ts";
import { reducedMotion, theme } from "../theme.ts";

interface KeyItem {
  key: string;
  label: string;
}

function fitKeyItems(items: KeyItem[], maxWidth: number): KeyItem[] {
  const out: KeyItem[] = [];
  let used = 0;
  for (const item of items) {
    const seg = item.key.length + (item.label ? 1 + item.label.length : 0);
    const gap = out.length > 0 ? 2 : 0;
    if (used + gap + seg <= maxWidth) {
      out.push(item);
      used += gap + seg;
    } else {
      break;
    }
  }
  return out;
}

function renderKeyItems(items: KeyItem[]) {
  return items.map((item, index) => (
    <span key={`${item.key}-${index}`}>
      {index > 0 ? <span fg={theme.textFaint}>{"  "}</span> : null}
      <span fg={theme.text} attributes={TextAttributes.BOLD}>
        {item.key}
      </span>
      {item.label ? <span fg={theme.textFaint}>{` ${item.label}`}</span> : null}
    </span>
  ));
}

export interface HintBarProps {
  hint: ComposerHint;
  draftEmpty: boolean;
  width: number;
  cancelling?: boolean;
  loader?: LoaderSelection;
  sidebarOpen?: boolean;
  canShowSidebar?: boolean;
}

export function HintBar({
  hint,
  draftEmpty,
  width,
  cancelling = false,
  loader,
  sidebarOpen = false,
  canShowSidebar = false,
}: HintBarProps) {
  const still = loaderStill(reducedMotion(), process.stdout.isTTY);
  const tickerInterval = loader ? loaderInterval(loader.persona) : 110;
  const loaderActive = Boolean(loader) && !still;
  const tick = useTicker(loaderActive, tickerInterval);
  const frameTick = still ? 0 : tick;
  const maxWidth = Math.max(24, width - 2);

  // Slash completion row
  if (hint.kind === "completion") {
    const shown = hint.items.slice(0, 4);
    return (
      <box style={{ paddingX: 2, backgroundColor: theme.bg, flexShrink: 0 }}>
        <text wrapMode="none">
          {shown.map((spec, index) => (
            <span key={spec.name}>
              {index > 0 ? <span fg={theme.textFaint}>{"   "}</span> : null}
              <span fg={theme.text} attributes={TextAttributes.BOLD}>
                {commandUsage(spec)}
              </span>
              <span fg={theme.textFaint}>{` — ${spec.summary}`}</span>
            </span>
          ))}
        </text>
      </box>
    );
  }

  // Approval prompt row
  if (hint.kind === "approval") {
    const keys: KeyItem[] = hint.outside
      ? draftEmpty
        ? [
            { key: "A", label: "allow folder" },
            { key: "D", label: "deny" },
          ]
        : [
            { key: "/allow", label: "folder" },
            { key: "/deny", label: "deny" },
          ]
      : draftEmpty
        ? [
            { key: "A", label: "allow once" },
            { key: "S", label: "session" },
            { key: "D", label: "deny" },
          ]
        : [
            { key: "/allow", label: "once" },
            { key: "/allow-session", label: "session" },
            { key: "/deny", label: "deny" },
          ];
    return (
      <box style={{ flexDirection: "row", justifyContent: "space-between", paddingX: 2, backgroundColor: theme.bg, flexShrink: 0 }}>
        <text wrapMode="none">{renderKeyItems(fitKeyItems(keys, maxWidth - 20))}</text>
        <text fg={theme.amber} wrapMode="none">
          {hint.outside ? "outside workspace" : "approval needed"}
        </text>
      </box>
    );
  }

  // Right-hand compact shortcut strip (matching reference #1/#2)
  const rightCandidates: KeyItem[] = [
    { key: "ctrl+t", label: "details" },
    ...(canShowSidebar ? [{ key: "ctrl+b", label: sidebarOpen ? "hide panel" : "overview" }] : []),
    { key: "/help", label: "commands" },
  ];
  const rightMin = rightCandidates.reduce((sum, item, idx) => sum + (idx > 0 ? 2 : 0) + item.key.length + 1 + item.label.length, 0);

  // Running state: cute animated loader persona on the left + esc interrupt!
  if (cancelling && hint.kind === "running") {
    return (
      <box style={{ flexDirection: "row", justifyContent: "space-between", paddingX: 2, backgroundColor: theme.bg, flexShrink: 0 }}>
        <text wrapMode="none">
          <span fg={theme.amber}>stopping run…</span>
          <span fg={theme.textFaint}>{"   "}</span>
          <span fg={theme.text} attributes={TextAttributes.BOLD}>
            esc
          </span>
          <span fg={theme.textFaint}> force stop</span>
        </text>
        <text wrapMode="none">{renderKeyItems(fitKeyItems([{ key: "ctrl+c", label: "quit" }], Math.max(10, maxWidth - 30)))}</text>
      </box>
    );
  }

  if (hint.kind === "running" || loader) {
    const interruptLen = 16; // "   esc interrupt"
    // Give the animated loader persona generous room first so its name/verb/context aren't needlessly clipped.
    const leftBudget = Math.max(16, maxWidth - interruptLen - 2);
    const loaderDisplay = loader
      ? loaderParts(loader.persona, loader.context, frameTick, still, leftBudget)
      : undefined;
    const loaderLen = loaderDisplay ? Array.from(loaderDisplay.text).length : 8;
    const rightSpace = Math.max(0, maxWidth - loaderLen - interruptLen - 2);
    const rightShown = fitKeyItems(rightCandidates, rightSpace);
    return (
      <box style={{ flexDirection: "row", justifyContent: "space-between", paddingX: 2, backgroundColor: theme.bg, flexShrink: 0 }}>
        <text wrapMode="none">
          {loaderDisplay && loader ? (
            <>
              <span fg={loaderColor(loader.persona, theme.color)} attributes={TextAttributes.BOLD}>
                {loaderDisplay.frame} {loaderDisplay.name}
                {loaderDisplay.verb ? ` ${loaderDisplay.verb}` : ""}
              </span>
              {loaderDisplay.context ? <span fg={theme.textDim}>{` · ${loaderDisplay.context}`}</span> : null}
            </>
          ) : (
            <span fg={theme.goldBright}>working…</span>
          )}
          <span fg={theme.textFaint}>{"   "}</span>
          <span fg={theme.text} attributes={TextAttributes.BOLD}>
            esc
          </span>
          <span fg={theme.textFaint}> interrupt</span>
        </text>
        {rightShown.length > 0 ? <text wrapMode="none">{renderKeyItems(rightShown)}</text> : <box />}
      </box>
    );
  }

  // Idle state: crisp, calm single row
  const idleLeft: KeyItem[] = [
    { key: "enter", label: "send" },
    { key: "tab", label: "complete" },
    { key: "esc", label: "cancel" },
  ];
  const leftShown = fitKeyItems(idleLeft, Math.max(16, maxWidth - rightMin - 4));
  const leftLen = leftShown.reduce((sum, item, idx) => sum + (idx > 0 ? 2 : 0) + item.key.length + 1 + item.label.length, 0);
  const rightShown = fitKeyItems(rightCandidates, Math.max(10, maxWidth - leftLen - 2));

  return (
    <box style={{ flexDirection: "row", justifyContent: "space-between", paddingX: 2, backgroundColor: theme.bg, flexShrink: 0 }}>
      <text wrapMode="none">{renderKeyItems(leftShown)}</text>
      <text wrapMode="none">{renderKeyItems(rightShown)}</text>
    </box>
  );
}
