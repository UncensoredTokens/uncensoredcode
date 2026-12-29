import { useEffect, useState } from "react";
import { Check, ChevronRight, FolderOpen, ShieldAlert, ShieldCheck, X, Zap } from "lucide-react";
import type { PermissionToolName, ProviderPermissions, Session, SessionAccess } from "@uncensoredcode/protocol";
import { Modal, Spinner, cx } from "./ui";

export const ACCESS_TOOL_INFO: Record<PermissionToolName, { label: string; description: string }> = {
  bash: { label: "Commands", description: "Run terminal commands (bash)" },
  edit: { label: "Edits", description: "Edit existing files (edit)" },
  write: { label: "Writes", description: "Create or overwrite files (write)" },
  read: { label: "Reads", description: "Read files (read)" },
  glob: { label: "File lists", description: "List files (glob)" },
  grep: { label: "Search", description: "Search file contents (grep)" },
  web_search: { label: "Web search", description: "Search the public internet (web_search)" },
  web_fetch: { label: "Web pages", description: "Read public web pages (web_fetch)" },
};

const ACCESS_OPTIONS: Array<{ value: SessionAccess; title: string; description: string; icon: typeof ShieldCheck }> = [
  {
    value: "ask",
    title: "Ask",
    description: "Follow your tool settings. Read-only tools run automatically; edits and commands wait for your approval.",
    icon: ShieldCheck,
  },
  {
    value: "full",
    title: "Full Access",
    description: "Let UncensoredCode run commands, edits, and writes in this session without asking. Explicit Deny rules in Settings still apply.",
    icon: Zap,
  },
];

const LEVEL_LABEL: Record<ProviderPermissions[keyof ProviderPermissions], string> = {
  allow: "Allow",
  ask: "Ask",
  deny: "Deny",
};

export interface PermissionsDialogProps {
  open: boolean;
  session: Session | null;
  permissions: ProviderPermissions;
  onClose: () => void;
  onSetAccess: (access: SessionAccess) => Promise<boolean>;
  onSetApprovedTools: (tools: PermissionToolName[]) => Promise<boolean>;
  onSetOutsideDirectories: (directories: string[]) => Promise<boolean>;
  onOpenSettings: () => void;
}

