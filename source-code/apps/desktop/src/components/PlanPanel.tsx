import { ChevronDown, CircleCheck, ClipboardList, Minimize2, TriangleAlert } from "lucide-react";
import { useState } from "react";
import type { Plan } from "@uncensoredcode/protocol";
import { Mascot } from "./Mascot";
import { PlanTaskRow, collectPlanFiles, planProgress } from "./PlanParts";
import { cx } from "./ui";

export interface PlanPanelProps {
  plan: Plan | null;
  hasSession: boolean;
}

export function PlanPanel({ plan, hasSession }: PlanPanelProps) {
  const [compact, setCompact] = useState(false);
  const [risksOpen, setRisksOpen] = useState(false);

  if (!plan) {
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

  const progress = planProgress(plan);
  const files = collectPlanFiles(plan);
  const complete = progress.total > 0 && progress.done === progress.total;
  const isCompact = complete && compact;

  return (
    <div className={cx("plan-panel", complete && "is-complete")}>
      <div className="plan-panel-head">
        <div className="plan-head-icon">{complete ? <CircleCheck size={19} aria-hidden="true" /> : <ClipboardList size={19} aria-hidden="true" />}</div>
        <div className="plan-head-text">
          <div className="plan-kicker">
            <span>Current plan</span>
            <span className={cx("plan-status", complete ? "is-complete" : "is-active")}>{complete ? "Complete" : "In progress"}</span>
          </div>
          <h3 className="plan-goal">{plan.goal}</h3>
        </div>
      </div>

      {plan.summary && !isCompact && <p className="plan-summary">{plan.summary}</p>}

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
          {complete && (
            <button type="button" className={cx("link-btn", isCompact && "is-active")} onClick={() => setCompact((value) => !value)}>
              <Minimize2 size={12} /> {compact ? "Show details" : "Compact view"}
            </button>
          )}
          <span className="panel-section-meta">
            {progress.total} {progress.total === 1 ? "task" : "tasks"}
          </span>
        </div>
      </div>

      <ol className="plan-task-list full">
        {plan.tasks.map((task, index) => (
          <li key={task.id}>
            <PlanTaskRow task={task} index={index} compact={isCompact} />
          </li>
        ))}
      </ol>
      {plan.tasks.length === 0 && <div className="panel-empty">No tasks were listed in this plan.</div>}

      {!isCompact && files.length > 0 && (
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

      {!isCompact && plan.risks.length > 0 && (
        <div className={cx("plan-risks", risksOpen && "is-open")}>
          <button
            type="button"
            className="plan-risks-toggle"
            onClick={() => setRisksOpen((value) => !value)}
            aria-expanded={risksOpen}
          >
            <TriangleAlert size={13} aria-hidden="true" />
            <span className="plan-risks-title">Risks ({plan.risks.length})</span>
            <ChevronDown size={14} className={cx("tool-chevron", risksOpen && "is-open")} aria-hidden="true" />
          </button>
          {risksOpen && (
            <ul>
              {plan.risks.map((risk, index) => (
                <li key={index}>{risk}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="plan-context-note">
        <ClipboardList size={15} aria-hidden="true" />
        <span>This plan is context, not a gate. Send another message in Plan mode to revise it, or choose Build mode to implement it.</span>
      </div>
    </div>
  );
}

export default PlanPanel;
