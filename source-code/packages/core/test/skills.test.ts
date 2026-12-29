import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import { buildSkillsPrompt, createSkillRecord, createSkillRecordFromContent, listSkillRecords, loadEnabledSkills, skillRoots } from "../src/skills";

function tempWorkspace(): string {
  return mkdtempSync(path.join(os.tmpdir(), "uncensoredcode-skills-test-"));
}

function writeSkill(root: string, folder: string, content: string): void {
  const dir = path.join(root, folder);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "SKILL.md"), content, "utf8");
}

describe("skills", () => {
  test("discovers user and project skills, parses frontmatter, and lets project skills override user skills", () => {
    const root = tempWorkspace();
    try {
      const home = path.join(root, "home");
      const workspace = path.join(root, "workspace");
      const roots = skillRoots(home, workspace);
      writeSkill(roots.userDir, "code-review", "---\nname: Code Review\ndescription: Review code for bugs and regressions\n---\n\n# Code Review\n\nUser version.");
      writeSkill(roots.userDir, "docs", "# Docs Helper\n\nWrites clear documentation.");
      writeSkill(roots.projectDir!, "code-review", "---\nname: Project Review\ndescription: Project-specific review checklist\n---\n\n# Project Review\n\nCheck migrations and API contracts.");

      const skills = listSkillRecords(home, workspace);
      expect(skills.map((skill) => skill.id)).toEqual(["docs", "code-review"]);
      const review = skills.find((skill) => skill.id === "code-review");
      expect(review).toMatchObject({ name: "Project Review", scope: "project", description: "Project-specific review checklist" });
      expect(review?.content).toContain("Check migrations and API contracts.");
      const docs = skills.find((skill) => skill.id === "docs");
      expect(docs).toMatchObject({ name: "Docs Helper", scope: "user", description: "Writes clear documentation." });

      const enabled = loadEnabledSkills(home, workspace, ["docs", "missing", "code-review"]);
      expect(enabled.map((skill) => skill.id)).toEqual(["docs", "code-review"]);
      const prompt = buildSkillsPrompt(enabled);
      expect(prompt).toContain("# Enabled skills");
      expect(prompt).toContain("## Skill: Docs Helper");
      expect(prompt).toContain("## Skill: Project Review");
      expect(prompt).toContain("Check migrations and API contracts.");
      expect(prompt).not.toContain("User version.");
      expect(buildSkillsPrompt([])).toBe("");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("creates starter skills and rejects duplicates or unusable names", () => {
    const root = tempWorkspace();
    try {
      const home = path.join(root, "home");
      const workspace = path.join(root, "workspace");
      const created = createSkillRecord(home, workspace, { name: "API Review", description: "Check API changes", instructions: "Inspect request and response schemas." });
      expect(created).toMatchObject({ id: "api-review", name: "API Review", scope: "user", description: "Check API changes" });
      expect(existsSync(created.path)).toBe(true);
      const raw = readFileSync(created.path, "utf8");
      expect(raw).toContain("---\nname: API Review\ndescription: Check API changes\n---");
      expect(raw).toContain("Inspect request and response schemas.");
      expect(listSkillRecords(home, workspace).map((skill) => skill.id)).toEqual(["api-review"]);

      expect(() => createSkillRecord(home, workspace, { name: "API Review" })).toThrow(/already exists/);
      expect(() => createSkillRecord(home, workspace, { name: "!!!" })).toThrow(/letters or numbers/);
      expect(() => createSkillRecord(home, undefined, { name: "Project Only", scope: "project" })).toThrow(/workspace/);

      const project = createSkillRecord(home, workspace, { name: "Release", scope: "project" });
      expect(project.scope).toBe("project");
      expect(project.path).toContain(path.join(".uncensoredcode", "skills", "release", "SKILL.md"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("creates a skill from a pasted SKILL.md document, deriving frontmatter fields and preserving the steps", () => {
    const root = tempWorkspace();
    try {
      const home = path.join(root, "home");
      const workspace = path.join(root, "workspace");
      const pasted = [
        "---",
        "name: Release Check",
        "description: Verify a release safely",
        "---",
        "",
        "# Release Check",
        "",
        "Run the full test suite.",
        "Check the changelog.",
      ].join("\r\n");
      const created = createSkillRecordFromContent(home, workspace, { content: pasted, scope: "project" });
      expect(created).toMatchObject({ id: "release-check", name: "Release Check", description: "Verify a release safely", scope: "project" });
      const raw = readFileSync(created.path, "utf8");
      expect(raw).toContain("---\nname: Release Check\ndescription: Verify a release safely\n---");
      expect(raw).toContain("# Release Check\n\nRun the full test suite.\nCheck the changelog.");
      expect(raw.match(/---/g)?.length).toBe(2);
      expect(created.content).not.toContain("description:");
      const headingOnly = createSkillRecordFromContent(home, workspace, { content: "# Docs Helper\n\nKeep docs concise." });
      expect(headingOnly).toMatchObject({ id: "docs-helper", name: "Docs Helper", description: "Keep docs concise." });
      expect(() => createSkillRecordFromContent(home, workspace, { content: "Just some steps with no heading." })).toThrow(/letters or numbers/);
      expect(() => createSkillRecordFromContent(home, workspace, { content: pasted, scope: "project" })).toThrow(/already exists/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("enforces the SKILL.md byte limit on the canonical file and serializes YAML-unsafe values safely", () => {
    const root = tempWorkspace();
    try {
      const home = path.join(root, "home");
      const workspace = path.join(root, "workspace");
      expect(() => createSkillRecord(home, workspace, { name: "Huge Instructions", instructions: "B".repeat(600000) })).toThrow(/too large/);
      expect(() => createSkillRecord(home, workspace, { name: "Wide Text", instructions: "汉".repeat(180000) })).toThrow(/too large/);
      expect(existsSync(path.join(home, "skills", "huge-instructions", "SKILL.md"))).toBe(false);
      expect(() => createSkillRecordFromContent(home, workspace, { content: `# Big\n\n${"C".repeat(600000)}` })).toThrow(/too large/);

      const tricky = createSkillRecord(home, workspace, {
        name: "Release: Check #1",
        description: "Use a: b # c",
        instructions: "Verify every step.",
      });
      const raw = readFileSync(tricky.path, "utf8");
      expect(raw).toContain('name: "Release: Check #1"');
      expect(raw).toContain('description: "Use a: b # c"');
      const listed = listSkillRecords(home, workspace).find((skill) => skill.id === "release-check-1");
      expect(listed).toMatchObject({ name: "Release: Check #1", description: "Use a: b # c", content: "Verify every step." });

      const solo = createSkillRecordFromContent(home, workspace, { content: "# Solo Heading" });
      expect(solo).toMatchObject({ id: "solo-heading", name: "Solo Heading" });
      expect(readFileSync(solo.path, "utf8")).toContain("# Solo Heading\n\nUse this skill when the task matches Solo Heading.");
      expect(readFileSync(solo.path, "utf8").match(/# Solo Heading/g)).toHaveLength(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("caps the injected prompt size when enabled skills are large", () => {
    const root = tempWorkspace();
    try {
      const home = path.join(root, "home");
      const roots = skillRoots(home);
      writeSkill(roots.userDir, "big-one", `# Big One\n\n${"A".repeat(12000)}`);
      writeSkill(roots.userDir, "big-two", `# Big Two\n\n${"B".repeat(12000)}`);
      const prompt = buildSkillsPrompt(loadEnabledSkills(home, undefined, ["big-one", "big-two"]));
      expect(prompt).toContain("## Skill: Big One");
      expect(prompt).toContain("## Skill: Big Two");
      expect(prompt).toContain("[skill truncated]");
      expect(prompt.length).toBeLessThan(14500);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
