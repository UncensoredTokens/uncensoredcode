import { Fragment, memo, useMemo, type ReactNode, type RefObject } from "react";
import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core";
import type { Usage } from "@uncensoredcode/protocol";
import {
  compactToolResultHint,
  displayModelName,
  displayToolLabel,
  firstLine,
  formatClockTime,
  formatElapsedMs,
  formatRunStatsLine,
  formatTokens,
  summarizeToolArgs,
  toolGlyph,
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
import { modeAccentColor, reducedMotion, theme } from "../theme.ts";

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
              <span key={index} fg={theme.codeInline ?? theme.leaf}>
                {segment.text}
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
        <text fg={theme.heading ?? theme.goldBright} attributes={TextAttributes.BOLD} wrapMode="word">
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
          <text fg={block.kind === "numbered" ? theme.amber : theme.textFaint}>{block.marker} </text>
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

function ThinkingView({
  text,
  model,
  active,
  expanded,
  width,
  durationMs,
  onToggle,
}: {
  text: string;
  model: string;
  active: boolean;
  expanded: boolean;
  width: number;
  durationMs?: number;
  onToggle: () => void;
}) {
  const tick = useTicker(active, 120);
  const still = reducedMotion();
  const dots = active && !still ? ".".repeat((Math.floor(tick / 2) % 3) + 1) : "";
  const glyph = active ? spinnerFrame(tick, still) : "+";
  const elapsed = !active && durationMs !== undefined ? formatElapsedMs(durationMs) : "";
  const label = active ? `Thinking${dots}` : elapsed ? `Thought: ${elapsed}` : `Thought · ${model}`;
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  return (
    <box style={{ flexDirection: "column", marginTop: 1 }}>
      <box
        onMouseDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          onToggle();
        }}
      >
        <text wrapMode="none">
          <span fg={active ? theme.amber : theme.amber}>{glyph} </span>
          <span fg={active ? theme.amber : theme.textDim}>
            {truncate(label, Math.max(20, width - 12))}
          </span>
          {!active && !expanded ? <span fg={theme.textFaint}> · expand</span> : null}
        </text>
      </box>
      {expanded ? (
        <box
          style={{
            flexDirection: "column",
            marginLeft: 1,
            paddingLeft: 1,
            border: ["left"],
            borderColor: theme.borderSubtle,
          }}
        >
          {text.trim() ? (
            lines.map((line, index) => (
              <text key={index} fg={theme.reasoning} attributes={TextAttributes.ITALIC} wrapMode="word">
                {line || " "}
              </text>
            ))
          ) : (
            <text fg={theme.textFaint} attributes={TextAttributes.ITALIC}>
              waiting for the first thought…
            </text>
          )}
        </box>
      ) : null}
    </box>
  );
}



