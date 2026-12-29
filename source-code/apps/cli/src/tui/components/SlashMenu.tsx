import { TextAttributes, type MouseEvent } from "@opentui/core";
import { truncate } from "../../format.ts";
import { commandUsage, type SlashCommandSpec } from "../commands.ts";
import { theme } from "../theme.ts";

export interface SlashMenuProps {
  items: SlashCommandSpec[];
  selectedIndex: number;
  guessed: boolean;
  query: string;
  width: number;
  maxRows: number;
  onChoose: (index: number) => void;
}

export function SlashMenu({ items, selectedIndex, guessed, query, width, maxRows, onChoose }: SlashMenuProps) {
  const innerWidth = Math.max(24, width - 6);
  const limit = Math.max(1, maxRows);
  const safeIndex = items.length === 0 ? 0 : Math.min(selectedIndex, items.length - 1);
  const maxStart = Math.max(0, items.length - limit);
  const start = items.length <= limit ? 0 : Math.max(0, Math.min(safeIndex - Math.floor(limit / 2), maxStart));
  const shown = items.slice(start, start + limit);
  const usageWidth = Math.min(26, Math.max(16, Math.floor(innerWidth * 0.32)));
  const summaryWidth = Math.max(8, innerWidth - usageWidth - 5);
  const title = guessed ? "Did you mean" : query ? `/${query}` : "Commands";
  const count = items.length === 0 ? "no matches" : `${items.length} command${items.length === 1 ? "" : "s"}`;

  return (
    <box
      style={{
        flexDirection: "column",
        marginX: 1,
        border: true,
        borderStyle: "rounded",
        borderColor: theme.borderFocus,
        backgroundColor: theme.bgPanel,
        paddingX: 1,
        flexShrink: 0,
      }}
    >
      <box style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <text wrapMode="none">
          <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
            {title}
          </span>
          <span fg={theme.textFaint}>{` · ${count}`}</span>
        </text>
        <text fg={theme.textFaint} wrapMode="none">
          ↑↓ move · tab complete · enter run · esc close
        </text>
      </box>

      {items.length === 0 ? (
        <text fg={theme.textDim} wrapMode="word">
          No matching command. Keep typing for a closer guess, or press esc to close.
        </text>
      ) : (
        shown.map((spec, offset) => {
          const index = start + offset;
          const active = index === safeIndex;
          const usage = commandUsage(spec).padEnd(usageWidth);
          return (
            <box
              key={spec.name}
              style={{
                flexDirection: "row",
                paddingX: 1,
                backgroundColor: active ? theme.bgElevated : theme.bgPanel,
                border: ["left"],
                borderColor: active ? theme.gold : theme.bgPanel,
              }}
              onMouseDown={(event: MouseEvent) => {
                if (event.button !== 0) return;
                event.preventDefault();
                event.stopPropagation();
                onChoose(index);
              }}
            >
              <text wrapMode="none">
                <span fg={active ? theme.goldBright : theme.textFaint} attributes={active ? TextAttributes.BOLD : undefined}>
                  {active ? "▸ " : "  "}
                </span>
                <span fg={active ? theme.goldBright : theme.text} attributes={active ? TextAttributes.BOLD : undefined}>
                  {usage}
                </span>
                <span fg={guessed ? theme.amber : theme.textDim}>{truncate(spec.summary, summaryWidth)}</span>
              </text>
            </box>
          );
        })
      )}
    </box>
  );
}
