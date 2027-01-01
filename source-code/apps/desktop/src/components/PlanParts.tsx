import { Ban, Circle, CircleCheck, CircleSlash, LoaderCircle } from "lucide-react";
import type { Plan, PlanTask, TaskStatus } from "@uncensoredcode/protocol";
import { clamp } from "../lib/format";
import { cx } from "./ui";

function TaskStatusIcon({ status, size = 16 }: { status: TaskStatus; size?: number }) {
  if (status === "done") return <CircleCheck size={size} className="task-icon status-done" aria-hidden="true" />;
  if (status === "in_progress") return <LoaderCircle size={size} className="task-icon status-in_progress spin" aria-hidden="true" />;
  if (status === "blocked") return <Ban size={size} className="task-icon status-blocked" aria-hidden="true" />;
  if (status === "cancelled") return <CircleSlash size={size} className="task-icon status-cancelled" aria-hidden="true" />;
  return <Circle size={size} className="task-icon status-pending" aria-hidden="true" />;
}

export function planProgress(plan: Plan): { done: number; total: number; percent: number; active?: PlanTask; next?: PlanTask } {
  const total = plan.tasks.length;
  let done = 0;
  let active: PlanTask | undefined;
  let next: PlanTask | undefined;
  for (const task of plan.tasks) {
    if (task.status === "done") done++;
    else if (task.status === "in_progress" && !active) active = task;
    else if (task.status === "pending" && !next) next = task;
  }
  const percent = total === 0 ? 0 : clamp(Math.round((done / total) * 100), 0, 100);
  return { done, total, percent, active, next };
}

export function collectPlanFiles(plan: Plan): string[] {
  const seen = new Set<string>();
  for (const task of plan.tasks) {
    for (const file of task.files ?? []) seen.add(file);
  }
  return [...seen];
}

export function PlanTaskRow({ task, index, compact }: { task: PlanTask; index?: number; compact?: boolean }) {
  const hasExtra = Boolean(task.owner || task.files?.length || task.acceptance?.length || task.dependsOn?.length || task.notes);
  return (
    <div className={cx("plan-task", `status-${task.status}`, compact && "is-compact")}>
      {typeof index === "number" ? <span className="plan-task-index">{String(index + 1).padStart(2, "0")}</span> : null}
      <span className="plan-task-status">
        <TaskStatusIcon status={task.status} />
      </span>
      <div className="plan-task-body">
        <div className="plan-task-title" title={compact ? task.description : undefined}>
          {task.title || "Untitled task"}
        </div>
        {task.description && task.description !== task.title && <p className="plan-task-desc">{task.description}</p>}
        {compact && task.notes && <div className="plan-task-notes">{task.notes}</div>}
        {!compact && hasExtra && (
          <div className="plan-task-extra">
            {task.owner && <span className="plan-task-owner">{task.owner}</span>}
            {task.files?.map((file) => (
              <code key={file} className="file-chip">
                {file}
              </code>
            ))}
            {task.dependsOn && task.dependsOn.length > 0 && <span className="plan-task-deps">Depends on {task.dependsOn.join(", ")}</span>}
            {task.acceptance && task.acceptance.length > 0 && (
              <ul className="plan-acceptance">
                {task.acceptance.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            )}
            {task.notes && <div className="plan-task-notes">{task.notes}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
