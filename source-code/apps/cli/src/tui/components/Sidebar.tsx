import { TextAttributes } from "@opentui/core";
import {
  UNCENSOREDCODE_VERSION,
  resolveModelBrand,
  type Plan,
  type SessionQueueItem,
  type SubagentSummary,
  type ThinkingLevel,
  type ThinkingSupport,
} from "@uncensoredcode/protocol";
import {
  displayModelName,
  formatContextWindow,
  formatCost,
  formatExactTokens,
  formatTokens,
  stripMarkdownPreview,
  truncate,
} from "../../format.ts";
import { MASCOT_LABELS, clampFraction, grainBar, mascotAccent, spinnerFrame, taskColor, taskGlyph, type MascotMood } from "../mascot.ts";
import { modeAccentColor, reducedMotion, theme } from "../theme.ts";
import { displayWorkspacePath } from "../workspace.ts";
import { Mascot } from "./Mascot.tsx";
import { subagentStatusColor, subagentStatusMark } from "./SubagentStrip.tsx";

export const SIDEBAR_WIDTH = 30;
export const SIDEBAR_BREAKPOINT = 100;

export interface SidebarProps {
  workspace: string;
  gitBranch?: string;
  mode: "build" | "plan" | "swarm";
  providerId: string;
  modelId: string;
  thinkingLevel?: ThinkingLevel;
  thinkingSupport?: ThinkingSupport;
  mood: MascotMood;
  streamDown: boolean;
  contextTokens: number;
  contextWindow?: number;
  totalTokens: number;
  costUsd?: number;
  messageCount: number;
  compactionCount: number;
  plan?: Plan;
  planCompleted?: boolean;
  subagents: SubagentSummary[];
  subagentTick: number;
  queue: SessionQueueItem[];
  enabledSkills: string[];
}

