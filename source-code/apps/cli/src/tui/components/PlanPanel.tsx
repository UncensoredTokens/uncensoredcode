import { TextAttributes } from "@opentui/core";
import type { Plan, TaskStatus } from "@uncensoredcode/protocol";
import { truncate } from "../../format.ts";
import { taskGlyph } from "../mascot.ts";
import { theme } from "../theme.ts";

function planTaskColor(status: TaskStatus): string | undefined {
  if (status === "done") return theme.leaf;
  if (status === "in_progress") return theme.gold;
  if (status === "blocked") return theme.amber;
  return theme.textFaint;
}

export function PlanPanel({ plan, completed = false, width, viewportHeight }: { plan: Plan; completed?: boolean; width: number; viewportHeight: number }) {
  const done = plan.tasks.filter((task) => task.status === "done").length;
  const summary = plan.summary.trim();
  const extraLines = summary ? 2 : 0;
  const maxTasks = Math.max(1, Math.min(plan.tasks.length, Math.max(1, Math.min(5, viewportHeight - 14 - extraLines))));
  const shown = plan.tasks.slice(0, maxTasks);
  const hidden = plan.tasks.length - shown.length;
  const goalMax = Math.max(16, width - 38);
  const summaryMax = Math.max(64, Math.min(220, width * 2 - 8));
  return (
    <box
      style={{
        flexDirection: "column",
        flexShrink: 0,
        marginX: 1,
        backgroundColor: theme.bgPanel,
        border: ["left"],
        borderColor: completed ? theme.leaf : theme.amber,
        paddingX: 2,
      }}
    >
      <box style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <text>
          <span fg={theme.textDim} attributes={TextAttributes.BOLD}>
            {completed ? "◆ LAST PLAN" : "◆ CURRENT PLAN"}
          </span>
          <span fg={theme.textFaint}> · </span>
          <span fg={theme.text} attributes={TextAttributes.BOLD}>
            {truncate(plan.goal || "untitled plan", goalMax)}
          </span>
        </text>
        <text>
          <span fg={theme.textDim}>
            {done}/{plan.tasks.length}
          </span>
          <span fg={theme.textFaint}> · </span>
          <span fg={completed ? theme.leaf : theme.goldBright} attributes={TextAttributes.BOLD}>
            {completed ? "completed" : "in progress"}
          </span>
        </text>
      </box>
      {summary ? (
        <text fg={theme.textDim} wrapMode="word">
          {truncate(summary.replace(/\s+/g, " "), summaryMax)}
        </text>
      ) : null}
      <text fg={theme.border}>{"─".repeat(Math.max(12, Math.min(80, width - 4)))}</text>
      {shown.map((task, index) => (
        <box key={task.id || String(index)} style={{ flexDirection: "row", paddingLeft: 1 }}>
          <text fg={theme.textFaint}>{String(index + 1).padStart(2, "0")} </text>
          <text fg={planTaskColor(task.status)}>{taskGlyph(task.status)} </text>
          <box style={{ flexGrow: 1, flexShrink: 1 }}>
            <text wrapMode="word">
              <span
                fg={task.status === "done" || task.status === "cancelled" ? theme.textDim : theme.text}
                attributes={task.status === "in_progress" ? TextAttributes.BOLD : undefined}
              >
                {truncate(task.title, Math.max(18, width - 18))}
              </span>
              {task.owner ? <span fg={theme.textFaint}> @{task.owner}</span> : null}
            </text>
          </box>
        </box>
      ))}
      <text fg={theme.textFaint} wrapMode="none">
        {hidden > 0 ? `+${hidden} more task${hidden === 1 ? "" : "s"} · ` : ""}
        {plan.risks.length > 0 ? (
          <>
            <span fg={theme.amber}>
              {plan.risks.length} risk{plan.risks.length === 1 ? "" : "s"}
            </span>
            {" · "}
          </>
        ) : null}
        {completed ? "plan complete · /plan to start a new plan" : "/plan to revise · /build to implement"}
      </text>
    </box>
  );
}
