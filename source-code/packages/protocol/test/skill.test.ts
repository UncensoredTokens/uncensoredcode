import { describe, expect, test } from "bun:test";
import { parseSkillDocument, skillSlug } from "../src/skill";

describe("skill document parsing", () => {
  test("parses frontmatter, headings, and body across line endings", () => {
    const parsed = parseSkillDocument("---\r\nname: Release Check\r\ndescription: \"Verify a release: safely\"\r\n---\r\n\r\n# Release Check\r\n\r\nRun tests.\r\n");
    expect(parsed).toEqual({ name: "Release Check", description: "Verify a release: safely", instructions: "Run tests." });
    expect(parseSkillDocument("# Heading Only\n\nFirst paragraph line one\nline two.\n\nMore detail.")).toEqual({
      name: "Heading Only",
      description: "First paragraph line one line two.",
      instructions: "First paragraph line one\nline two.\n\nMore detail.",
    });
  });

  test("handles empty or spaced frontmatter and quoted YAML scalars", () => {
    expect(parseSkillDocument("---\n---\n# Empty Header\n\nDo the thing.")).toEqual({
      name: "Empty Header",
      description: "Do the thing.",
      instructions: "Do the thing.",
    });
    const parsed = parseSkillDocument("---  \nname: \"Quoted: # Name\"\ndescription: 'It''s safe: always'\n---  \n\n# Ignored Heading\n\nStep one.");
    expect(parsed).toEqual({ name: "Quoted: # Name", description: "It's safe: always", instructions: "Step one." });
    const escaped = parseSkillDocument('---\nname: "Backslash \\"Name\\""\ndescription: "Line\\nBreak"\n---\n\nBody');
    expect(escaped.name).toBe('Backslash "Name"');
    expect(escaped.description).toBe("Line Break");
  });

  test("supports folded descriptions and ignores headings inside code fences", () => {
    const block = parseSkillDocument("---\nname: Deploy\ndescription: >\n  Run checks\n  before deploying\n---\n\n# Deploy\n\nSteps.");
    expect(block.description).toBe("Run checks before deploying");
    const fenced = parseSkillDocument("```bash\n# install deps\nnpm install\n```\n\nThen run tests.");
    expect(fenced.name).toBeUndefined();
    expect(fenced.description).toBe("Then run tests.");
    expect(fenced.instructions).toContain("# install deps");
  });

  test("derives safe skill slugs", () => {
    expect(skillSlug("  Release Check! ")).toBe("release-check");
    expect(skillSlug("../../etc/passwd")).toBe("etc-passwd");
    expect(skillSlug("!!!")).toBe("");
    expect(skillSlug("a".repeat(90))).toHaveLength(60);
  });
});
