import { useEffect, useState } from "react";
import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { errorMessage, type UncensoredCodeClient } from "@uncensoredcode/client";
import type { PermissionToolName, Session, SessionAccess } from "@uncensoredcode/protocol";
import { truncate } from "../../format.ts";
import { theme } from "../theme.ts";
import { ModalFrame, modalCardWidth, type Viewport } from "./ModalFrame.tsx";

const TOOL_INFO: Record<PermissionToolName, string> = {
  bash: "run terminal commands",
  edit: "edit existing files",
  write: "create or overwrite files",
  read: "read files",
  glob: "list files",
  grep: "search file contents",
  web_search: "search the web",
  web_fetch: "read web pages",
};

const ACCESS_COPY: Array<{ value: SessionAccess; label: string; description: string }> = [
  {
    value: "ask",
    label: "Ask",
    description: "Read-only tools run; edits, commands, and new outside folders wait for your approval.",
  },
  {
    value: "full",
    label: "Full Access",
    description: "Everything runs without asking, including folders outside the workspace. Explicit Deny rules still apply.",
  },
];

export interface PermissionsModalProps {
  client: UncensoredCodeClient;
  session: Session;
  viewport: Viewport;
  onSessionUpdated: (session: Session) => void;
  onClose: () => void;
}

export function PermissionsModal({ client, session, viewport, onSessionUpdated, onClose }: PermissionsModalProps) {
  const [access, setAccess] = useState<SessionAccess>(session.access === "full" ? "full" : "ask");
  const [grants, setGrants] = useState<PermissionToolName[]>(Array.isArray(session.approvedTools) ? session.approvedTools : []);
  const [folders, setFolders] = useState<string[]>(Array.isArray(session.outsideDirectories) ? session.outsideDirectories : []);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAccess(session.access === "full" ? "full" : "ask");
    setGrants(Array.isArray(session.approvedTools) ? session.approvedTools : []);
    setFolders(Array.isArray(session.outsideDirectories) ? session.outsideDirectories : []);
  }, [session.access, session.approvedTools, session.outsideDirectories]);

  const toolEnd = 2 + grants.length;
  const rows = toolEnd + folders.length;
  const safeIndex = Math.max(0, Math.min(index, rows - 1));

  const choose = async (target: number) => {
    if (busy) return;
    const safe = Math.max(0, Math.min(target, rows - 1));
    setError(null);
    if (safe <= 1) {
      const next: SessionAccess = safe === 0 ? "ask" : "full";
      if (next === access) return;
      setBusy(true);
      try {
        const updated = await client.updateSession(session.id, { access: next });
        setAccess(updated.access === "full" ? "full" : "ask");
        setGrants(Array.isArray(updated.approvedTools) ? updated.approvedTools : []);
        setFolders(Array.isArray(updated.outsideDirectories) ? updated.outsideDirectories : []);
        onSessionUpdated(updated);
      } catch (updateError) {
        setError(errorMessage(updateError));
      } finally {
        setBusy(false);
      }
      return;
    }
    if (safe < toolEnd) {
      const tool = grants[safe - 2];
      if (!tool) return;
      const nextGrants = grants.filter((item) => item !== tool);
      setBusy(true);
      try {
        const updated = await client.updateSession(session.id, { approvedTools: nextGrants });
        setGrants(Array.isArray(updated.approvedTools) ? updated.approvedTools : nextGrants);
        setFolders(Array.isArray(updated.outsideDirectories) ? updated.outsideDirectories : folders);
        setAccess(updated.access === "full" ? "full" : "ask");
        setIndex(Math.max(0, Math.min(safe, 1 + nextGrants.length + folders.length)));
        onSessionUpdated(updated);
      } catch (updateError) {
        setError(errorMessage(updateError));
      } finally {
        setBusy(false);
      }
      return;
    }
    const folder = folders[safe - toolEnd];
    if (!folder) return;
    const nextFolders = folders.filter((item) => item !== folder);
    setBusy(true);
    try {
      const updated = await client.updateSession(session.id, { outsideDirectories: nextFolders });
      setFolders(Array.isArray(updated.outsideDirectories) ? updated.outsideDirectories : nextFolders);
      setGrants(Array.isArray(updated.approvedTools) ? updated.approvedTools : grants);
      setAccess(updated.access === "full" ? "full" : "ask");
      setIndex(Math.max(0, Math.min(safe, toolEnd + nextFolders.length - 1)));
      onSessionUpdated(updated);
    } catch (updateError) {
      setError(errorMessage(updateError));
    } finally {
      setBusy(false);
    }
  };

  useKeyboard((key) => {
    if (key.eventType === "release") return;
    if (key.name === "escape") {
      key.preventDefault();
      onClose();
      return;
    }
    if (busy || key.ctrl || key.meta || key.option) return;
    if (key.name === "up" || key.name === "k") {
      key.preventDefault();
      setIndex((value) => (Math.max(0, Math.min(value, rows - 1)) - 1 + rows) % rows);
      return;
    }
    if (key.name === "down" || key.name === "j") {
      key.preventDefault();
      setIndex((value) => (Math.max(0, Math.min(value, rows - 1)) + 1) % rows);
      return;
    }
    if (key.name === "return" || key.name === "kpenter" || key.name === "space") {
      key.preventDefault();
      void choose(safeIndex);
      return;
    }
    if (key.name === "r" && safeIndex >= 2) {
      key.preventDefault();
      void choose(safeIndex);
    }
  });

  const width = modalCardWidth(viewport, 92);
  const inner = Math.max(24, width - 6);
  const activeLabel = access === "full" ? "Full Access" : "Ask";
  const footer = "↑↓ choose · enter switch / revoke · esc close";

  return (
    <ModalFrame title="Access" subtitle={activeLabel} viewport={viewport} preferredWidth={92} footer={footer}>
      <box style={{ height: 1 }} />
      <text fg={theme.textFaint} wrapMode="word">
        {truncate("Session access applies to this session only. New sessions start in Ask.", inner)}
      </text>
      <box style={{ height: 1 }} />
      {ACCESS_COPY.map((option, optionIndex) => {
        const selected = safeIndex === optionIndex;
        const active = access === option.value;
        return (
          <box key={option.value} style={{ flexDirection: "column", backgroundColor: selected ? theme.bgElevated : undefined, paddingX: 1 }}>
            <text wrapMode="none">
              <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
                {selected ? "❯ " : "  "}
              </span>
              <span fg={active ? (option.value === "full" ? theme.amber : theme.leaf) : theme.textDim}>{active ? "● " : "○ "}</span>
              <span fg={option.value === "full" ? theme.amber : theme.goldBright} attributes={TextAttributes.BOLD}>
                {option.label}
              </span>
              {active ? <span fg={theme.textFaint}>{"  · on"}</span> : null}
            </text>
            <text fg={theme.textDim} wrapMode="none">
              {"    "}
              {truncate(option.description, Math.max(12, inner - 4))}
            </text>
          </box>
        );
      })}
      <box style={{ height: 1 }} />
      <text fg={theme.textFaint} attributes={TextAttributes.BOLD} wrapMode="none">
        {`ALLOWED FOR THIS SESSION (${grants.length})`}
      </text>
      {grants.length === 0 ? (
        <text fg={theme.textDim} wrapMode="word">
          {truncate("Nothing yet. On an approval, press S (or /allow-session) to allow that tool until this session ends.", inner)}
        </text>
      ) : (
        grants.map((tool, grantIndex) => {
          const rowIndex = 2 + grantIndex;
          const selected = safeIndex === rowIndex;
          return (
            <box key={tool} style={{ backgroundColor: selected ? theme.bgElevated : undefined, paddingX: 1 }}>
              <text wrapMode="none">
                <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
                  {selected ? "❯ " : "  "}
                </span>
                <span fg={theme.amber} attributes={TextAttributes.BOLD}>
                  {tool.padEnd(10)}
                </span>
                <span fg={theme.textDim}>{` ${truncate(TOOL_INFO[tool] ?? tool, Math.max(12, inner - 26))}`}</span>
                <span fg={theme.textFaint}>{selected ? "  enter revoke" : ""}</span>
              </text>
            </box>
          );
        })
      )}
      <box style={{ height: 1 }} />
      <text fg={theme.textFaint} attributes={TextAttributes.BOLD} wrapMode="none">
        {`OUTSIDE FOLDERS (${folders.length})`}
      </text>
      {folders.length === 0 ? (
        <text fg={theme.textDim} wrapMode="word">
          {truncate("None. Allowing an outside-folder prompt gives this session full access to that folder until you revoke it here.", inner)}
        </text>
      ) : (
        folders.map((folder, folderIndex) => {
          const rowIndex = toolEnd + folderIndex;
          const selected = safeIndex === rowIndex;
          return (
            <box key={folder} style={{ backgroundColor: selected ? theme.bgElevated : undefined, paddingX: 1 }}>
              <text wrapMode="none">
                <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
                  {selected ? "❯ " : "  "}
                </span>
                <span fg={theme.info} attributes={TextAttributes.BOLD}>
                  {"folder "}
                </span>
                <span fg={theme.textDim}>{truncate(folder, Math.max(16, inner - 34))}</span>
                <span fg={theme.textFaint}>{selected ? "  enter revoke" : ""}</span>
              </text>
            </box>
          );
        })
      )}
      {error ? (
        <text fg={theme.red} wrapMode="word">
          {truncate(error, inner)}
        </text>
      ) : null}
      <box style={{ height: 1 }} />
      <text fg={theme.textFaint} wrapMode="word">
        {truncate(
          "An outside-folder grant gives full access to read, write, edit, glob, and grep inside that folder for this session. Revoke it to make the next access ask again.",
          inner,
        )}
      </text>
    </ModalFrame>
  );
}
