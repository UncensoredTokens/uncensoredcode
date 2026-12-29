import { ArrowRight, CircleCheck, GitBranch, Layers, Timer, TriangleAlert, Users } from "lucide-react";
import type { SwarmState, SwarmStatus, SwarmWorker, SwarmWorkerStatus } from "@uncensoredcode/protocol";
import { swarmProgress } from "../lib/context";
import { formatCost, formatDuration, formatTime, formatTokens, shortPath, truncate } from "../lib/format";
import { Mascot } from "./Mascot";
import type { MascotState } from "./Mascot";
import { Badge, Spinner, cx } from "./ui";
import type { BadgeTone } from "./ui";

export const SWARM_STATUS_LABEL: Record<SwarmStatus, string> = {
  planning: "Planning",
  running: "Running",
  integrating: "Integrating",
  done: "Done",
  partial: "Partial",
  failed: "Failed",
  cancelled: "Cancelled",
};

export const WORKER_STATUS_LABEL: Record<SwarmWorkerStatus, string> = {
  queued: "Queued",
  running: "Running",
  done: "Done",
  failed: "Failed",
  conflict: "Conflict",
  cancelled: "Cancelled",
  blocked: "Blocked",
};

export function isSwarmActive(status: SwarmStatus): boolean {
  return status === "planning" || status === "running" || status === "integrating";
}

export function swarmTone(status: SwarmStatus): BadgeTone {
  if (status === "done") return "green";
  if (status === "failed") return "red";
  if (status === "partial" || status === "cancelled") return "amber";
  if (status === "integrating") return "blue";
  return "blue";
}

export function swarmMascotState(status: SwarmStatus): MascotState {
  if (status === "done") return "success";
  if (status === "failed") return "error";
  if (status === "cancelled" || status === "partial") return "idle";
  return "swarming";
}

export function workerTone(status: SwarmWorkerStatus): BadgeTone {
  if (status === "done") return "green";
  if (status === "running") return "blue";
  if (status === "failed" || status === "conflict") return "red";
  if (status === "blocked") return "amber";
  return "neutral";
}

export function workerMascotState(status: SwarmWorkerStatus): MascotState {
  if (status === "running") return "running";
  if (status === "done") return "success";
  if (status === "failed" || status === "conflict") return "error";
  if (status === "blocked" || status === "queued") return "waiting";
  return "idle";
}

function durationOf(swarm: SwarmState): string {
  const start = new Date(swarm.startedAt).getTime();
  const end = swarm.finishedAt ? new Date(swarm.finishedAt).getTime() : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end)) return "";
  return formatDuration(Math.max(0, end - start));
}

