import { Fragment, memo, useMemo, type ReactNode, type RefObject } from "react";
import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core";
import type { Usage } from "@uncensoredcode/protocol";
import {
  firstLine,
  formatTokens,
  summarizeToolArgs,
  truncate,
} from "../../format.ts";
import { useTicker } from "../hooks.ts";
import { parseInline, parseMarkdownBlocks, type InlineSegment, type MarkdownBlock } from "../markdown.ts";
import {
  grainBar,
  spinnerFrame,
  workerColor,
  workerFace,
  workerSymbol,
} from "../mascot.ts";
import type { TimelineItem } from "../state.ts";
import { reducedMotion, theme } from "../theme.ts";

function messageUsage(usage: Usage): string {
  const parts = [`${formatTokens(usage.inputTokens)} in`, `${formatTokens(usage.outputTokens)} out`];
  if (usage.reasoningTokens) parts.push(`${formatTokens(usage.reasoningTokens)} reasoning`);
  if (usage.costUsd !== undefined && usage.costUsd > 0) {
    parts.push(usage.costUsd < 0.01 ? `$${usage.costUsd.toFixed(4)}` : `$${usage.costUsd.toFixed(3)}`);
  }
  return parts.join(" · ");
}

function InlineSegments({ segments }: { segments: InlineSegment[] }) {
  return (
    <>
      {segments.map((segment, index) => {
        switch (segment.style) {
          case "bold":
            return (
              <b key={index} fg={theme.text}>
                {segment.text}
              </b>
            );
          case "italic":
            return (
              <i key={index} fg={theme.textDim}>
                {segment.text}
              </i>
            );
          case "code":
            return (
              <span key={index} fg={theme.text} bg={theme.bgElevated}>
                {` ${segment.text} `}
              </span>
            );
          case "strike":
            return (
              <span key={index} fg={theme.textFaint} attributes={TextAttributes.STRIKETHROUGH}>
                {segment.text}
              </span>
            );
          case "link":
            return (
              <span key={index} fg={theme.info}>
                <u>{segment.text}</u>
              </span>
            );
          default:
            return <span key={index}>{segment.text}</span>;
        }
      })}
    </>
  );
}

function MarkdownBlockView({ block, width }: { block: MarkdownBlock; width: number }) {
  switch (block.kind) {
    case "blank":
      return <box style={{ height: 1 }} />;
    case "rule":
      return (
        <text fg={theme.textFaint}>
          {"─".repeat(Math.max(8, Math.min(40, width - 6)))}
        </text>
      );
    case "heading":
      return (
        <text fg={theme.text} attributes={TextAttributes.BOLD} wrapMode="word">
          <InlineSegments segments={parseInline(block.text)} />
        </text>
      );
    case "paragraph":
      return (
        <text fg={theme.text} wrapMode="word">
          <InlineSegments segments={parseInline(block.text)} />
        </text>
      );
    case "quote":
      return (
        <box style={{ flexDirection: "row", paddingLeft: 1, border: ["left"], borderColor: theme.borderSubtle }}>
          <text fg={theme.textDim} attributes={TextAttributes.ITALIC} wrapMode="word">
            <InlineSegments segments={parseInline(block.text)} />
          </text>
        </box>
      );
    case "bullet":
    case "numbered":
      return (
        <box style={{ flexDirection: "row", paddingLeft: block.indent * 2 }}>
          <text fg={block.kind === "numbered" ? theme.textDim : theme.textFaint}>{block.marker} </text>
          <box style={{ flexGrow: 1, flexShrink: 1 }}>
            <text fg={theme.text} wrapMode="word">
              <InlineSegments segments={parseInline(block.text)} />
            </text>
          </box>
        </box>
      );
    case "code": {
      const lines = block.lines.length > 0 ? block.lines : [""];
      const maxLines = 24;
      const shown = lines.length > maxLines ? lines.slice(0, maxLines) : lines;
      return (
        <box
          style={{
            flexDirection: "column",
            backgroundColor: theme.bgCode,
            border: ["left"],
            borderColor: theme.borderSubtle,
            paddingX: 1,
            marginTop: 0,
          }}
        >
          {block.lang ? (
            <text fg={theme.textFaint} attributes={TextAttributes.ITALIC}>
              {block.lang}
            </text>
          ) : null}
          {shown.map((line, index) => (
            <text key={index} fg={theme.text} wrapMode="word">
              {line || " "}
            </text>
          ))}
          {lines.length > maxLines ? <text fg={theme.textFaint}>… {lines.length - maxLines} more lines</text> : null}
          {block.open ? <text fg={theme.textFaint}>…</text> : null}
        </box>
      );
    }
  }
}

