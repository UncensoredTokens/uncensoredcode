import { ChevronDown, ClipboardList, TriangleAlert } from "lucide-react";
import { useState } from "react";
import type { Plan } from "@uncensoredcode/protocol";
import { Mascot } from "./Mascot";
import { PlanTaskRow, collectPlanFiles, planProgress } from "./PlanParts";
import { cx } from "./ui";

export interface PlanPanelProps {
  plan: Plan | null;
  completedPlan?: Plan | null;
  hasSession: boolean;
}

export function PlanPanel({ plan, completedPlan = null, hasSession }: PlanPanelProps) {
  const [risksOpen, setRisksOpen] = useState(false);
  const completed = !plan && Boolean(completedPlan);
  const shownPlan = plan ?? completedPlan;

  if (!shownPlan) {
    return (
      <div className="panel-empty-state">
        <Mascot state={hasSession ? "thinking" : "planning"} size={104} grain={0.22} />
        <h3>{hasSession ? "No plan yet" : "Plans start with a goal"}</h3>
        <p>
          Switch to <strong>Plan</strong> mode and describe what you want to build. UncensoredCode researches the project and presents a
          detailed plan. The plan stays available as context for your next message.
        </p>
      </div>
    );
  }

  const progress = planProgress(shownPlan);
  const files = collectPlanFiles(shownPlan);

  return (
    <div className={cx("plan-panel", completed && "is-complete")}>
      <div className="plan-panel-head">
        <div className="plan-head-icon"><ClipboardList size={19} aria-hidden="true" /></div>
        <div className="plan-head-text">
          <div className="plan-kicker">
            <span>{completed ? "Last plan" : "Current plan"}</span>
            <span className={cx("plan-status", completed ? "is-complete" : "is-active")}>{completed ? "Completed" : "In progress"}</span>
          </div>
          <h3 className="plan-goal">{shownPlan.goal}</h3>
        </div>
      </div>

      {shownPlan.summary && <p className="plan-summary">{shownPlan.summary}</p>}

      <div className="plan-progress">
        <div className="plan-progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent}>
          <span style={{ width: `${Math.max(progress.percent, 2)}%` }} />
        </div>
        <span className="plan-progress-text">
          {progress.done}/{progress.total} done
        </span>
      </div>

      <div className="panel-section-head">
        <span className="mini-label">Tasks</span>
        <div className="panel-section-tools">
          <span className="panel-section-meta">
            {progress.total} {progress.total === 1 ? "task" : "tasks"}
          </span>
        </div>
      </div>

      <ol className="plan-task-list full">
        {shownPlan.tasks.map((task, index) => (
          <li key={task.id}>
            <PlanTaskRow task={task} index={index} />
          </li>
        ))}
      </ol>
      {shownPlan.tasks.length === 0 && <div className="panel-empty">No tasks were listed in this plan.</div>}

      {files.length > 0 && (
        <div className="panel-block">
          <div className="mini-label">Files in scope</div>
          <div className="chip-row">
            {files.map((file) => (
              <code key={file} className="file-chip">
                {file}
              </code>
            ))}
          </div>
        </div>
      )}

      {shownPlan.risks.length > 0 && (
        <div className={cx("plan-risks", risksOpen && "is-open")}>
          <button
            type="button"
            className="plan-risks-toggle"
            onClick={() => setRisksOpen((value) => !value)}
            aria-expanded={risksOpen}
          >
            <TriangleAlert size={13} aria-hidden="true" />
            <span className="plan-risks-title">Risks ({shownPlan.risks.length})</span>
            <ChevronDown size={14} className={cx("tool-chevron", risksOpen && "is-open")} aria-hidden="true" />
          </button>
          {risksOpen && (
            <ul>
              {shownPlan.risks.map((risk, index) => (
                <li key={index}>{risk}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="plan-context-note">
        <ClipboardList size={15} aria-hidden="true" />
        <span>
          {completed
            ? "This plan is complete. Send a message in Plan mode to start a new plan, or keep building."
            : "This plan is context, not a gate. Send another message in Plan mode to revise it, or choose Build mode to implement it."}
        </span>
      </div>
    </div>
  );
}

export default PlanPanel;