export function PermissionsDialog({ open, session, permissions, onClose, onSetAccess, onSetApprovedTools, onSetOutsideDirectories, onOpenSettings }: PermissionsDialogProps) {
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => {
    if (!open) setPending(null);
  }, [open]);

  const access: SessionAccess = session?.access === "full" ? "full" : "ask";
  const grants = session?.approvedTools ?? [];
  const outsideFolders = session?.outsideDirectories ?? [];

  const chooseAccess = async (next: SessionAccess) => {
    if (!session || pending) return;
    if (next === access) return;
    setPending(`access:${next}`);
    await onSetAccess(next);
    setPending(null);
  };

  const revoke = async (tool: PermissionToolName) => {
    if (!session || pending) return;
    setPending(`tool:${tool}`);
    await onSetApprovedTools(grants.filter((item) => item !== tool));
    setPending(null);
  };

  const revokeFolder = async (directory: string) => {
    if (!session || pending) return;
    setPending(`dir:${directory}`);
    await onSetOutsideDirectories(outsideFolders.filter((item) => item !== directory));
    setPending(null);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Access"
      subtitle="Decide what UncensoredCode can do in this session without asking."
      size="sm"
      className="access-modal"
      footer={
        <>
          <span className="access-foot-note">{session ? `Session access: ${access === "full" ? "Full Access" : "Ask"}` : "No open session"}</span>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      {session ? (
        <div className="access-body">
          <div className="access-options" role="radiogroup" aria-label="Session access">
            {ACCESS_OPTIONS.map((option) => {
              const active = access === option.value;
              const Icon = option.icon;
              const saving = pending === `access:${option.value}`;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={cx("access-option", `is-${option.value}`, active && "is-active")}
                  onClick={() => void chooseAccess(option.value)}
                  disabled={Boolean(pending)}
                >
                  <span className="access-option-icon">{saving ? <Spinner size={16} /> : <Icon size={17} aria-hidden="true" />}</span>
                  <span className="access-option-text">
                    <span className="access-option-title">
                      {option.title}
                      {active && (
                        <span className="access-option-check">
                          <Check size={13} aria-hidden="true" /> On
                        </span>
                      )}
                    </span>
                    <span className="access-option-desc">{option.description}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <section className="access-section" aria-label="Allowed for this session">
            <div className="access-section-head">
              <h3 className="access-section-title">Allowed for this session</h3>
              <span className="access-section-count">{grants.length}</span>
            </div>
            {grants.length === 0 ? (
              <p className="access-empty">
                Nothing yet. On an approval card, choose <strong>Allow … for this session</strong> to add a tool here for the rest of this session.
              </p>
            ) : (
              <ul className="access-grant-list">
                {grants.map((tool) => {
                  const info = ACCESS_TOOL_INFO[tool] ?? { label: tool, description: tool };
                  const saving = pending === `tool:${tool}`;
                  return (
                    <li key={tool} className="access-grant">
                      <span className="access-grant-icon">
                        <ShieldAlert size={14} aria-hidden="true" />
                      </span>
                      <span className="access-grant-text">
                        <span className="access-grant-title">
                          {info.label} <code>{tool}</code>
                        </span>
                        <span className="access-grant-desc">{info.description} without asking until this session ends</span>
                      </span>
                      <button type="button" className="access-revoke" onClick={() => void revoke(tool)} disabled={Boolean(pending)} aria-label={`Revoke ${tool} approval for this session`}>
                        {saving ? <Spinner size={13} /> : <X size={13} aria-hidden="true" />}
                        Revoke
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="access-hint">
              A session grant applies to every run and workspace subagent in this session. Revoking it makes that tool ask again. New sessions always start in Ask.
            </p>
          </section>

          <section className="access-section" aria-label="Outside folders">
            <div className="access-section-head">
              <h3 className="access-section-title">Outside folders</h3>
              <span className="access-section-count">{outsideFolders.length}</span>
            </div>
            {outsideFolders.length === 0 ? (
              <p className="access-empty">
                None. When the model asks for a folder outside the workspace, allowing it gives this session full access to that folder (and everything inside it) until you revoke it here. Full Access skips that prompt.
              </p>
            ) : (
              <ul className="access-grant-list">
                {outsideFolders.map((directory) => {
                  const saving = pending === `dir:${directory}`;
                  return (
                    <li key={directory} className="access-grant is-folder">
                      <span className="access-grant-icon access-grant-folder">
                        <FolderOpen size={14} aria-hidden="true" />
                      </span>
                      <span className="access-grant-text">
                        <span className="access-grant-title access-grant-path" title={directory}>
                          {directory}
                        </span>
                        <span className="access-grant-desc">Full access for read, write, edit, glob, and grep in this folder this session</span>
                      </span>
                      <button
                        type="button"
                        className="access-revoke"
                        onClick={() => void revokeFolder(directory)}
                        disabled={Boolean(pending)}
                        aria-label={`Revoke access to ${directory}`}
                      >
                        {saving ? <Spinner size={13} /> : <X size={13} aria-hidden="true" />}
                        Revoke
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="access-section access-global" aria-label="Global defaults">
            <div className="access-global-row">
              <div className="access-global-text">
                <span className="access-global-title">Global defaults</span>
                <span className="access-global-levels">
                  bash {LEVEL_LABEL[permissions.bash]} · edit {LEVEL_LABEL[permissions.edit]} · write {LEVEL_LABEL[permissions.write]}
                </span>
              </div>
              <button
                type="button"
                className="access-global-link"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
              >
                Settings <ChevronRight size={13} aria-hidden="true" />
              </button>
            </div>
          </section>
        </div>
      ) : (
        <div className="access-body">
          <p className="access-empty">Open or start a session to choose Ask or Full Access for it. Global tool defaults live in Settings.</p>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
          >
            Open Settings → Permissions
          </button>
        </div>
      )}
    </Modal>
  );
}

export default PermissionsDialog;