function ReasoningView({ reasoning, streaming, maxChars }: { reasoning: string; streaming: boolean; maxChars: number }) {
  const lines = reasoning.replace(/\r\n?/g, "\n").split("\n");
  const maxLines = streaming ? 12 : 9;
  let shown = lines;
  let hidden = 0;
  if (lines.length > maxLines) {
    if (streaming) {
      shown = lines.slice(lines.length - maxLines);
      hidden = lines.length - maxLines;
    } else {
      shown = lines.slice(0, maxLines);
      hidden = lines.length - maxLines;
    }
  }
  return (
    <box
      style={{
        flexDirection: "column",
        marginLeft: 1,
        paddingLeft: 1,
        border: ["left"],
        borderColor: theme.borderSubtle,
      }}
    >
      <text fg={theme.textFaint} attributes={TextAttributes.ITALIC}>
        {streaming ? "thinking…" : "reasoning"}
      </text>
      {hidden > 0 && streaming ? (
        <text fg={theme.textFaint}>… {hidden} earlier lines</text>
      ) : null}
      {shown.map((line, index) => (
        <text key={index} fg={theme.reasoning} attributes={TextAttributes.ITALIC} wrapMode="word">
          {truncate(line, maxChars) || " "}
        </text>
      ))}
      {hidden > 0 && !streaming ? (
        <text fg={theme.textFaint}>… {hidden} more lines (/reasoning hides this)</text>
      ) : null}
    </box>
  );
}

function UserView({
  item,
  width,
  onMenu,
}: {
  item: Extract<TimelineItem, { kind: "user" }>;
  width: number;
  onMenu?: (item: Extract<TimelineItem, { kind: "user" }>) => void;
}) {
  const text = item.text.trim();
  return (
    <box
      style={{
        flexDirection: "column",
        marginTop: 1,
        paddingX: 1,
        backgroundColor: theme.bgUser,
      }}
      onMouseDown={
        item.optimistic || !onMenu
          ? undefined
          : (event) => {
              if (event.button !== 2) return;
              event.preventDefault();
              event.stopPropagation();
              onMenu(item);
            }
      }
    >
      <text>
        <span fg={theme.userText ?? "#ffffff"} attributes={TextAttributes.BOLD}>
          ❯ you
        </span>
        {item.optimistic ? <span fg={theme.userText ?? "#ffffff"}> · sending…</span> : null}
      </text>
      <box style={{ flexDirection: "row" }}>
        <box style={{ flexGrow: 1, flexShrink: 1 }}>
          <text fg={theme.userText ?? "#ffffff"} wrapMode="word">
            {truncate(text, Math.max(40, width * 8))}
          </text>
        </box>
      </box>
    </box>
  );
}

/** Whether an item renders something in the timeline (plan items live in PlanPanel). */
function timelineItemVisible(item: TimelineItem): boolean {
  if (item.kind === "plan") return false;
  if (item.kind === "assistant") {
    return item.text.trim().length > 0 || item.reasoning.trim().length > 0 || item.streaming || Boolean(item.interrupted);
  }
  return true;
}

