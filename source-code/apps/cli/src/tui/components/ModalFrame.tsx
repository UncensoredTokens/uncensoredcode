import type { ReactNode } from "react";
import { TextAttributes } from "@opentui/core";
import { truncate } from "../../format.ts";
import { theme } from "../theme.ts";

export interface Viewport {
  width: number;
  height: number;
}

export interface ModalFrameProps {
  title: string;
  subtitle?: string;
  viewport: Viewport;
  preferredWidth?: number;
  footer?: string;
  children: ReactNode;
}

export function modalCardWidth(viewport: Viewport, preferredWidth: number): number {
  return Math.max(36, Math.min(preferredWidth, viewport.width - 4));
}

export function ModalFrame({ title, subtitle, viewport, preferredWidth = 80, footer, children }: ModalFrameProps) {
  const width = modalCardWidth(viewport, preferredWidth);
  const innerWidth = Math.max(24, width - 6);
  return (
    <box
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 30,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: theme.bg,
      }}
    >
      <box
        style={{
          width,
          flexDirection: "column",
          border: true,
          borderStyle: "rounded",
          borderColor: theme.goldDim,
          backgroundColor: theme.bgPanel,
          paddingX: 2,
        }}
      >
        <box style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <text fg={theme.goldBright} attributes={TextAttributes.BOLD}>
            {truncate(title, subtitle ? Math.max(16, innerWidth - 26) : innerWidth)}
          </text>
          {subtitle ? <text fg={theme.textFaint}>{truncate(subtitle, 24)}</text> : null}
        </box>
        {children}
        {footer ? (
          <text fg={theme.textFaint} wrapMode="none">
            {truncate(footer, innerWidth)}
          </text>
        ) : null}
      </box>
    </box>
  );
}

export function windowRange(total: number, selected: number, maxRows: number): { start: number; end: number } {
  if (total <= maxRows) return { start: 0, end: total };
  const half = Math.floor(maxRows / 2);
  let start = Math.max(0, selected - half);
  start = Math.min(start, total - maxRows);
  return { start, end: start + maxRows };
}
