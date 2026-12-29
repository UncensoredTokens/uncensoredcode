import { ArrowRight, FolderOpen, Plug } from "lucide-react";
import type { ProviderSummary } from "@uncensoredcode/protocol";
import { Mascot } from "./Mascot";
import { cx } from "./ui";

export interface EmptyStateProps {
  hasSession: boolean;
  providers: ProviderSummary[];
  workspace?: string;
  onChooseWorkspace: () => void;
  onOpenProviders: () => void;
}

export function EmptyState({ hasSession, providers, workspace, onChooseWorkspace, onOpenProviders }: EmptyStateProps) {
  const hasProvider = providers.length > 0;
  const connectedSummary = !hasProvider ? "" : providers.length === 1 ? `${providers[0].name} connected` : `${providers[0].name} + ${providers.length - 1} more connected`;
  const providerNames = providers.map((provider) => provider.name).join(", ");

  return (
    <div className="home">
      <div className="home-hero">
        <div className="home-copy">
          <div className="hero-kicker">{hasSession ? "Fresh session · ready when you are" : "Open-source coding agent"}</div>
          <h1 className="home-title">
            Build anything.
            <br />
            Keep the <em>whole</em> codebase.
          </h1>
          <p className="home-sub">
            An open-source coding agent by UncensoredTokens.com. Connect any model provider, then tell UncensoredCode what to build.
          </p>

          {!hasProvider ? (
            <div className="home-provider-setup">
              <button type="button" className="btn btn-primary home-provider-cta" onClick={onOpenProviders}>
                <Plug size={15} aria-hidden="true" />
                Choose a provider
                <ArrowRight size={15} aria-hidden="true" />
              </button>
              <span className="home-provider-hint">Step 1 · Connect a model provider — paste an API key for cloud models or connect a local server. Free and open source, no telemetry.</span>
            </div>
          ) : (
            <>
              <button type="button" className={cx("home-workspace", workspace && "is-set")} onClick={onChooseWorkspace}>
                <span className="home-workspace-icon">
                  <FolderOpen size={17} aria-hidden="true" />
                </span>
                <span className="home-workspace-text">
                  <span className="home-workspace-label">{workspace ? "Project folder" : "Choose a project folder"}</span>
                  <span className="home-workspace-path">{workspace ?? "Step 2 · Pick where UncensoredCode should read, edit, and run commands."}</span>
                </span>
                <span className="home-workspace-action">
                  {workspace ? "Change" : "Browse"} <ArrowRight size={14} aria-hidden="true" />
                </span>
              </button>
              <div className="home-connected-line" title={providerNames}>
                <span className="home-connected-dot" aria-hidden="true" />
                <span className="home-connected-text">{connectedSummary}</span>
                <button type="button" className="btn btn-outline btn-sm" onClick={onOpenProviders}>
                  Manage providers
                </button>
              </div>
            </>
          )}
        </div>

        <div className="home-mascot">
          <Mascot state={hasProvider ? "idle" : "waiting"} size="lg" grain={0.24} />
        </div>
      </div>
    </div>
  );
}

export default EmptyState;