export function SwarmBanner({ swarm, onOpenSwarm }: { swarm: SwarmState; onOpenSwarm: () => void }) {
  const active = isSwarmActive(swarm.status);
  const progress = swarmProgress(swarm);
  const percent = progress.total === 0 ? 0 : Math.round((progress.done / progress.total) * 100);
  const summaryRepeatsError = swarm.status === "failed" || Boolean(swarm.error && swarm.summary?.includes(swarm.error));

  return (
    <section className={cx("swarm-banner", active && "is-active", `swarm-${swarm.status}`)} aria-label="Swarm run">
      <div className="swarm-banner-top">
        <div className="swarm-banner-mascot">
          <Mascot state={swarmMascotState(swarm.status)} size={62} grain={progress.total ? progress.done / progress.total : 0.35} />
        </div>
        <div className="swarm-banner-text">
          <div className="swarm-kicker">
            <Users size={13} aria-hidden="true" /> Swarm run
            <Badge tone={swarmTone(swarm.status)}>{SWARM_STATUS_LABEL[swarm.status]}</Badge>
          </div>
          <div className="swarm-goal">{swarm.goal}</div>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenSwarm}>
          Inspect swarm <ArrowRight size={14} />
        </button>
      </div>

      <div className="swarm-banner-progress">
        <div className="plan-progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <span style={{ width: `${Math.max(percent, active ? 6 : 0)}%` }} />
        </div>
        <span className="swarm-progress-text">
          {progress.done}/{progress.total} workers done
          {progress.running > 0 ? ` · ${progress.running} running` : ""}
          {progress.failed > 0 ? ` · ${progress.failed} need attention` : ""}
        </span>
      </div>

      {swarm.workers.length > 0 && (
        <div className="swarm-lane-strip">
          {swarm.workers.slice(0, 8).map((worker) => (
            <div key={worker.id} className={cx("swarm-mini", `worker-${worker.status}`)} title={`${worker.title} · ${WORKER_STATUS_LABEL[worker.status]}`}>
              <Mascot state={workerMascotState(worker.status)} size={34} grain={worker.status === "done" ? 1 : 0.4} decorative />
              <span className="swarm-mini-title">{worker.title}</span>
            </div>
          ))}
          {swarm.workers.length > 8 && <span className="swarm-mini-more">+{swarm.workers.length - 8}</span>}
        </div>
      )}

      {swarm.summary && !active && !summaryRepeatsError && <p className="swarm-banner-summary">{swarm.summary}</p>}
      {swarm.error && (
        <div className="swarm-banner-error">
          <TriangleAlert size={14} aria-hidden="true" /> {swarm.error}
        </div>
      )}
      {active && (
        <div className="swarm-banner-foot">
          <Spinner size={13} />
          <span>
            {swarm.status === "planning"
              ? "Splitting the goal into parallel tasks…"
              : swarm.status === "integrating"
                ? "Merging worker branches and checking the result…"
                : `Up to ${swarm.concurrency} workers running on isolated branches`}
          </span>
        </div>
      )}
    </section>
  );
}

function WorkerCard({
  worker,
  index,
  active,
  dependencyLabel,
}: {
  worker: SwarmWorker;
  index: number;
  active: boolean;
  dependencyLabel: (id: string) => string;
}) {
  const running = worker.status === "running";
  const usage = worker.usage;
  const tokens = usage ? Math.max(usage.totalTokens ?? 0, (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0)) : 0;
  const duration = worker.startedAt
    ? formatDuration(Math.max(0, new Date(worker.finishedAt ?? Date.now()).getTime() - new Date(worker.startedAt).getTime()))
    : "";

  return (
    <article className={cx("worker-card", `worker-${worker.status}`, running && active && "is-running")}>
      <div className="worker-rail" aria-hidden="true">
        <span className="worker-index">{String(index + 1).padStart(2, "0")}</span>
        <span className="worker-rail-line" />
      </div>
      <div className="worker-main">
        <div className="worker-head">
          <div className="worker-mascot">
            <Mascot state={workerMascotState(worker.status)} size={46} grain={worker.status === "done" ? 0.9 : running ? 0.55 : 0.3} decorative />
          </div>
          <div className="worker-titles">
            <div className="worker-role">{worker.role || "Worker"}</div>
            <h4 className="worker-title">{worker.title}</h4>
          </div>
          <Badge tone={workerTone(worker.status)}>{WORKER_STATUS_LABEL[worker.status]}</Badge>
        </div>

        {worker.description && <p className="worker-desc">{worker.description}</p>}

        {running && (
          <div className="worker-progress" aria-hidden="true">
            <span />
          </div>
        )}

        {(worker.files.length > 0 || worker.dependsOn.length > 0) && (
          <div className="worker-tags">
            {worker.files.map((file) => (
              <code key={file} className="file-chip" title={file}>
                {shortPath(file, 34)}
              </code>
            ))}
            {worker.dependsOn.map((dep) => (
              <span key={dep} className="worker-dep" title={`Waits for ${dependencyLabel(dep)}`}>
                <Layers size={11} aria-hidden="true" /> {truncate(dependencyLabel(dep), 30)}
              </span>
            ))}
          </div>
        )}

        {worker.summary && (
          <div className="worker-note is-summary">
            <CircleCheck size={13} aria-hidden="true" />
            <span>{truncate(worker.summary, 320)}</span>
          </div>
        )}
        {worker.error && (
          <div className="worker-note is-error">
            <TriangleAlert size={13} aria-hidden="true" />
            <span>{worker.error}</span>
          </div>
        )}

        <div className="worker-foot">
          {worker.branch ? (
            <span className="worker-meta mono" title={worker.worktree ?? worker.branch}>
              <GitBranch size={12} aria-hidden="true" /> {truncate(worker.branch, 30)}
            </span>
          ) : (
            <span className="worker-meta muted">No branch yet</span>
          )}
          {tokens > 0 && <span className="worker-meta">{formatTokens(tokens)} tok</span>}
          {usage?.costUsd !== undefined && usage.costUsd > 0 && <span className="worker-meta">{formatCost(usage.costUsd)}</span>}
          {duration && (
            <span className="worker-meta">
              <Timer size={12} aria-hidden="true" /> {duration}
            </span>
          )}
        </div>
      </div>
    </article>
  );
}

