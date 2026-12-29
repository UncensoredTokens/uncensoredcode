export interface ParsedSkillDocument {
  name?: string;
  description?: string;
  instructions: string;
}

export function skillSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed === "string") return parsed.trim();
    } catch {
      return trimmed.slice(1, -1).trim();
    }
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'").trim();
  }
  return trimmed;
}

function stripFences(lines: string[]): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (!fenced) out.push(line);
  }
  return out;
}

function deriveDescription(lines: string[]): string | undefined {
  const paragraph: string[] = [];
  for (const line of stripFences(lines)) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (paragraph.length > 0) break;
      continue;
    }
    if (trimmed.startsWith("#")) {
      if (paragraph.length > 0) break;
      continue;
    }
    paragraph.push(trimmed);
  }
  const text = paragraph.join(" ").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 240) : undefined;
}

export function parseSkillDocument(raw: string): ParsedSkillDocument {
  const text = raw.replace(/\r\n?/g, "\n").trim();
  if (!text) return { instructions: "" };
  const meta = new Map<string, string>();
  const lines = text.split("\n");
  let bodyLines = lines;
  if (lines[0]?.trim() === "---") {
    const close = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
    if (close > 0) {
      const header = lines.slice(1, close);
      for (let index = 0; index < header.length; index++) {
        const match = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(header[index].trim());
        if (!match) continue;
        const key = match[1].toLowerCase();
        const inline = match[2].trim();
        if (inline === ">" || inline === "|" || inline === ">-" || inline === "|-") {
          const block: string[] = [];
          while (index + 1 < header.length && (/^\s+/.test(header[index + 1]) || header[index + 1].trim() === "")) {
            index += 1;
            block.push(header[index].trim());
          }
          const value = inline.startsWith("|") ? block.join("\n").trim() : block.filter(Boolean).join(" ").trim();
          if (value) meta.set(key, value);
          continue;
        }
        const value = unquote(inline);
        if (value) meta.set(key, value);
      }
      bodyLines = lines.slice(close + 1);
      while (bodyLines.length > 0 && bodyLines[0].trim() === "") bodyLines.shift();
    }
  }
  let headingName: string | undefined;
  if (bodyLines[0] && /^#\s+\S/.test(bodyLines[0])) {
    headingName = bodyLines[0].replace(/^#\s+/, "").trim();
    bodyLines = bodyLines.slice(1);
  }
  const instructions = bodyLines.join("\n").trim();
  const name = meta.get("name")?.trim() || headingName || undefined;
  const description = meta.get("description")?.replace(/\s+/g, " ").trim().slice(0, 240) || deriveDescription(bodyLines);
  return {
    ...(name ? { name } : {}),
    ...(description ? { description } : {}),
    instructions,
  };
}
