import { BookOpen, ClipboardList, FileDiff, Gauge, Layers, PanelRightClose, Users } from "lucide-react";
import type { Plan, ResearchSource, SessionChanges, SwarmState } from "@uncensoredcode/protocol";
import type { PlanTaskPatch } from "../hooks/useUncensoredCode";
import { ChangesPanel } from "./ChangesPanel";
import { ContextPanel } from "./ContextPanel";
import type { ContextPanelProps } from "./ContextPanel";
import { Mascot } from "./Mascot";
import { PlanPanel } from "./PlanPanel";
import { SourcesPanel } from "./SourcesPanel";
import { SwarmPanel, isSwarmActive } from "./SwarmParts";
import { IconButton, cx } from "./ui";

export type MissionTab = "plan" | "changes" | "sources" | "swarm" | "context";

export interface MissionPanelProps {
  open: boolean;
  tab: MissionTab;
  onTab: (tab: MissionTab) => void;
  onClose: () => void;
  plan: Plan | null;
  completedPlan: Plan | null;
  hasSession: boolean;
  swarm: SwarmState | null;
  contextPercent: number;
  contextProps: ContextPanelProps;
  changes: SessionChanges | null;
  changesLoading: boolean;
  changesError: string | null;
  changesScope: "session" | "run";
  onChangesScope: (scope: "session" | "run") => void;
  onRefreshChanges: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  busy: boolean;
  sources: ResearchSource[];
}

export function MissionPanel({
  open,
  tab,
  onTab,
  onClose,
  plan,
  completedPlan,
  hasSession,
  swarm,
  contextPercent,
  contextProps,
  changes,
  changesLoading,
  changesError,
  changesScope,
  onChangesScope,
  onRefreshChanges,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  busy,
  sources,
}: MissionPanelProps) {
  const swarmActive = Boolean(swarm && isSwarmActive(swarm.status));
  const contextHigh = contextPercent >= 0.8;
  const changedCount = changes?.files.length ?? 0;

  return (
    <aside className={cx("mission-panel", open && "is-open")} aria-label="Session panel">
      <div className="mission-head">
        <div className="mission-title">
          <span className="mission-title-icon">
            <Layers size={16} aria-hidden="true" />
          </span>
          <span>Session</span>
        </div>
        <IconButton label="Hide session panel" onClick={onClose}>
          <PanelRightClose size={18} />
        </IconButton>
      </div>

      <div className="mission-tabs" role="tablist" aria-label="Session views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "plan"}
          className={cx("mission-tab", tab === "plan" && "is-active")}
          onClick={() => onTab("plan")}
          title="Plan"
        >
          <ClipboardList size={15} aria-hidden="true" />
          <span>Plan</span>
          {plan ? (
            <span className="tab-dot is-blue" aria-hidden="true" />
          ) : completedPlan ? (
            <span className="tab-dot is-green" aria-hidden="true" />
          ) : null}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "changes"}
          className={cx("mission-tab", tab === "changes" && "is-active")}
          onClick={() => onTab("changes")}
          title="Changed files and diffs"
        >
          <FileDiff size={15} aria-hidden="true" />
          <span>Changes</span>
          {changedCount > 0 && <span className="tab-count">{changedCount}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "sources"}
          className={cx("mission-tab", tab === "sources" && "is-active")}
          onClick={() => onTab("sources")}
          title="Web searches and sources"
        >
          <BookOpen size={15} aria-hidden="true" />
          <span>Sources</span>
          {sources.length > 0 && <span className="tab-count">{sources.length}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "swarm"}
          className={cx("mission-tab", tab === "swarm" && "is-active")}
          onClick={() => onTab("swarm")}
          title="Swarm"
        >
          <Users size={15} aria-hidden="true" />
          <span>Swarm</span>
          {swarm && <span className={cx("tab-dot", swarmActive ? "is-blue is-pulsing" : swarm.status === "done" ? "is-green" : "is-red")} aria-hidden="true" />}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "context"}
          className={cx("mission-tab", tab === "context" && "is-active")}
          onClick={() => onTab("context")}
          title="Context"
        >
          <Gauge size={15} aria-hidden="true" />
          <span>Context</span>
          {contextProps.session && (
            <span className={cx("tab-percent", contextHigh && "is-high")}>{Math.round(contextPercent * 100)}%</span>
          )}
        </button>
      </div>

      <div className="mission-body">
        {tab === "changes" && (
          <ChangesPanel
            changes={changes}
            loading={changesLoading}
            error={changesError}
            scope={changesScope}
            onScope={onChangesScope}
            onRefresh={onRefreshChanges}
            onUndo={onUndo}
            onRedo={onRedo}
            canUndo={canUndo}
            canRedo={canRedo}
            hasSession={hasSession}
            busy={busy}
          />
        )}

        {tab === "sources" && <SourcesPanel sources={sources} />}

        {tab === "plan" && <PlanPanel plan={plan} completedPlan={completedPlan} hasSession={hasSession} />}

        {tab === "swarm" &&
          (swarm ? (
            <SwarmPanel swarm={swarm} />
          ) : (
            <div className="panel-empty-state">
              <Mascot state="swarming" size={104} grain={0.2} />
              <h3>No swarm yet</h3>
              <p>
                Switch the composer to <strong>Swarm</strong> and give UncensoredCode a goal. It splits the work into lanes, runs several
                workers in parallel on isolated branches, then integrates the result.
              </p>
            </div>
          ))}

        {tab === "context" && <ContextPanel {...contextProps} />}
      </div>
    </aside>
  );
}

export default MissionPanel;
