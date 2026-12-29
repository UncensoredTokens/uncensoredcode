import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseSkillDocument, skillSlug, type SkillScope } from "@uncensoredcode/protocol";

export { skillSlug } from "@uncensoredcode/protocol";

export interface SkillRecord {
  id: string;
  name: string;
  description: string;
  scope: SkillScope;
  path: string;
  content: string;
}

export interface SkillRoots {
  userDir: string;
  projectDir?: string;
}

const MAX_SKILL_BYTES = 512 * 1024;
const SKILL_PROMPT_BUDGET = 14000;

export function skillRoots(homeDir: string, workspace?: string): SkillRoots {
  return {
    userDir: path.join(homeDir, "skills"),
    ...(workspace ? { projectDir: path.join(workspace, ".uncensoredcode", "skills") } : {}),
  };
}

function parseSkillFile(id: string, scope: SkillScope, file: string): SkillRecord | undefined {
  let raw: string;
  try {
    if (statSync(file).size > MAX_SKILL_BYTES) return undefined;
    raw = readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
  const parsed = parseSkillDocument(raw);
  const name = parsed.name ?? id;
  const description = parsed.description ?? "Reusable instructions";
  return { id, name, description, scope, path: file, content: parsed.instructions };
}

function yamlScalar(value: string): string {
  const plain = /^[A-Za-z0-9][A-Za-z0-9 _.,()/+-]*$/.test(value) && !value.includes(" #") && !value.includes(": ");
  return plain ? value : JSON.stringify(value);
}

function scanSkillRoot(root: string, scope: SkillScope): SkillRecord[] {
  if (!existsSync(root)) return [];
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const skills: SkillRecord[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const id = entry.name.trim().toLowerCase();
    if (!id) continue;
    const file = path.join(root, entry.name, "SKILL.md");
    if (!existsSync(file)) continue;
    const record = parseSkillFile(id, scope, file);
    if (record) skills.push(record);
  }
  return skills.sort((left, right) => left.name.localeCompare(right.name));
}

export function listSkillRecords(homeDir: string, workspace?: string): SkillRecord[] {
  const roots = skillRoots(homeDir, workspace);
  const merged = new Map<string, SkillRecord>();
  for (const skill of scanSkillRoot(roots.userDir, "user")) merged.set(skill.id, skill);
  if (roots.projectDir) {
    for (const skill of scanSkillRoot(roots.projectDir, "project")) merged.set(skill.id, skill);
  }
  return [...merged.values()].sort((left, right) => left.name.localeCompare(right.name));
}

export function loadEnabledSkills(homeDir: string, workspace: string | undefined, enabled: string[] | undefined): SkillRecord[] {
  if (!enabled || enabled.length === 0) return [];
  const byId = new Map(listSkillRecords(homeDir, workspace).map((skill) => [skill.id, skill]));
  const result: SkillRecord[] = [];
  for (const id of enabled) {
    const skill = byId.get(id);
    if (skill) result.push(skill);
  }
  return result;
}

export function buildSkillsPrompt(skills: SkillRecord[]): string {
  if (skills.length === 0) return "";
  const lines = ["# Enabled skills", "The user enabled these skills for this session. Apply their instructions when relevant to the task."];
  let used = lines.join("\n").length;
  for (const skill of skills) {
    const header = `\n## Skill: ${skill.name}\n${skill.description}\n`;
    const remaining = SKILL_PROMPT_BUDGET - used - header.length;
    if (remaining < 80) break;
    const body = skill.content.length > remaining ? `${skill.content.slice(0, remaining - 20).trimEnd()}\n[skill truncated]` : skill.content;
    lines.push(`${header}${body}`);
    used += header.length + body.length;
  }
  return lines.join("\n");
}

function writeSkillRecord(
  homeDir: string,
  workspace: string | undefined,
  input: { name?: string; description?: string; instructions?: string; content?: string; scope?: SkillScope },
): SkillRecord {
  const scope: SkillScope = input.scope === "project" ? "project" : "user";
  if (scope === "project" && !workspace) throw new Error("A workspace is required to create a project skill.");
  const parsed = input.content !== undefined ? parseSkillDocument(input.content) : undefined;
  if (input.content !== undefined && Buffer.byteLength(input.content, "utf8") > MAX_SKILL_BYTES) {
    throw new Error("Skill content is too large. Keep SKILL.md under 512 KB.");
  }
  const name = (input.name ?? parsed?.name ?? "").trim().replace(/\s+/g, " ");
  const id = skillSlug(name);
  if (!id) throw new Error("Skill name must include letters or numbers.");
  const roots = skillRoots(homeDir, workspace);
  const root = scope === "project" ? roots.projectDir : roots.userDir;
  if (!root) throw new Error("A workspace is required to create a project skill.");
  const dir = path.join(root, id);
  const file = path.join(dir, "SKILL.md");
  if (existsSync(file)) throw new Error(`A ${scope} skill named "${id}" already exists.`);
  const description = (input.description ?? parsed?.description ?? "").trim().replace(/\s+/g, " ") || `Custom guidance for ${name}`;
  const rawInstructions = (input.instructions ?? parsed?.instructions ?? "").trim();
  const instructions =
    rawInstructions ||
    `Use this skill when the task matches ${name}.\n\n## Approach\n- Add the steps, checks, and conventions UncensoredCode should follow.\n- Keep the guidance focused on repeatable decisions and verification.`;
  const safeName = name.slice(0, 80);
  const safeDescription = description.slice(0, 500);
  const content = `---\nname: ${yamlScalar(safeName)}\ndescription: ${yamlScalar(safeDescription)}\n---\n\n# ${safeName}\n\n${instructions}\n`;
  if (Buffer.byteLength(content, "utf8") > MAX_SKILL_BYTES) {
    throw new Error("Skill is too large. Keep SKILL.md under 512 KB.");
  }
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(file, content, { encoding: "utf8", flag: "wx" });
  } catch (err) {
    const code = err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code) : "";
    if (code === "EEXIST") throw new Error(`A ${scope} skill named "${id}" already exists.`);
    throw err;
  }
  return {
    id,
    name: safeName,
    description: safeDescription.slice(0, 240),
    scope,
    path: file,
    content: instructions,
  };
}

export function createSkillRecord(
  homeDir: string,
  workspace: string | undefined,
  input: { name: string; description?: string; instructions?: string; scope?: SkillScope },
): SkillRecord {
  return writeSkillRecord(homeDir, workspace, input);
}

export function createSkillRecordFromContent(
  homeDir: string,
  workspace: string | undefined,
  input: { content?: string; name?: string; description?: string; instructions?: string; scope?: SkillScope },
): SkillRecord {
  return writeSkillRecord(homeDir, workspace, input);
}
