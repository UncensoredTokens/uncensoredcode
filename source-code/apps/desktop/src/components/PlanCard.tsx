import { useState } from "react";
import { ArrowRight, ChevronDown, CircleCheck, ClipboardList, TriangleAlert } from "lucide-react";
import type { Plan } from "@uncensoredcode/protocol";
import { PlanTaskRow, collectPlanFiles, planProgress } from "./PlanParts";
import { cx } from "./ui";

export interface PlanCardProps {
  plan: Plan;
  onOpenPlan: () => void;
  onOpenContext: () => void;
}

export function PlanCard({ plan, onOpenPlan, onOpenContext }: PlanCardProps) {
  const [risksOpen, setRisksOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const progress = planProgress(plan);
  const files = collectPlanFiles(plan);
  const complete = progress.total > 0 && progress.done === progress.total;
  const current = progress.active ?? progress.next;
  const hasLongSummary = Boolean(plan.summary && plan.summary.trim().length > 180);

  return (
    <section className={cx("plan-card", complete && "is-complete")} aria-label="Current plan">
      <div className="plan-card-head">
        <div className="plan-head-icon">{complete ? <CircleCheck size={17} aria-hidden="true" /> : <ClipboardList size={17} aria-hidden="true" />}</div>
        <div className="plan-head-text">
          <div className="plan-kicker">
            <span>Plan</span>
            <span className={cx("plan-status", complete ? "is-complete" : "is-active")}>{complete ? "Complete" : "In progress"}</span>
          </div>
          <h3 className="plan-goal">{plan.goal}</h3>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenPlan}>
          Open plan <ArrowRight size={13} />
        </button>
      </div>

      {plan.summary && (
        <div className="plan-summary-wrap">
          <p className={cx("plan-summary", hasLongSummary && !summaryOpen && "is-clamped")}>{plan.summary}</p>
          {hasLongSummary && (
            <button type="button" className="plan-inline-toggle" onClick={() => setSummaryOpen((value) => !value)}>
              {summaryOpen ? "Show less" : "Show more"}
            </button>
          )}
        </div>
      )}

      <div className="plan-progress">
        <div className="plan-progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent}>
          <span style={{ width: `${Math.max(progress.percent, 2)}%` }} />
        </div>
        <span className="plan-progress-text">
          {progress.done}/{progress.total} done
        </span>
      </div>

      {current && (
        <div className="plan-current">
          <span className="plan-current-dot" aria-hidden="true" />
          <span>
            {progress.active ? "Working on" : "Next"}: <strong>{current.title}</strong>
          </span>
        </div>
      )}

      <ol className="plan-task-list compact">
        {plan.tasks.map((task, index) => (
          <li key={task.id}>
            <PlanTaskRow task={task} index={index} compact />
          </li>
        ))}
      </ol>

      {plan.risks.length > 0 && (
        <div className={cx("plan-risks", risksOpen && "is-open")}>
          <button
            type="button"
            className="plan-risks-toggle"
            onClick={() => setRisksOpen((value) => !value)}
            aria-expanded={risksOpen}
          >
            <TriangleAlert size={13} aria-hidden="true" />
            <span className="plan-risks-title">
              Risks ({plan.risks.length})
            </span>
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

      <div className="plan-card-foot">
        <span className="plan-foot-note">
          {files.length} {files.length === 1 ? "file" : "files"} in scope · {progress.percent}% complete
        </span>
        <button type="button" className="link-btn" onClick={onOpenContext}>
          Context &amp; progress
        </button>
      </div>
    </section>
  );
}

export default PlanCard;