export function SwarmPanel({ swarm }: { swarm: SwarmState }) {
  const active = isSwarmActive(swarm.status);
  const progress = swarmProgress(swarm);
  const percent = progress.total === 0 ? 0 : Math.round((progress.done / progress.total) * 100);
  const summaryRepeatsError = swarm.status === "failed" || Boolean(swarm.error && swarm.summary?.includes(swarm.error));

  return (
    <div className="swarm-panel">
      <div className={cx("swarm-hero", active && "is-active")}>
        <Mascot state={swarmMascotState(swarm.status)} size={96} grain={progress.total ? progress.done / progress.total : 0.35} />
        <div className="swarm-hero-text">
          <div className="swarm-kicker">
            <Users size={13} aria-hidden="true" /> Swarm
            <Badge tone={swarmTone(swarm.status)}>{SWARM_STATUS_LABEL[swarm.status]}</Badge>
          </div>
          <h3 className="swarm-hero-goal">{swarm.goal}</h3>
          <div className="swarm-hero-meta">
            <span>
              <Users size={12} aria-hidden="true" /> {swarm.concurrency} at a time
            </span>
            <span>
              <Timer size={12} aria-hidden="true" /> {durationOf(swarm)}
            </span>
            <span>started {formatTime(swarm.startedAt)}</span>
          </div>
        </div>
      </div>

      <div className="swarm-overview">
        <div className="plan-progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <span style={{ width: `${Math.max(percent, active ? 6 : 0)}%` }} />
        </div>
        <div className="swarm-overview-stats">
          <span>
            <strong>{progress.done}</strong>/{progress.total} done
          </span>
          <span>
            <strong>{progress.running}</strong> running
          </span>
          <span className={progress.failed > 0 ? "is-warn" : undefined}>
            <strong>{progress.failed}</strong> flagged
          </span>
        </div>
      </div>

      {swarm.summary && !summaryRepeatsError && (
        <div className="swarm-summary-card">
          <div className="mini-label">Integration summary</div>
          <p>{swarm.summary}</p>
        </div>
      )}
      {swarm.error && (
        <div className="swarm-error-card">
          <TriangleAlert size={15} aria-hidden="true" />
          <div>
            <div className="mini-label">Swarm error</div>
            <p>{swarm.error}</p>
          </div>
        </div>
      )}

      <div className="worker-list">
        {swarm.workers.map((worker, index) => (
          <WorkerCard
            key={worker.id}
            worker={worker}
            index={index}
            active={active}
            dependencyLabel={(id) => swarm.workers.find((item) => item.id === id || item.taskId === id)?.title ?? id}
          />
        ))}
        {swarm.workers.length === 0 && (
          <div className="panel-empty">
            <Spinner size={16} />
            <span>{active ? "Workers are being assigned…" : "No workers were recorded for this swarm."}</span>
          </div>
        )}
      </div>
    </div>
  );
}