function AssistantView({
  item,
  showReasoning,
  width,
}: {
  item: Extract<TimelineItem, { kind: "assistant" }>;
  showReasoning: boolean;
  width: number;
}) {
  const blocks = useMemo(() => parseMarkdownBlocks(item.text), [item.text]);
  const hasText = item.text.trim().length > 0;
  const hasReasoning = item.reasoning.trim().length > 0;
  const interruptedLabel = item.interrupted === "cancelled" ? "stopped" : item.interrupted === "error" ? "incomplete" : undefined;
  // Tool-only steps carry no prose; showing their bare header just clutters the window.
  if (!timelineItemVisible(item)) return null;
  return (
    <box style={{ flexDirection: "column", marginTop: 1 }}>
      <text>
        <span fg={theme.textDim} attributes={TextAttributes.BOLD}>
          ◆ uncensoredcode
        </span>
        {item.model ? <span fg={theme.textFaint}> · {item.model}</span> : null}
        {item.streaming ? <span fg={theme.textDim}> · writing…</span> : null}
        {interruptedLabel ? <span fg={theme.amber}> · {interruptedLabel}</span> : null}
      </text>
      {hasReasoning && showReasoning ? (
        <ReasoningView reasoning={item.reasoning} streaming={item.streaming && !hasText} maxChars={Math.max(40, width - 8)} />
      ) : null}
      {!hasReasoning && showReasoning && item.streaming && !hasText ? (
        <text fg={theme.textFaint} attributes={TextAttributes.ITALIC}>
          thinking…
        </text>
      ) : null}
      {hasText ? (
        <box style={{ flexDirection: "column" }}>
          {blocks.map((block, index) => (
            <MarkdownBlockView key={index} block={block} width={width} />
          ))}
        </box>
      ) : item.interrupted ? (
        <text fg={theme.textFaint} attributes={TextAttributes.ITALIC}>
          {item.interrupted === "cancelled" ? "Stopped before a response was written." : "The stream ended before a response was written."}
        </text>
      ) : null}
      {!item.streaming && item.usage ? <text fg={theme.textFaint}>{messageUsage(item.usage)}</text> : null}
    </box>
  );
}

function prettyArgs(raw: string): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return JSON.stringify(parsed, null, 2).split("\n");
  } catch {
    return raw.split(/\r?\n/);
  }
}

function ToolView({
  item,
  expanded,
  width,
}: {
  item: Extract<TimelineItem, { kind: "tool" }>;
  expanded: boolean;
  width: number;
}) {
  const tick = useTicker(item.status === "running", 110);
  const still = reducedMotion();
  const glyph = item.status === "running" ? spinnerFrame(tick, still) : item.status === "done" ? "✓" : item.status === "cancelled" ? "■" : "✗";
  const glyphColor =
    item.status === "running" ? theme.gold : item.status === "done" ? theme.leaf : item.status === "cancelled" ? theme.amber : theme.red;
  const borderColor =
    item.status === "error" ? theme.red : item.status === "running" ? theme.gold : item.status === "cancelled" ? theme.amber : theme.borderSubtle;
  const summary = item.summary?.trim() || summarizeToolArgs(item.name, item.args);
  const previewWidth = Math.max(24, width - 10);
  const argLines = prettyArgs(item.args);
  const resultLines = (item.result ?? "").replace(/\r\n?/g, "\n").split("\n");
  const maxArgs = 8;
  const maxResult = 14;
  const visibleResultLines = item.status === "running" ? resultLines.slice(-maxResult) : resultLines.slice(0, maxResult);
  const hiddenResultLines = resultLines.length - visibleResultLines.length;

  return (
    <box
      style={{
        flexDirection: "column",
        marginTop: expanded ? 1 : 0,
        backgroundColor: expanded ? theme.bgPanel : theme.bg,
        border: expanded || item.status === "error" || item.status === "cancelled" ? ["left"] : undefined,
        borderColor,
        paddingX: 1,
      }}
    >
      <text>
        <span fg={glyphColor} attributes={TextAttributes.BOLD}>
          {glyph}{" "}
        </span>
        <span fg={theme.text} attributes={TextAttributes.BOLD}>
          {item.name}
        </span>
        {summary ? <span fg={theme.textDim}> {truncate(summary, Math.max(16, width - 26))}</span> : null}
        {item.status === "running" ? <span fg={theme.textFaint}> · running</span> : null}
        {item.status === "error" ? <span fg={theme.red}> · failed</span> : null}
        {item.status === "cancelled" ? <span fg={theme.amber}> · stopped</span> : null}
      </text>
      {!expanded && item.status === "error" && item.result ? (
        <text fg={theme.rose} wrapMode="word">
          {truncate(firstLine(item.result, 240), previewWidth * 2)}
        </text>
      ) : null}
      {!expanded && (item.status === "done" || item.status === "cancelled") && item.result ? (
        <text fg={theme.textFaint} wrapMode="word">
          {truncate(firstLine(item.result, 160), previewWidth)}
        </text>
      ) : null}
      {expanded ? (
        <box style={{ flexDirection: "column", marginTop: 0 }}>
          {argLines.length > 0 ? (
            <box style={{ flexDirection: "column", backgroundColor: theme.bgCode, paddingX: 1 }}>
              <text fg={theme.textFaint} attributes={TextAttributes.ITALIC}>
                arguments
              </text>
              {argLines.slice(0, maxArgs).map((line, index) => (
                <text key={index} fg={theme.goldBright} wrapMode="word">
                  {truncate(line, Math.max(40, width - 8)) || " "}
                </text>
              ))}
              {argLines.length > maxArgs ? <text fg={theme.textFaint}>… {argLines.length - maxArgs} more lines</text> : null}
            </box>
          ) : null}
          {item.result ? (
            <box style={{ flexDirection: "column", backgroundColor: theme.bgCode, paddingX: 1 }}>
              <text fg={theme.textFaint} attributes={TextAttributes.ITALIC}>
                result
              </text>
              {hiddenResultLines > 0 && item.status === "running" ? (
                <text fg={theme.textFaint}>… {hiddenResultLines} earlier lines</text>
              ) : null}
              {visibleResultLines.map((line, index) => (
                <text
                  key={index}
                  fg={item.status === "error" ? theme.rose : item.status === "cancelled" ? theme.amber : theme.textDim}
                  wrapMode="word"
                >
                  {truncate(line, Math.max(40, width - 8)) || " "}
                </text>
              ))}
              {hiddenResultLines > 0 && item.status !== "running" ? (
                <text fg={theme.textFaint}>… {hiddenResultLines} more lines</text>
              ) : null}
            </box>
          ) : null}
        </box>
      ) : null}
    </box>
  );
}

