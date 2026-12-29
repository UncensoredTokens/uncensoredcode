import { useEffect, useRef, useState } from "react";
import { TextAttributes, type TextareaRenderable } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { errorMessage, type UncensoredCodeClient } from "@uncensoredcode/client";
import { parseSkillDocument, skillSlug, type CreateSkillInput, type Session, type SkillScope, type SkillsResponse } from "@uncensoredcode/protocol";
import { truncate } from "../../format.ts";
import { theme } from "../theme.ts";
import { ModalFrame, modalCardWidth, windowRange, type Viewport } from "./ModalFrame.tsx";

export interface SkillsModalProps {
  client: UncensoredCodeClient;
  session: Session | null;
  workspace?: string;
  viewport: Viewport;
  onSessionUpdated: (session: Session) => void;
  onClose: () => void;
  initialCreating?: boolean;
}

export function SkillsModal({ client, session, workspace, viewport, onSessionUpdated, onClose, initialCreating = false }: SkillsModalProps) {
  const [data, setData] = useState<SkillsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [creating, setCreating] = useState(initialCreating);
  const [content, setContent] = useState("");
  const [scope, setScope] = useState<SkillScope>("user");
  const [busy, setBusy] = useState(false);
  const indexRef = useRef(0);
  const busyRef = useRef(false);
  const creatingRef = useRef(creating);
  const contentRef = useRef("");
  const scopeRef = useRef<SkillScope>("user");
  const textareaRef = useRef<TextareaRenderable | null>(null);
  indexRef.current = index;
  busyRef.current = busy;
  creatingRef.current = creating;
  contentRef.current = content;
  scopeRef.current = scope;
  const enabled = session?.enabledSkills ?? [];
  const skills = data?.skills ?? [];
  const canProject = Boolean(workspace);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setData(null);
    client
      .listSkills(workspace)
      .then((response) => {
        if (cancelled) return;
        setData(response);
        setIndex((value) => Math.max(0, Math.min(value, Math.max(0, response.skills.length - 1))));
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        setData({ skills: [], userDir: "", ...(workspace ? { projectDir: "" } : {}) });
        setError(errorMessage(loadError));
      });
    return () => {
      cancelled = true;
    };
  }, [client, workspace, reloadKey]);

  useEffect(() => {
    if (!creating) return;
    const timer = setTimeout(() => textareaRef.current?.focus(), 20);
    return () => clearTimeout(timer);
  }, [creating]);

  const toggle = async (skillId: string) => {
    if (!session || busyRef.current) {
      if (!session) setActionError("Start or open a session before enabling skills.");
      return;
    }
    setBusy(true);
    busyRef.current = true;
    setActionError(null);
    const next = enabled.includes(skillId) ? enabled.filter((id) => id !== skillId) : [...enabled, skillId];
    try {
      const updated = await client.updateSession(session.id, { enabledSkills: next });
      onSessionUpdated(updated);
    } catch (toggleError) {
      setActionError(errorMessage(toggleError));
    } finally {
      setBusy(false);
      busyRef.current = false;
    }
  };

  const startCreating = () => {
    setActionError(null);
    setContent("");
    contentRef.current = "";
    setScope("user");
    scopeRef.current = "user";
    setCreating(true);
    creatingRef.current = true;
  };

  const stopCreating = () => {
    setCreating(false);
    creatingRef.current = false;
    setContent("");
    contentRef.current = "";
    setActionError(null);
  };

  const createSkill = async () => {
    const raw = textareaRef.current?.plainText ?? contentRef.current;
    const trimmed = raw.trim();
    if (!trimmed || busyRef.current) return;
    const singleLine = !trimmed.includes("\n") && !trimmed.startsWith("---") && !trimmed.startsWith("#");
    const parsed = parseSkillDocument(trimmed);
    if (!singleLine && !parsed.name) {
      setActionError("Add a '# Skill name' heading or frontmatter name to the pasted skill.");
      return;
    }
    if (singleLine && !skillSlug(trimmed)) {
      setActionError("Skill name must include letters or numbers.");
      return;
    }
    const input: CreateSkillInput = {
      scope: scopeRef.current,
      ...(workspace ? { workspace } : {}),
      ...(singleLine ? { name: trimmed } : { content: trimmed }),
    };
    setBusy(true);
    busyRef.current = true;
    setActionError(null);
    try {
      const created = await client.createSkill(input);
      stopCreating();
      setData((previous) => (previous ? { ...previous, skills: [...previous.skills.filter((item) => item.id !== created.id), created].sort((a, b) => a.name.localeCompare(b.name)) } : previous));
      if (session) {
        try {
          const next = enabled.includes(created.id) ? enabled : [...enabled, created.id];
          const updated = await client.updateSession(session.id, { enabledSkills: next });
          onSessionUpdated(updated);
        } catch (enableError) {
          setActionError(`Created ${created.name}, but could not enable it for this session: ${errorMessage(enableError)}`);
        }
      }
    } catch (createError) {
      setActionError(errorMessage(createError));
    } finally {
      setBusy(false);
      busyRef.current = false;
    }
  };

  useKeyboard((key) => {
    if (key.eventType === "release") return;
    if (creatingRef.current) {
      if (key.name === "escape") {
        key.preventDefault();
        stopCreating();
        return;
      }
      if (key.name === "tab" && !key.shift) {
        key.preventDefault();
        if (canProject) {
          const next: SkillScope = scopeRef.current === "user" ? "project" : "user";
          scopeRef.current = next;
          setScope(next);
        }
        textareaRef.current?.focus();
        return;
      }
      if (key.ctrl && key.name === "s") {
        key.preventDefault();
        void createSkill();
      }
      return;
    }
    if (key.name === "escape") {
      key.preventDefault();
      onClose();
      return;
    }
    if (key.ctrl || key.meta || key.option) return;
    const list = skills;
    if (key.name === "r" && !busyRef.current) {
      key.preventDefault();
      setReloadKey((value) => value + 1);
      return;
    }
    if (key.name === "n" && !busyRef.current) {
      key.preventDefault();
      startCreating();
      return;
    }
    if (key.name === "up" || key.name === "k") {
      key.preventDefault();
      setIndex((value) => Math.max(0, Math.min(value - 1, Math.max(0, list.length - 1))));
      return;
    }
    if (key.name === "down" || key.name === "j") {
      key.preventDefault();
      setIndex((value) => Math.min(Math.max(0, list.length - 1), value + 1));
      return;
    }
    if ((key.name === "space" || key.name === "return" || key.name === "kpenter") && list.length > 0) {
      key.preventDefault();
      const chosen = list[Math.min(indexRef.current, list.length - 1)];
      if (chosen) void toggle(chosen.id);
    }
  });

  const width = modalCardWidth(viewport, 100);
  const inner = Math.max(24, width - 6);
  const maxRows = Math.max(2, Math.min(8, viewport.height - (creating ? 20 : 10)));
  const { start, end } = windowRange(skills.length, index, maxRows);
  const preview = creating ? parseSkillDocument(content) : undefined;
  const singleLine = Boolean(content.trim()) && !content.includes("\n") && !content.trim().startsWith("---") && !content.trim().startsWith("#");
  const previewName = singleLine ? (skillSlug(content) ? content.trim() : undefined) : preview?.name;
  const previewDescription = singleLine ? "Starter skill — you can edit SKILL.md later." : preview?.description;
  const footer = creating
    ? `paste SKILL.md or type a name · tab scope · ctrl+s ${session ? "create & enable" : "create skill"} · esc cancel`
    : "↑↓ choose · space / enter toggle · n new skill · r reload · esc close";

  return (
    <ModalFrame title="Skills" subtitle={data ? `${skills.length} installed` : undefined} viewport={viewport} preferredWidth={100} footer={footer}>
      <box style={{ height: 1 }} />
      {error ? (
        <text fg={theme.red} wrapMode="word">
          Could not load skills: {truncate(error, inner)}
        </text>
      ) : data === null ? (
        <text fg={theme.textDim}>Loading skills…</text>
      ) : skills.length === 0 ? (
        <box style={{ flexDirection: "column" }}>
          <text fg={theme.textDim} wrapMode="word">
            No skills installed yet. Press n to paste a SKILL.md or create a starter skill, or add SKILL.md files under:
          </text>
          <text fg={theme.textFaint} wrapMode="none">
            user    {truncate(data.userDir, Math.max(20, inner - 8))}
          </text>
          {data.projectDir ? (
            <text fg={theme.textFaint} wrapMode="none">
              project {truncate(data.projectDir, Math.max(20, inner - 8))}
            </text>
          ) : null}
        </box>
      ) : (
        <box style={{ flexDirection: "column" }}>
          {start > 0 ? <text fg={theme.textFaint}>{`  ↑ ${start} more`}</text> : null}
          {skills.slice(start, end).map((skill, offset) => {
            const rowIndex = start + offset;
            const selected = rowIndex === index;
            const on = enabled.includes(skill.id);
            return (
              <box key={skill.id} style={{ backgroundColor: selected ? theme.bgElevated : undefined }}>
                <text wrapMode="none">
                  <span fg={selected ? theme.goldBright : theme.textFaint} attributes={TextAttributes.BOLD}>
                    {selected ? "❯ " : "  "}
                  </span>
                  <span fg={on ? theme.leaf : theme.textFaint}>{on ? "[x] " : "[ ] "}</span>
                  <span fg={selected ? theme.text : theme.textDim} attributes={selected ? TextAttributes.BOLD : undefined}>
                    {truncate(skill.name, 24).padEnd(24)}{" "}
                  </span>
                  <span fg={skill.scope === "project" ? theme.info : theme.gold}>{skill.scope.padEnd(7)} </span>
                  <span fg={theme.textFaint}>{truncate(skill.description, Math.max(12, inner - 46))}</span>
                </text>
              </box>
            );
          })}
          {end < skills.length ? <text fg={theme.textFaint}>{`  ↓ ${skills.length - end} more`}</text> : null}
        </box>
      )}
      {creating ? (
        <>
          <box style={{ height: 1 }} />
          <text fg={theme.textDim} wrapMode="none">
            {truncate("New skill · paste a full SKILL.md (frontmatter optional) or type a single-line starter name", inner)}
          </text>
          <box
            style={{
              border: true,
              borderStyle: "rounded",
              borderColor: theme.borderFocus,
              backgroundColor: theme.bgComposer,
              paddingX: 1,
            }}
          >
            <textarea
              ref={textareaRef}
              focused={creating}
              initialValue=""
              placeholder={"---\nname: release-check\ndescription: Verify a release\n---\n\n# Release check\n\nSteps to follow…"}
              placeholderColor={theme.textFaint}
              textColor={theme.text}
              backgroundColor={theme.bgComposer}
              focusedBackgroundColor={theme.bgComposer}
              focusedTextColor={theme.text}
              cursorColor={theme.goldBright}
              selectionBg={theme.bgElevated}
              selectionFg={theme.text}
              wrapMode="word"
              height={Math.min(9, Math.max(4, viewport.height - 20))}
              onContentChange={() => {
                const value = textareaRef.current?.plainText ?? "";
                setContent(value);
                contentRef.current = value;
              }}
            />
          </box>
          <text wrapMode="none">
            <span fg={theme.textFaint}>scope </span>
            <span fg={scope === "project" ? theme.info : theme.gold} attributes={TextAttributes.BOLD}>
              {scope}
            </span>
            <span fg={theme.textFaint}>{`${canProject ? " · tab to switch" : " · tab disabled without a workspace"}`}</span>
          </text>
          {previewName ? (
            <text wrapMode="none">
              <span fg={theme.leaf}>detected </span>
              <span fg={theme.text}>{truncate(previewName, 28)}</span>
              <span fg={theme.textFaint}>{previewDescription ? ` · ${truncate(previewDescription, Math.max(16, inner - 44))}` : ""}</span>
            </text>
          ) : content.trim() ? (
            <text fg={theme.amber} wrapMode="none">
              {singleLine ? "Skill name must include letters or numbers." : "Add a “# Skill name” heading or frontmatter name."}
            </text>
          ) : (
            <text fg={theme.textFaint} wrapMode="none">
              Paste with ctrl+v — the whole document stays intact. Name, description, and steps are detected automatically.
            </text>
          )}
        </>
      ) : null}
      {actionError ? (
        <>
          <box style={{ height: 1 }} />
          <text fg={theme.red} wrapMode="word">
            {truncate(actionError, inner)}
          </text>
        </>
      ) : null}
      <box style={{ height: 1 }} />
      <text fg={theme.textFaint} wrapMode="none">
        {truncate(
          session
            ? "Enabled skills are added to the system prompt for this session · project skills override user skills with the same id"
            : "Open or start a session to enable skills for it · project skills override user skills with the same id",
          inner,
        )}
      </text>
    </ModalFrame>
  );
}
