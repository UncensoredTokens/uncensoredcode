import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, FolderOpen, Plus, RefreshCw, Search } from "lucide-react";
import { parseSkillDocument, skillSlug } from "@uncensoredcode/protocol";
import type { CreateSkillInput, Session, SkillInfo, SkillScope, SkillsResponse } from "@uncensoredcode/protocol";
import { errorMessage } from "../api";
import type { UncensoredCodeClient } from "../api";
import type { ToastKind } from "../hooks/useUncensoredCode";
import { Badge, Modal, Spinner, Toggle, cx } from "./ui";

export interface SkillsDialogProps {
  open: boolean;
  client: UncensoredCodeClient | null;
  session: Session | null;
  workspace?: string;
  initialCreating?: boolean;
  onClose: () => void;
  onSetEnabledSkills: (skills: string[]) => Promise<boolean>;
  onToast: (kind: ToastKind, title: string, message?: string) => void;
}

export function SkillsDialog({ open, client, session, workspace, initialCreating = false, onClose, onSetEnabledSkills, onToast }: SkillsDialogProps) {
  const [data, setData] = useState<SkillsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [creating, setCreating] = useState(false);
  const [content, setContent] = useState("");
  const [scope, setScope] = useState<SkillScope>("user");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creatingBusy, setCreatingBusy] = useState(false);
  const contentRef = useRef<HTMLTextAreaElement | null>(null);
  const enabled = session?.enabledSkills ?? [];

  useEffect(() => {
    if (!open || !client) return;
    let cancelled = false;
    setError(null);
    setData(null);
    client
      .listSkills(workspace)
      .then((response) => {
        if (!cancelled) setData(response);
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        setError(errorMessage(loadError));
        setData({ skills: [], userDir: "", ...(workspace ? { projectDir: "" } : {}) });
      });
    return () => {
      cancelled = true;
    };
  }, [open, client, workspace, reloadKey]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setCreating(false);
      setContent("");
      setScope("user");
    } else if (initialCreating) {
      setCreating(true);
    }
  }, [initialCreating, open]);

  useEffect(() => {
    if (!open || !creating) return;
    const timer = window.setTimeout(() => contentRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [creating, open]);

  useEffect(() => {
    if (!open || creating) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "n" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      event.preventDefault();
      setCreating(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [creating, open]);

  const documentState = useMemo(() => {
    const trimmed = content.trim();
    const singleLine = trimmed.length > 0 && !trimmed.includes("\n") && !trimmed.startsWith("---") && !trimmed.startsWith("#");
    const parsed = parseSkillDocument(trimmed);
    const name = singleLine ? trimmed : parsed.name;
    return {
      trimmed,
      singleLine,
      name,
      slugValid: Boolean(name && skillSlug(name)),
      description: singleLine ? "Starter skill — edit SKILL.md later if you want richer guidance." : parsed.description,
      instructionsCount: singleLine ? 0 : parsed.instructions.length,
    };
  }, [content]);

  const skills = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = data?.skills ?? [];
    return needle ? list.filter((skill) => `${skill.id} ${skill.name} ${skill.description}`.toLowerCase().includes(needle)) : list;
  }, [data, query]);

  const toggle = async (skill: SkillInfo) => {
    if (!session) {
      onToast("info", "Open a session first", "Skills are enabled per session. Start or open a conversation, then toggle the skill again.");
      return;
    }
    setBusyId(skill.id);
    const next = enabled.includes(skill.id) ? enabled.filter((id) => id !== skill.id) : [...enabled, skill.id];
    const ok = await onSetEnabledSkills(next);
    setBusyId(null);
    if (ok) onToast("success", enabled.includes(skill.id) ? "Skill disabled" : "Skill enabled", skill.name);
  };

  const create = async () => {
    if (!client || !documentState.trimmed) return;
    if (!documentState.singleLine && !documentState.name) {
      onToast("warning", "Add a skill name", "Include a “# Skill name” heading or frontmatter name in the pasted document.");
      return;
    }
    if (!documentState.slugValid) {
      onToast("warning", "Use letters or numbers in the name", "Skill names need at least one letter or number.");
      return;
    }
    setCreatingBusy(true);
    try {
      const input: CreateSkillInput = {
        scope,
        ...(workspace ? { workspace } : {}),
        ...(documentState.singleLine ? { name: documentState.trimmed } : { content: documentState.trimmed }),
      };
      const created = await client.createSkill(input);
      if (session) {
        const next = enabled.includes(created.id) ? enabled : [...enabled, created.id];
        await onSetEnabledSkills(next);
      }
      onToast("success", "Skill created", `${created.name} saved to ${created.scope} skills.`);
      setCreating(false);
      setContent("");
      setScope("user");
      setReloadKey((value) => value + 1);
    } catch (createError) {
      onToast("error", "Couldn't create skill", errorMessage(createError));
    } finally {
      setCreatingBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Skills"
      subtitle="Reusable instruction packs injected into the agent when enabled for a session."
      size="xl"
      className="skills-modal"
      footer={
        <>
          <span className="skills-foot-note">{session ? "Changes apply to this session." : "Open a session to enable skills."}</span>
          <button type="button" className="btn btn-secondary" onClick={() => setReloadKey((value) => value + 1)} disabled={!client}>
            <RefreshCw size={14} /> Reload
          </button>
          <button type="button" className={cx("btn", creating && "btn-secondary")} onClick={() => setCreating((value) => !value)} disabled={!client}>
            <Plus size={14} /> {creating ? "Cancel new skill" : "New skill"}
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="skills-toolbar">
        <div className="skills-search">
          <Search size={14} aria-hidden="true" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search skills…" aria-label="Search skills" spellCheck={false} />
        </div>
        <span className="skills-count">{skills.length} installed</span>
      </div>

      {creating && (
        <div className="skill-create">
          <div className="skill-create-grid">
            <label className="field">
              <span className="field-label">Scope</span>
              <select className="select" value={scope} onChange={(event) => setScope(event.target.value as SkillScope)}>
                <option value="user">User — ~/.uncensoredcode/skills</option>
                <option value="project" disabled={!workspace}>
                  Project — .uncensoredcode/skills
                </option>
              </select>
            </label>
            <div className="skill-detect" aria-live="polite">
              <span className="field-label">Detected</span>
              {documentState.name && documentState.slugValid ? (
                <div className="skill-detect-value">
                  <strong>{documentState.name}</strong>
                  <span>{documentState.description}</span>
                  {!documentState.singleLine && <span>{documentState.instructionsCount.toLocaleString()} instruction characters</span>}
                </div>
              ) : (
                <div className="skill-detect-empty">
                  {documentState.trimmed
                    ? documentState.name
                      ? "Skill names need at least one letter or number."
                      : "Add a “# Skill name” heading or frontmatter name."
                    : "Paste a full SKILL.md, or type a single-line starter name."}
                </div>
              )}
            </div>
          </div>
          <label className="field">
            <span className="field-label">Skill content</span>
            <textarea
              ref={contentRef}
              className="textarea skill-paste"
              rows={9}
              value={content}
              onChange={(event) => setContent(event.target.value)}
              placeholder={"Paste a complete SKILL.md here:\n\n---\nname: release-check\ndescription: Verify a release\n---\n\n# Release check\n\nSteps UncensoredCode should follow…\n\nOr type a starter name such as release-check."}
              spellCheck={false}
            />
          </label>
          <div className="field-hint">
            {session
              ? "Frontmatter is optional when the document has a “# Skill name” heading. The file is saved as SKILL.md and enabled for this session."
              : "Frontmatter is optional when the document has a “# Skill name” heading. Open a session to enable it after saving."}
          </div>
          <div className="skill-create-actions">
            <button type="button" className="btn btn-primary" onClick={() => void create()} disabled={creatingBusy || !documentState.name || !documentState.slugValid}>
              {creatingBusy && <Spinner size={14} />}
              {session ? "Create & enable" : "Create skill"}
            </button>
          </div>
        </div>
      )}

      {error ? (
        <div className="skill-empty" role="alert">
          Could not load skills: {error}
        </div>
      ) : data === null ? (
        <div className="skill-empty">
          <Spinner size={16} /> Loading skills…
        </div>
      ) : skills.length === 0 ? (
        <div className="skill-empty">
          <BookOpen size={22} aria-hidden="true" />
          <strong>{data.skills.length === 0 ? "No skills installed yet." : "No skills match your search."}</strong>
          <span>Add a folder with a SKILL.md file under one of these locations, or press n to paste a SKILL.md or starter name.</span>
          <code>{data.userDir || "~/.uncensoredcode/skills"}</code>
          {data.projectDir ? <code>{data.projectDir}</code> : null}
        </div>
      ) : (
        <div className="skill-list">
          {skills.map((skill) => {
            const on = enabled.includes(skill.id);
            return (
              <div key={skill.id} className={cx("skill-row", on && "is-on")}>
                <span className="skill-icon">
                  <BookOpen size={16} aria-hidden="true" />
                </span>
                <div className="skill-body">
                  <div className="skill-title-row">
                    <span className="skill-name">{skill.name}</span>
                    <Badge tone={skill.scope === "project" ? "blue" : "neutral"}>
                      {skill.scope === "project" ? <FolderOpen size={10} /> : null}
                      {skill.scope}
                    </Badge>
                  </div>
                  <div className="skill-description">{skill.description}</div>
                  <code className="skill-path">{skill.path}</code>
                </div>
                {busyId === skill.id ? <Spinner size={16} /> : <Toggle checked={on} onChange={() => void toggle(skill)} label={`Enable ${skill.name}`} disabled={busyId !== null} />}
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}

export default SkillsDialog;