function SwarmView({ item, width }: { item: Extract<TimelineItem, { kind: "swarm" }>; width: number }) {
  const swarm = item.swarm;
  const active = swarm.status === "planning" || swarm.status === "running" || swarm.status === "integrating";
  const tick = useTicker(active, 110);
  const still = reducedMotion();
  const done = swarm.workers.filter((worker) => worker.status === "done").length;
  const total = swarm.workers.length;
  const statusColor =
    swarm.status === "done"
      ? theme.leaf
      : swarm.status === "failed"
        ? theme.red
        : swarm.status === "cancelled"
          ? theme.textDim
          : swarm.status === "partial"
            ? theme.goldBright
            : theme.gold;
  const statusGlyph = active
    ? spinnerFrame(tick, still)
    : swarm.status === "done"
      ? "✓"
      : swarm.status === "failed"
        ? "✗"
        : swarm.status === "cancelled"
          ? "×"
          : "!";
  const titleMax = Math.max(18, width - 34);
  return (
    <box
      style={{
        flexDirection: "column",
        marginTop: 1,
        backgroundColor: theme.bgPanel,
        border: ["left"],
        borderColor: statusColor,
        paddingX: 1,
      }}
    >
      <text>
        <span fg={theme.gold} attributes={TextAttributes.BOLD}>
          ⚡ swarm
        </span>
        <span fg={theme.textFaint}> · </span>
        <span fg={theme.text}>{truncate(swarm.goal, titleMax)}</span>
      </text>
      <text>
        <span fg={statusColor} attributes={TextAttributes.BOLD}>
          {statusGlyph} {swarm.status}
        </span>
        <span fg={theme.textFaint}> · </span>
        <span fg={theme.textDim}>
          {done}/{total} workers
        </span>
        {swarm.concurrency ? <span fg={theme.textFaint}> · concurrency {swarm.concurrency}</span> : null}
        <span fg={theme.leaf}>{"  "}{grainBar(total > 0 ? done / total : 0, 12)}</span>
      </text>
      {swarm.workers.map((worker) => {
        const tone = workerColor(worker.status, theme);
        const symbol = workerSymbol(worker.status, tick, still);
        const faceColor = worker.status === "running" ? theme.goldBright : tone;
        const detail = worker.error
          ? ` — ${truncate(firstLine(worker.error, 90), 90)}`
          : worker.summary
            ? ` — ${truncate(firstLine(worker.summary, 80), 80)}`
            : "";
        const detailColor = worker.status === "failed" || worker.status === "conflict" || worker.status === "blocked" ? theme.red : theme.textFaint;
        return (
          <box key={worker.id} style={{ flexDirection: "row", paddingLeft: 1 }}>
            <text fg={tone}>{symbol} </text>
            <text fg={faceColor}>{workerFace(worker.status)} </text>
            <box style={{ flexGrow: 1, flexShrink: 1 }}>
              <text wrapMode="word">
                <span fg={worker.status === "queued" || worker.status === "cancelled" ? theme.textDim : theme.text} attributes={TextAttributes.BOLD}>
                  {truncate(worker.title, Math.max(16, width - 36))}
                </span>
                <span fg={theme.textFaint}>
                  {" "}
                  · {worker.role} · {worker.status}
                </span>
                {detail ? <span fg={detailColor}>{detail}</span> : null}
              </text>
            </box>
          </box>
        );
      })}
      {swarm.summary ? (
        <text fg={theme.textDim} wrapMode="word">
          <span fg={theme.gold}>summary </span>
          {truncate(swarm.summary, Math.max(40, width * 6))}
        </text>
      ) : null}
      {swarm.error && swarm.status === "failed" ? (
        <text fg={theme.red} wrapMode="word">
          error · {truncate(swarm.error, Math.max(40, width * 6))}
        </text>
      ) : null}
    </box>
  );
}