export function Sidebar(props: SidebarProps) {
  const inner = SIDEBAR_WIDTH - 4; // 1 border + 2 paddingX + 1 spare
  const percent =
    props.contextWindow && props.contextWindow > 0 ? clampFraction(props.contextTokens / props.contextWindow) : undefined;
  const bar = grainBar(percent ?? 0, 10);
  const grainColor =
    percent === undefined ? theme.textDim : percent >= 0.85 ? theme.red : percent >= 0.65 ? theme.amber : theme.leaf;
  const cost = formatCost(props.costUsd);
  const modeAccent = modeAccentColor(props.mode);
  const brand = resolveModelBrand(props.modelId, props.providerId);
  const showThinking = props.thinkingSupport === "supported" && Boolean(props.thinkingLevel);
  const still = reducedMotion();

  const statusText = props.streamDown ? "reconnecting…" : MASCOT_LABELS[props.mood];
  const statusColor = props.streamDown ? theme.red : mascotAccent(props.mood, theme);

  const planTasks = props.plan?.tasks ?? [];
  const planDone = planTasks.filter((task) => task.status === "done").length;
  const shownTasks = planTasks.slice(0, 6);
  const hiddenTasks = planTasks.length - shownTasks.length;

  const activeQueue = props.queue.filter((item) => item.status === "queued" || item.status === "sending");
  const shownSubagents = props.subagents.slice(-4);
  const shownSkills = props.enabledSkills.slice(0, 4);
  const hiddenSkills = props.enabledSkills.length - shownSkills.length;

  const wsDisplay = displayWorkspacePath(props.workspace);
  const branchSuffix = props.gitBranch ? `:${props.gitBranch}` : "";
  const wsMax = Math.max(8, inner - branchSuffix.length);
  const wsShort = wsDisplay.length > wsMax ? `…${wsDisplay.slice(-(wsMax - 1))}` : wsDisplay;

  return (
    <box
      style={{
        flexDirection: "column",
        width: SIDEBAR_WIDTH,
        flexShrink: 0,
        backgroundColor: theme.bgSidebar ?? theme.bgPanel,
        border: ["left"],
        borderColor: theme.borderSubtle,
        paddingX: 2,
        paddingTop: 1,
        paddingBottom: 0,
      }}
    >
      {/* Header */}
      <text fg={theme.text} attributes={TextAttributes.BOLD} wrapMode="none">
        {truncate("Project overview", inner)}
      </text>

      {/* Cute GUI grain-silo mascot companion */}
      <box style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 1 }}>
        <Mascot
          mood={props.mood}
          grain={percent ?? 0.35}
          tone={props.mode === "plan" ? "amber" : "blue"}
        />
        <box style={{ flexDirection: "column", marginLeft: 1, flexShrink: 1 }}>
          <text fg={statusColor} attributes={TextAttributes.BOLD} wrapMode="none">
            {truncate(statusText, Math.max(6, inner - 15))}
          </text>
          <text fg={theme.textFaint} wrapMode="none">
            {props.mode === "plan" ? "plan mode" : props.mode === "swarm" ? "swarm mode" : "build mode"}
          </text>
          {percent !== undefined ? (
            <text fg={grainColor} wrapMode="none">
              {`${Math.round(percent * 100)}% full`}
            </text>
          ) : null}
        </box>
      </box>

      {/* Context section */}
      <box style={{ flexDirection: "column", marginTop: 1 }}>
        <text fg={theme.text} attributes={TextAttributes.BOLD} wrapMode="none">
          Context
        </text>
        <text fg={theme.textDim} wrapMode="none">
          {`${formatExactTokens(props.contextTokens)} tokens`}
        </text>
        <text wrapMode="none">
          <span fg={grainColor}>{bar}</span>
          <span fg={theme.textDim}>
            {percent !== undefined ? ` ${Math.round(percent * 100)}% used` : " grain"}
          </span>
        </text>
        {cost ? (
          <text fg={theme.textDim} wrapMode="none">
            {`${cost} spent`}
          </text>
        ) : null}
        <text fg={theme.textFaint} wrapMode="none">
          {truncate(
            [
              props.contextWindow && props.contextWindow > 0 ? `${formatContextWindow(props.contextWindow)} window` : "",
              props.messageCount > 0 ? `${props.messageCount} msgs` : "",
            ]
              .filter(Boolean)
              .join(" · "),
            inner,
          ) || "empty session"}
        </text>
        {props.totalTokens > 0 && props.totalTokens !== props.contextTokens ? (
          <text fg={theme.textFaint} wrapMode="none">
            {`${formatTokens(props.totalTokens)} total`}
          </text>
        ) : null}
        {props.compactionCount > 0 ? (
          <text fg={theme.leaf} wrapMode="none">
            {`⟳ ${props.compactionCount} compacted`}
          </text>
        ) : null}
      </box>

      {/* Model section */}
      <box style={{ flexDirection: "column", marginTop: 1 }}>
        <text fg={theme.text} attributes={TextAttributes.BOLD} wrapMode="none">
          Model
        </text>
        <text wrapMode="none">
          <span fg={modeAccent} attributes={TextAttributes.BOLD}>
            ■
          </span>
          <span fg={theme.text}> {truncate(props.mode.toUpperCase(), 8)}</span>
          {brand ? (
            <>
              <span fg={theme.textFaint}> · </span>
              <span fg={brand.color} attributes={TextAttributes.BOLD}>
                {brand.short}
              </span>
            </>
          ) : null}
        </text>
        <text fg={theme.textDim} wrapMode="none">
          {truncate(displayModelName(props.modelId), inner)}
        </text>
        <text fg={theme.textFaint} wrapMode="none">
          {truncate(props.providerId, inner)}
        </text>
        {showThinking ? (
          <text fg={theme.textFaint} wrapMode="none">
            {`thinking ${props.thinkingLevel}`}
          </text>
        ) : null}
      </box>

      {/* Active Plan (conditional) */}
      {props.plan && planTasks.length > 0 ? (
        <box style={{ flexDirection: "column", marginTop: 1 }}>
          <box style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <text fg={theme.text} attributes={TextAttributes.BOLD} wrapMode="none">
              {props.planCompleted ? "Last plan" : "Plan"}
            </text>
            <text fg={props.planCompleted ? theme.leaf : theme.textFaint} wrapMode="none">
              {`${planDone}/${planTasks.length}`}
            </text>
          </box>
          {props.plan.goal ? (
            <text fg={theme.textDim} wrapMode="none">
              {truncate(props.plan.goal, inner)}
            </text>
          ) : null}
          {shownTasks.map((task, index) => (
            <text key={task.id || String(index)} wrapMode="none">
              <span fg={taskColor(task.status, theme)}>{taskGlyph(task.status)} </span>
              <span fg={task.status === "done" || task.status === "cancelled" ? theme.textFaint : theme.textDim}>
                {truncate(task.title, Math.max(8, inner - 3))}
              </span>
            </text>
          ))}
          {hiddenTasks > 0 ? (
            <text fg={theme.textFaint} wrapMode="none">
              {`+${hiddenTasks} more`}
            </text>
          ) : null}
        </box>
      ) : null}

      {/* Active Subagents (conditional) */}
      {shownSubagents.length > 0 ? (
        <box style={{ flexDirection: "column", marginTop: 1 }}>
          <text fg={theme.text} attributes={TextAttributes.BOLD} wrapMode="none">
            {`Subagents (${props.subagents.length})`}
          </text>
          {shownSubagents.map((agent) => {
            const mark = agent.status === "running" ? spinnerFrame(props.subagentTick, still) : subagentStatusMark(agent.status);
            return (
              <text key={agent.id} wrapMode="none">
                <span fg={subagentStatusColor(agent.status)}>{mark} </span>
                <span fg={theme.textDim}>{truncate(agent.title, Math.max(8, inner - 3))}</span>
              </text>
            );
          })}
        </box>
      ) : null}

      {/* Queue (conditional) */}
      {activeQueue.length > 0 ? (
        <box style={{ flexDirection: "column", marginTop: 1 }}>
          <text fg={theme.text} attributes={TextAttributes.BOLD} wrapMode="none">
            {`Queue (${activeQueue.length})`}
          </text>
          <text fg={theme.textDim} wrapMode="none">
            {truncate(`◷ ${stripMarkdownPreview(activeQueue[0].text)}`, inner)}
          </text>
        </box>
      ) : null}

      {/* Skills (conditional) */}
      {props.enabledSkills.length > 0 ? (
        <box style={{ flexDirection: "column", marginTop: 1 }}>
          <text fg={theme.text} attributes={TextAttributes.BOLD} wrapMode="none">
            Skills
          </text>
          {shownSkills.map((skill) => (
            <text key={skill} fg={theme.textDim} wrapMode="none">
              <span fg={theme.leaf}>• </span>
              {truncate(skill, Math.max(8, inner - 2))}
            </text>
          ))}
          {hiddenSkills > 0 ? (
            <text fg={theme.textFaint} wrapMode="none">
              {`+${hiddenSkills} more`}
            </text>
          ) : null}
        </box>
      ) : null}

      {/* Spacer pushes workspace & version to bottom */}
      <box style={{ flexGrow: 1 }} />

      {/* Pinned footer */}
      <box style={{ flexDirection: "column", paddingTop: 1 }}>
        <text wrapMode="none">
          <span fg={theme.textDim}>{wsShort}</span>
          {branchSuffix ? (
            <span fg={theme.text} attributes={TextAttributes.BOLD}>
              {truncate(branchSuffix, Math.max(4, inner - wsShort.length))}
            </span>
          ) : null}
        </text>
        <text wrapMode="none">
          <span fg={theme.leaf}>• </span>
          <span fg={theme.text} attributes={TextAttributes.BOLD}>
            UncensoredCode
          </span>
          <span fg={theme.textFaint}>{` ${UNCENSOREDCODE_VERSION}`}</span>
        </text>
      </box>
    </box>
  );
}
