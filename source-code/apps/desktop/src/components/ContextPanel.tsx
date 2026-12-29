import { useEffect, useState } from "react";
import {
  Archive,
  ArrowRight,
  CircleCheck,
  Coins,
  History,
  MessageSquare,
  Pin,
  Plus,
  Redo2,
  RotateCcw,
  Sparkles,
  Undo2,
  X,
} from "lucide-react";
import type { CompactionRecord, Plan, Session } from "@uncensoredcode/protocol";
import type { ContextEstimate } from "../lib/context";
import { formatCost, formatDateTime, formatTime, formatTokens, relativeTime } from "../lib/format";
import { Mascot } from "./Mascot";
import type { MascotState } from "./Mascot";
import { Badge, Spinner, cx } from "./ui";

export interface ContextPanelProps {
  session: Session | null;
  context: ContextEstimate | null;
  plan: Plan | null;
  compactThreshold: number;
  liveCompacting: boolean;
  mascotState: MascotState;
  busy: boolean;
  compacting: boolean;
  onCompact: (instructions?: string) => Promise<boolean>;
  onOpenPlan: () => void;
  onSetPinnedFacts: (facts: string[]) => void;
  onUndo: () => void;
  onRedo: () => void;
}

function listBlock(title: string, items: string[], tone?: "blue" | "green" | "amber" | "neutral") {
  if (!items || items.length === 0) return null;
  return (
    <div className="compaction-list">
      <div className="mini-label">{title}</div>
      <ul className={tone ? `tone-${tone}` : undefined}>
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function CompactionCard({ record }: { record: CompactionRecord }) {
  const saved = Math.max(0, record.beforeTokens - record.afterTokens);
  const savedPercent = record.beforeTokens > 0 ? Math.round((saved / record.beforeTokens) * 100) : 0;
  const summary = record.summary;
  return (
    <div className="compaction-card">
      <div className="compaction-head">
        <div className="compaction-title">
          <span className="compaction-icon">
            <Archive size={15} aria-hidden="true" />
          </span>
          <div>
            <div className="compaction-name">Context compacted</div>
            <div className="compaction-time">
              {record.reason === "auto" ? "Automatic" : "Manual"} · {formatDateTime(record.createdAt)}
            </div>
          </div>
        </div>
        <Badge tone="green">−{savedPercent}%</Badge>
      </div>
      <div className="compaction-stats">
        <div>
          <span className="mini-label">Before</span>
          <strong>{formatTokens(record.beforeTokens)}</strong>
        </div>
        <ArrowRight size={14} aria-hidden="true" />
        <div>
          <span className="mini-label">After</span>
          <strong>{formatTokens(record.afterTokens)}</strong>
        </div>
        <div>
          <span className="mini-label">Messages</span>
          <strong>−{record.removedMessageCount}</strong>
        </div>
      </div>
      {summary && (
        <div className="compaction-body">
          {summary.goal && (
            <div className="compaction-goal">
              <div className="mini-label">Goal</div>
              <p>{summary.goal}</p>
            </div>
          )}
          {summary.constraints.length > 0 && (
            <div className="compaction-list">
              <div className="mini-label">Constraints</div>
              <ul>
                {summary.constraints.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            </div>
          )}
          {listBlock("Decisions", summary.decisions)}
          {summary.files.length > 0 && (
            <div className="compaction-list">
              <div className="mini-label">Files</div>
              <div className="chip-row">
                {summary.files.map((file) => (
                  <code key={file} className="file-chip">
                    {file}
                  </code>
                ))}
              </div>
            </div>
          )}
          {listBlock("Changes", summary.changes)}
          {listBlock("Tests", summary.tests, "green")}
          {listBlock("Open tasks", summary.openTasks, "amber")}
          {listBlock("Key facts", summary.keyFacts)}
        </div>
      )}
    </div>
  );
}

export function ContextPanel({
  session,
  context,
  plan,
  compactThreshold,
  liveCompacting,
  mascotState,
  busy,
  compacting,
  onCompact,
  onOpenPlan,
  onSetPinnedFacts,
  onUndo,
  onRedo,
}: ContextPanelProps) {
  const [instructions, setInstructions] = useState("");
  const [showInstructions, setShowInstructions] = useState(false);
  const [newFact, setNewFact] = useState("");
  const [busyAction, setBusyAction] = useState<"compact" | "facts" | null>(null);

  useEffect(() => {
    setInstructions("");
    setShowInstructions(false);
    setNewFact("");
  }, [session?.id]);

  if (!session || !context) {
    return (
      <div className="panel-empty-state">
        <Mascot state="idle" size={104} grain={0.1} />
        <h3>Nothing in the context yet</h3>
        <p>Once a session starts, you&apos;ll see context usage, cost, compactions, pinned facts and checkpoints here.</p>
      </div>
    );
  }

  const usage = session.usage;
  const cost = usage?.costUsd ?? 0;
  const compactions = session.compactions ?? [];
  const lastCompaction = compactions.length > 0 ? compactions[compactions.length - 1] : null;
  const facts = session.pinnedFacts ?? [];
  const checkpoints = session.checkpoints ?? [];
  const high = context.percent >= 0.8;
  const crit = context.percent >= 0.92;

  const runCompact = async () => {
    setBusyAction("compact");
    const ok = await onCompact(instructions.trim() || undefined);
    setBusyAction(null);
    if (ok) {
      setInstructions("");
      setShowInstructions(false);
    }
  };

  const addFact = () => {
    const value = newFact.trim();
    if (!value || facts.includes(value)) return;
    setNewFact("");
    onSetPinnedFacts([...facts, value]);
  };

  const compactDisabled = busy || compacting || busyAction === "compact";
  const usedPercent = Math.round(context.percent * 100);

  return (
    <div className="context-panel">
      <div className={cx("context-hero", high && "is-high", crit && "is-critical")}>
        <Mascot state={mascotState} size={104} grain={context.percent} />
        <div className="context-hero-text">
          <div className="mini-label">Context window</div>
          <div className="context-percent">
            {usedPercent}
            <span>%</span>
          </div>
          <div className="context-tokens">
            {formatTokens(context.usedTokens)} of {formatTokens(context.windowTokens)} tokens
            {context.estimated ? " · estimated" : ""}
          </div>
        </div>
      </div>

      <div className={cx("grain-meter", high && "is-high", crit && "is-critical")} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={usedPercent} aria-label="Context usage">
        <span className="grain-meter-fill" style={{ width: `${Math.max(usedPercent, 2)}%` }} />
        <span className="grain-meter-threshold" style={{ left: `${Math.min(97, Math.max(3, compactThreshold * 100))}%` }} title="Automatic compaction threshold" />
      </div>
      <div className="context-meter-scale">
        <span>0</span>
        <span>auto-compact at {Math.round(compactThreshold * 100)}%</span>
        <span>{formatTokens(context.windowTokens)}</span>
      </div>

      <div className="stat-grid">
        <div className="stat-card">
          <span className="stat-icon tone-blue">
            <Coins size={15} aria-hidden="true" />
          </span>
          <div>
            <span className="mini-label">Cost</span>
            <strong>{formatCost(usage?.costUsd ?? 0)}</strong>
          </div>
        </div>
        <div className="stat-card">
          <span className="stat-icon tone-violet">
            <Sparkles size={15} aria-hidden="true" />
          </span>
          <div>
            <span className="mini-label">In context</span>
            <strong>{formatTokens(context.usedTokens)}</strong>
          </div>
        </div>
        <div className="stat-card">
          <span className="stat-icon tone-green">
            <Archive size={15} aria-hidden="true" />
          </span>
          <div>
            <span className="mini-label">Compactions</span>
            <strong>{compactions.length}</strong>
          </div>
        </div>
        <div className="stat-card">
          <span className="stat-icon tone-neutral">
            <MessageSquare size={15} aria-hidden="true" />
          </span>
          <div>
            <span className="mini-label">Messages</span>
            <strong>{session.messages.length || session.messageCount}</strong>
          </div>
        </div>
      </div>

      <div className="context-usage-line">
        <span>Session totals</span>
        <span>In {formatTokens(usage?.inputTokens ?? 0)}</span>
        <span>Out {formatTokens(usage?.outputTokens ?? 0)}</span>
        {usage?.reasoningTokens ? <span>Reasoning {formatTokens(usage.reasoningTokens)}</span> : null}
        {usage?.cachedInputTokens ? <span>Cached {formatTokens(usage.cachedInputTokens)}</span> : null}
        {cost > 0 ? <span>{formatCost(cost)} spent</span> : <span>No cost recorded</span>}
      </div>

      <div className="context-card">
        <div className="context-card-head">
          <div>
            <div className="mini-label">Compaction</div>
            <div className="context-card-title">Shrink the context, keep the essentials</div>
          </div>
          <Badge tone={compactions.length > 0 ? "green" : "neutral"}>{compactions.length} saved</Badge>
        </div>
        <p className="context-card-desc">
          UncensoredCode summarizes the conversation into decisions, files, tests and open tasks so you can keep working in long sessions.
        </p>
        {showInstructions && (
          <textarea
            className="textarea"
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            placeholder="Optional instructions, e.g. “Keep the API details and the failing test output”"
            rows={2}
            disabled={busyAction === "compact"}
          />
        )}
        <div className="context-card-actions">
          <button type="button" className="btn btn-primary" onClick={() => void runCompact()} disabled={compactDisabled}>
            {busyAction === "compact" || liveCompacting ? <Spinner size={14} /> : <Archive size={15} />}
            {liveCompacting ? "Compacting…" : "Compact now"}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setShowInstructions((value) => !value)}
            disabled={busyAction === "compact"}
          >
            {showInstructions ? "Hide instructions" : "Add instructions"}
          </button>
        </div>
        {busy && !compacting && <div className="context-note">UncensoredCode is working — compaction works best once the current run is idle.</div>}
      </div>

      {lastCompaction ? (
        <div className="panel-block">
          <div className="panel-section-head">
            <span className="mini-label">Last compaction</span>
            <span className="panel-section-meta">{compactions.length} total</span>
          </div>
          <CompactionCard record={lastCompaction} />
        </div>
      ) : (
        <div className="context-empty-note">
          <Archive size={15} aria-hidden="true" />
          <span>No compactions yet. Automatic compaction keeps long sessions inside the context window.</span>
        </div>
      )}

      <div className="panel-block">
        <div className="panel-section-head">
          <span className="mini-label">Plan</span>
          {plan ? <Badge tone="blue">Current plan</Badge> : <Badge tone="neutral">None</Badge>}
        </div>
        {plan ? (
          <button type="button" className="context-plan-link" onClick={onOpenPlan}>
            <span className="context-plan-goal">{plan.goal}</span>
            <span className="link-btn">
              Open plan <ArrowRight size={13} />
            </span>
          </button>
        ) : (
          <p className="context-card-desc">No plan for this session yet. Use Plan mode to draft one.</p>
        )}
      </div>

      <div className="panel-block">
        <div className="panel-section-head">
          <span className="mini-label">Pinned facts</span>
          <span className="panel-section-meta">{facts.length} pinned</span>
        </div>
        {facts.length > 0 ? (
          <ul className="fact-list">
            {facts.map((fact, index) => (
              <li key={`${index}-${fact}`}>
                <Pin size={12} aria-hidden="true" />
                <span>{fact}</span>
                <button
                  type="button"
                  className="fact-remove"
                  aria-label={`Remove fact: ${fact}`}
                  onClick={() => onSetPinnedFacts(facts.filter((_, i) => i !== index))}
                >
                  <X size={13} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="context-card-desc">Pin facts you want UncensoredCode to remember across compactions.</p>
        )}
        <div className="fact-add">
          <input
            className="input"
            value={newFact}
            onChange={(event) => setNewFact(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addFact();
              }
            }}
            placeholder="e.g. Use bun, never npm"
            aria-label="New pinned fact"
            disabled={busyAction === "facts"}
          />
          <button type="button" className="btn btn-secondary btn-sm" onClick={addFact} disabled={!newFact.trim()}>
            <Plus size={14} /> Pin
          </button>
        </div>
      </div>

      <div className="panel-block">
        <div className="panel-section-head">
          <span className="mini-label">History & checkpoints</span>
          <span className="panel-section-meta">{checkpoints.length} checkpoints</span>
        </div>
        <div className="history-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onUndo} disabled={busy}>
            <Undo2 size={14} /> Undo
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRedo} disabled={busy}>
            <Redo2 size={14} /> Redo
          </button>
          {session.undoneCount > 0 && (
            <span className="history-note">
              <RotateCcw size={12} /> {session.undoneCount} step{session.undoneCount === 1 ? "" : "s"} undone
            </span>
          )}
        </div>
        {checkpoints.length > 0 ? (
          <ul className="checkpoint-list">
            {[...checkpoints].reverse().slice(0, 8).map((checkpoint) => (
              <li key={checkpoint.id}>
                <History size={13} aria-hidden="true" />
                <span className="checkpoint-label">{checkpoint.label}</span>
                <span className="checkpoint-time" title={formatDateTime(checkpoint.createdAt)}>
                  {formatTime(checkpoint.createdAt)} · {relativeTime(checkpoint.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="context-card-desc">Checkpoints appear after UncensoredCode changes files, so you can undo a run safely.</p>
        )}
      </div>
    </div>
  );
}

export default ContextPanel;