function CompactionView({ item, width }: { item: Extract<TimelineItem, { kind: "compaction" }>; width: number }) {
  const record = item.record;
  const goal = record.summary.goal ? ` · ${truncate(record.summary.goal, Math.max(20, width - 70))}` : "";
  return (
    <box style={{ flexDirection: "row", marginTop: 1, paddingLeft: 1 }}>
      <text fg={theme.leaf}>⟳ </text>
      <box style={{ flexGrow: 1, flexShrink: 1 }}>
        <text fg={theme.textDim} wrapMode="word">
          context compacted · {formatTokens(record.beforeTokens)} → {formatTokens(record.afterTokens)} tokens · {record.removedMessageCount} messages summarized
          {goal}
        </text>
      </box>
    </box>
  );
}

function NoticeView({ item, width }: { item: Extract<TimelineItem, { kind: "notice" }>; width: number }) {
  const tone =
    item.level === "error" ? theme.red : item.level === "success" ? theme.leaf : item.level === "warning" ? theme.amber : theme.info;
  const glyph = item.level === "error" ? "✗" : item.level === "success" ? "✓" : item.level === "warning" ? "!" : "•";
  return (
    <box style={{ flexDirection: "row", marginTop: 1, paddingLeft: 1 }}>
      <text fg={tone}>{glyph} </text>
      <box style={{ flexGrow: 1, flexShrink: 1 }}>
        <text fg={item.level === "error" ? theme.rose : item.level === "warning" ? theme.amber : theme.textDim} wrapMode="word">
          {truncate(item.text, Math.max(40, width * 8))}
        </text>
      </box>
    </box>
  );
}

const TimelineItemView = memo(function TimelineItemView({
  item,
  width,
  toolsExpanded,
  showReasoning,
  onUserMessageMenu,
}: {
  item: TimelineItem;
  width: number;
  toolsExpanded: boolean;
  showReasoning: boolean;
  onUserMessageMenu?: (item: Extract<TimelineItem, { kind: "user" }>) => void;
}) {
  switch (item.kind) {
    case "user":
      return <UserView item={item} width={width} onMenu={onUserMessageMenu} />;
    case "assistant":
      return <AssistantView item={item} showReasoning={showReasoning} width={width} />;
    case "tool":
      return <ToolView item={item} expanded={toolsExpanded} width={width} />;
    case "swarm":
      return <SwarmView item={item} width={width} />;
    case "compaction":
      return <CompactionView item={item} width={width} />;
    case "plan":
      return null;
    case "notice":
      return <NoticeView item={item} width={width} />;
  }
});

