import { useState } from "react";
import { CheckCircle2, ChevronDown, CircleCheck } from "lucide-react";
import type { Plan, PlanTaskDoneEntry } from "@uncensoredcode/protocol";
import { PlanTaskRow } from "./PlanParts";
import { cx } from "./ui";

export function TaskCompletedRow({ entry }: { entry: PlanTaskDoneEntry }) {
  const [open, setOpen] = useState(false);
  const hasDetails = Boolean(entry.notes || entry.files?.length);
  const label = entry.totalTasks > 0 && entry.taskIndex >= 0 ? `Task ${entry.taskIndex + 1}/${entry.totalTasks}` : "Task done";
  return (
    <div className={cx("task-complete-row", open && "is-open")}>
      <span className="task-complete-icon">
        <CircleCheck size={16} aria-hidden="true" />
      </span>
      <div className="task-complete-body">
        <button
          type="button"
          className="task-complete-head"
          onClick={() => hasDetails && setOpen((value) => !value)}
          disabled={!hasDetails}
          aria-expanded={hasDetails ? open : undefined}
        >
          <span className="task-complete-kicker">{label}</span>
          <span className="task-complete-title">{entry.title}</span>
          {hasDetails && <ChevronDown size={14} className={cx("tool-chevron", open && "is-open")} aria-hidden="true" />}
        </button>
        {open && hasDetails && (
          <div className="task-complete-details">
            {entry.notes && <p className="task-complete-notes">{entry.notes}</p>}
            {entry.files?.length ? (
              <div className="chip-row">
                {entry.files.map((file) => (
                  <code key={file} className="file-chip">
                    {file}
                  </code>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

export function PlanCompleteCard({ plan }: { plan: Plan }) {
  const [open, setOpen] = useState(false);
  const total = plan.tasks.length;
  const files = new Set<string>();
  for (const task of plan.tasks) {
    for (const file of task.files ?? []) files.add(file);
  }
  return (
    <section className="plan-complete-card" aria-label="Plan complete">
      <div className="plan-complete-head">
        <span className="plan-complete-icon">
          <CheckCircle2 size={18} aria-hidden="true" />
        </span>
        <div className="plan-complete-text">
          <div className="plan-kicker">
            <span>Plan complete</span>
            <span className="plan-status is-complete">
              {total}/{total} tasks
            </span>
          </div>
          <h3 className="plan-complete-goal">{plan.goal}</h3>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
          {open ? "Hide tasks" : "View tasks"}{" "}
          <ChevronDown size={14} className={cx("tool-chevron", open && "is-open")} aria-hidden="true" />
        </button>
      </div>
      {open && (
        <ol className="plan-task-list full">
          {plan.tasks.map((task, index) => (
            <li key={task.id}>
              <PlanTaskRow task={task} index={index} />
            </li>
          ))}
        </ol>
      )}
      <div className="plan-complete-foot">
        {total} {total === 1 ? "task" : "tasks"} completed
        {files.size > 0 ? ` · ${files.size} ${files.size === 1 ? "file" : "files"} in scope` : ""}
      </div>
    </section>
  );
}