function UserView({
  item,
  mode,
  width,
  onMenu,
}: {
  item: Extract<TimelineItem, { kind: "user" }>;
  mode: "build" | "plan" | "swarm";
  width: number;
  onMenu?: (item: Extract<TimelineItem, { kind: "user" }>) => void;
}) {
  const text = item.text.trim();
  const stamp = formatClockTime(item.createdAt);
  const accent = modeAccentColor(mode);
  return (
    <box
      style={{
        flexDirection: "column",
        marginTop: 1,
        paddingX: 2,
        paddingY: 0,
        backgroundColor: theme.bgUserCard ?? theme.bgPanel,
        border: ["left"],
        borderColor: accent,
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
      <text fg={theme.userText ?? theme.text} wrapMode="word">
        {truncate(text, Math.max(40, width * 8))}
      </text>
      {item.optimistic || stamp ? (
        <text fg={theme.textFaint} wrapMode="none">
          {item.optimistic ? "sending…" : stamp}
        </text>
      ) : null}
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
  mode,
  modelName,
  showFooter,
  thinkingExpanded,
  onToggleThinking,
  width,
}: {
  item: Extract<TimelineItem, { kind: "assistant" }>;
  mode: "build" | "plan" | "swarm";
  modelName: string;
  showFooter: boolean;
  thinkingExpanded: boolean;
  onToggleThinking: () => void;
  width: number;
}) {
  const blocks = useMemo(() => parseMarkdownBlocks(item.text), [item.text]);
  const hasText = item.text.trim().length > 0;
  const hasReasoning = item.reasoning.trim().length > 0;
  const thinkingActive = item.streaming && !hasText;
  const model = displayModelName(item.model, modelName);
  const modeLabel = mode === "plan" ? "Plan" : mode === "swarm" ? "Swarm" : "Build";
  const accent = modeAccentColor(mode);
  const interruptedLabel = item.interrupted === "cancelled" ? "stopped" : item.interrupted === "error" ? "incomplete" : undefined;
  const durationLabel = item.runStats ? formatElapsedMs(item.runStats.durationMs) : "";
  if (!timelineItemVisible(item)) return null;
  return (
    <box style={{ flexDirection: "column", marginTop: 1, paddingX: 1 }}>
      {thinkingActive || hasReasoning ? (
        <ThinkingView
          text={item.reasoning}
          model={model}
          active={thinkingActive}
          expanded={thinkingExpanded}
          width={width}
          onToggle={onToggleThinking}
        />
      ) : null}
      {hasText ? (
        <box style={{ flexDirection: "column", marginTop: hasReasoning ? 0 : 0 }}>
          {blocks.map((block, index) => (
            <MarkdownBlockView key={index} block={block} width={width} />
          ))}
        </box>
      ) : item.interrupted ? (
        <text fg={theme.textFaint} attributes={TextAttributes.ITALIC}>
          {item.interrupted === "cancelled" ? "Stopped before a response was written." : "The stream ended before a response was written."}
        </text>
      ) : null}
      {!item.streaming && (showFooter || interruptedLabel) ? (
        <box style={{ marginTop: hasText ? 1 : 0 }}>
          <text wrapMode="none">
            <span fg={accent}>{"▣ "}</span>
            <span fg={theme.text} attributes={TextAttributes.BOLD}>
              {modeLabel}
            </span>
            <span fg={theme.textFaint}>{" · "}</span>
            <span fg={theme.textDim}>{model}</span>
            {durationLabel ? <span fg={theme.textFaint}>{` · ${durationLabel}`}</span> : null}
            {interruptedLabel ? <span fg={theme.amber}>{` · ${interruptedLabel}`}</span> : null}
            {item.runStats ? (
              <span fg={theme.textFaint}>{` · ${formatRunStatsLine(item.runStats)}`}</span>
            ) : item.usage ? (
              <span fg={theme.textFaint}>{` · ${messageUsage(item.usage)}`}</span>
            ) : null}
          </text>
        </box>
      ) : item.streaming && !thinkingActive ? (
        <text fg={theme.textFaint}>{"· writing…"}</text>
      ) : null}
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
  grouped,
  width,
}: {
  item: Extract<TimelineItem, { kind: "tool" }>;
  expanded: boolean;
  grouped: boolean;
  width: number;
}) {
  const tick = useTicker(item.status === "running", 110);
  const still = reducedMotion();
  const label = displayToolLabel(item.name);
  const glyph =
    item.status === "running"
      ? spinnerFrame(tick, still)
      : item.status === "cancelled"
        ? "■"
        : item.status === "error"
          ? "✗"
          : toolGlyph(item.name);
  const glyphColor =
    item.status === "running"
      ? theme.goldBright
      : item.status === "error"
        ? theme.red
        : item.status === "cancelled"
          ? theme.amber
          : theme.textFaint;
  const borderColor =
    item.status === "error" ? theme.red : item.status === "running" ? theme.gold : item.status === "cancelled" ? theme.amber : theme.borderSubtle;
  const rawSummary = item.summary?.trim() || summarizeToolArgs(item.name, item.args);
  const summary = rawSummary.toLowerCase().startsWith(`${label.toLowerCase()} `)
    ? rawSummary.slice(label.length + 1).trim()
    : rawSummary;
  const resultHint = compactToolResultHint(item.name, item.result, item.status);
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
        marginTop: expanded ? 1 : grouped ? 0 : 1,
        backgroundColor: expanded ? theme.bgPanel : theme.bg,
        border: expanded || item.status === "error" || item.status === "cancelled" ? ["left"] : undefined,
        borderColor,
        paddingX: 1,
      }}
    >
      <text wrapMode="none">
        <span fg={glyphColor}>{glyph} </span>
        <span fg={item.status === "running" ? theme.text : theme.textDim}>{label}</span>
        {summary ? (
          <span fg={theme.textFaint}>
            {" "}
            {truncate(summary, Math.max(16, width - label.length - (resultHint ? resultHint.length + 12 : 10)))}
          </span>
        ) : null}
        {item.status === "running" ? <span fg={theme.textFaint}> · running</span> : null}
        {item.status === "done" && resultHint ? <span fg={theme.textFaint}>{` (${resultHint})`}</span> : null}
        {item.status === "error" ? <span fg={theme.red}> · failed</span> : null}
        {item.status === "cancelled" ? <span fg={theme.amber}> · stopped</span> : null}
      </text>
      {!expanded && item.status === "error" && item.result ? (
        <text fg={theme.rose} wrapMode="word">
          {truncate(firstLine(item.result, 240), previewWidth * 2)}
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

function TaskDoneView({ item, width }: { item: Extract<TimelineItem, { kind: "task_done" }>; width: number }) {
  const label = item.totalTasks > 0 && item.taskIndex >= 0 ? `Task ${item.taskIndex + 1}/${item.totalTasks}` : "Task done";
  const note = item.notes ? truncate(firstLine(item.notes, 180), Math.max(40, width * 2)) : "";
  return (
    <box style={{ flexDirection: "column", paddingLeft: 1 }}>
      <text wrapMode="word">
        <span fg={theme.leaf}>✓ </span>
        <span fg={theme.textDim}>{label} </span>
        <span fg={theme.text}>{truncate(item.title, Math.max(24, width - 24))}</span>
      </text>
      {note ? (
        <text fg={theme.textFaint} wrapMode="word">
          {"  "}
          {note}
        </text>
      ) : null}
    </box>
  );
}

function PlanCompleteView({ item, width }: { item: Extract<TimelineItem, { kind: "plan_complete" }>; width: number }) {
  const plan = item.plan;
  const total = plan.tasks.length;
  const shown = plan.tasks.slice(0, 6);
  const hidden = total - shown.length;
  return (
    <box
      style={{
        flexDirection: "column",
        marginTop: 1,
        backgroundColor: theme.bgPanel,
        border: ["left"],
        borderColor: theme.leaf,
        paddingX: 1,
      }}
    >
      <text wrapMode="word">
        <span fg={theme.leaf} attributes={TextAttributes.BOLD}>
          ✓ plan complete
        </span>
        <span fg={theme.textFaint}> · </span>
        <span fg={theme.textDim}>
          {total}/{total} tasks
        </span>
      </text>
      <text fg={theme.text} attributes={TextAttributes.BOLD} wrapMode="word">
        {truncate(plan.goal, Math.max(40, width * 4))}
      </text>
      {shown.map((task, index) => (
        <text key={task.id || String(index)} fg={theme.textDim} wrapMode="word">
          <span fg={theme.leaf}>✓ </span>
          {String(index + 1).padStart(2, "0")} {truncate(task.title, Math.max(20, width - 14))}
        </text>
      ))}
      {hidden > 0 ? (
        <text fg={theme.textFaint}>
          +{hidden} more task{hidden === 1 ? "" : "s"}
        </text>
      ) : null}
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
  mode,
  width,
  toolsExpanded,
  groupedTool,
  showAssistantFooter,
  modelName,
  thinkingExpandedAll,
  thinkingOverrides,
  onToggleThinking,
  onUserMessageMenu,
}: {
  item: TimelineItem;
  mode: "build" | "plan" | "swarm";
  width: number;
  toolsExpanded: boolean;
  groupedTool: boolean;
  showAssistantFooter: boolean;
  modelName: string;
  thinkingExpandedAll: boolean;
  thinkingOverrides: Record<string, boolean>;
  onToggleThinking: (id: string) => void;
  onUserMessageMenu?: (item: Extract<TimelineItem, { kind: "user" }>) => void;
}) {
  switch (item.kind) {
    case "user":
      return <UserView item={item} mode={mode} width={width} onMenu={onUserMessageMenu} />;
    case "assistant":
      return (
        <AssistantView
          item={item}
          mode={mode}
          modelName={modelName}
          showFooter={showAssistantFooter}
          thinkingExpanded={thinkingOverrides[item.id] ?? thinkingExpandedAll}
          onToggleThinking={() => onToggleThinking(item.id)}
          width={width}
        />
      );
    case "tool":
      return <ToolView item={item} expanded={toolsExpanded} grouped={groupedTool} width={width} />;
    case "swarm":
      return <SwarmView item={item} width={width} />;
    case "compaction":
      return <CompactionView item={item} width={width} />;
    case "plan":
      return null;
    case "task_done":
      return <TaskDoneView item={item} width={width} />;
    case "plan_complete":
      return <PlanCompleteView item={item} width={width} />;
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
  mode?: "build" | "plan" | "swarm";
  width: number;
  toolsExpanded: boolean;
  modelName: string;
  thinkingExpandedAll: boolean;
  thinkingOverrides: Record<string, boolean>;
  onToggleThinking: (id: string) => void;
  emptyState?: ReactNode;
  onUserMessageMenu?: (item: Extract<TimelineItem, { kind: "user" }>) => void;
}

export function Timeline({
  scrollRef,
  items,
  mode = "build",
  width,
  toolsExpanded,
  modelName,
  thinkingExpandedAll,
  thinkingOverrides,
  onToggleThinking,
  emptyState,
  onUserMessageMenu,
}: TimelineProps) {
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

  // Show the turn footer badge only on the final visible assistant item of each turn.
  const assistantFooterIndices = useMemo(() => {
    const set = new Set<number>();
    let lastAssistant = -1;
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      if (item.kind === "user") {
        if (lastAssistant !== -1) set.add(lastAssistant);
        lastAssistant = -1;
      } else if (item.kind === "assistant" && timelineItemVisible(item)) {
        lastAssistant = index;
      }
    }
    if (lastAssistant !== -1) set.add(lastAssistant);
    return set;
  }, [items]);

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
          const prev = index > 0 ? items[index - 1] : undefined;
          const groupedTool = item.kind === "tool" && prev?.kind === "tool";
          return (
            <Fragment key={item.id}>
              <TimelineItemView
                item={item}
                mode={mode}
                width={Math.max(40, width - 2)}
                toolsExpanded={toolsExpanded || stoppedByIndex.map.has(index)}
                groupedTool={groupedTool}
                showAssistantFooter={assistantFooterIndices.has(index)}
                modelName={modelName}
                thinkingExpandedAll={thinkingExpandedAll}
                thinkingOverrides={thinkingOverrides}
                onToggleThinking={onToggleThinking}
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