interface StoppedTurn {
  id: string;
  start: number;
  end: number;
  tools: number;
  edits: number;
}

function stoppedTurnsFor(items: TimelineItem[]): StoppedTurn[] {
  const turns = new Map<string, StoppedTurn>();
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (item.kind !== "assistant" || item.interrupted !== "cancelled") continue;
    let start = 0;
    for (let cursor = index - 1; cursor >= 0; cursor--) {
      if (items[cursor].kind === "user") {
        start = cursor;
        break;
      }
    }
    let end = items.length - 1;
    for (let cursor = index + 1; cursor < items.length; cursor++) {
      if (items[cursor].kind === "user") {
        end = cursor - 1;
        break;
      }
    }
    const key = `${start}:${end}`;
    if (turns.has(key)) continue;
    let tools = 0;
    let edits = 0;
    for (let cursor = start; cursor <= end; cursor++) {
      const candidate = items[cursor];
      if (candidate.kind !== "tool") continue;
      tools += 1;
      if (candidate.name === "edit" || candidate.name === "write") edits += 1;
    }
    turns.set(key, { id: item.id, start, end, tools, edits });
  }
  return [...turns.values()];
}

export interface TimelineProps {
  scrollRef: RefObject<ScrollBoxRenderable | null>;
  items: TimelineItem[];
  width: number;
  toolsExpanded: boolean;
  showReasoning: boolean;
  emptyState?: ReactNode;
  onUserMessageMenu?: (item: Extract<TimelineItem, { kind: "user" }>) => void;
}

export function Timeline({ scrollRef, items, width, toolsExpanded, showReasoning, emptyState, onUserMessageMenu }: TimelineProps) {
  const hasContent = items.some((item) => item.kind !== "notice" && timelineItemVisible(item));
  const stoppedTurns = useMemo(() => stoppedTurnsFor(items), [items]);
  const stoppedByIndex = useMemo(() => {
    const map = new Map<number, StoppedTurn>();
    const ends = new Map<number, StoppedTurn>();
    for (const turn of stoppedTurns) {
      for (let index = turn.start; index <= turn.end; index++) map.set(index, turn);
      ends.set(turn.end, turn);
    }
    return { map, ends };
  }, [stoppedTurns]);
  return (
    <scrollbox
      ref={scrollRef}
      stickyScroll
      stickyStart="bottom"
      style={{
        flexGrow: 1,
        backgroundColor: theme.bg,
        rootOptions: { backgroundColor: theme.bg },
        wrapperOptions: { backgroundColor: theme.bg },
        viewportOptions: { backgroundColor: theme.bg },
        contentOptions: { backgroundColor: theme.bg },
        scrollbarOptions: {
          showArrows: false,
          trackOptions: { foregroundColor: theme.border, backgroundColor: theme.bg },
        },
      }}
    >
      <box style={{ flexDirection: "column", paddingX: 1, paddingBottom: 1, width: "100%" }}>
        {!hasContent ? emptyState : null}
        {items.map((item, index) => {
          const stopped = stoppedByIndex.ends.get(index);
          return (
            <Fragment key={item.id}>
              <TimelineItemView
                item={item}
                width={Math.max(40, width - 2)}
                toolsExpanded={toolsExpanded || stoppedByIndex.map.has(index)}
                showReasoning={showReasoning}
                onUserMessageMenu={onUserMessageMenu}
              />
              {stopped ? (
                <box style={{ flexDirection: "column", marginTop: 1, paddingLeft: 1 }}>
                  <text wrapMode="word">
                    <span fg={theme.amber} attributes={TextAttributes.BOLD}>
                      ■ run stopped
                    </span>
                    <span fg={theme.textFaint}>
                      {" "}
                      · {stopped.tools} tool{stopped.tools === 1 ? "" : "s"} · {stopped.edits} edit{stopped.edits === 1 ? "" : "s"} · transcript expanded
                    </span>
                  </text>
                </box>
              ) : null}
            </Fragment>
          );
        })}
      </box>
    </scrollbox>
  );
}
