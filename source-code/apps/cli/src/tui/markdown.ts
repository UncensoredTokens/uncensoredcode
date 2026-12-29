export type InlineStyle = "plain" | "bold" | "italic" | "code" | "strike" | "link";

export interface InlineSegment {
  text: string;
  style: InlineStyle;
}

export type MarkdownBlock =
  | { kind: "heading"; level: number; text: string }
  | { kind: "bullet"; indent: number; marker: string; text: string }
  | { kind: "numbered"; indent: number; marker: string; text: string }
  | { kind: "quote"; text: string }
  | { kind: "code"; lang?: string; lines: string[]; open: boolean }
  | { kind: "rule" }
  | { kind: "paragraph"; text: string }
  | { kind: "blank" };

const FENCE = /^\s*(```+|~~~+)\s*([\w.+#-]*)\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const BULLET = /^(\s*)[-*+•]\s+(.*)$/;
const NUMBERED = /^(\s*)(\d{1,3})[.)]\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;

export function parseMarkdownBlocks(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    const fence = line.match(FENCE);
    if (fence) {
      const marker = fence[1][0];
      const lang = fence[2] || undefined;
      const codeLines: string[] = [];
      index += 1;
      let closed = false;
      while (index < lines.length) {
        const current = lines[index];
        if (new RegExp(`^\\s*${marker === "`" ? "```" : "~~~"}+\\s*$`).test(current)) {
          closed = true;
          index += 1;
          break;
        }
        codeLines.push(current);
        index += 1;
      }
      blocks.push({ kind: "code", lang, lines: codeLines, open: !closed });
      continue;
    }
    index += 1;
    if (line.trim() === "") {
      blocks.push({ kind: "blank" });
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ kind: "rule" });
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2] });
      continue;
    }
    const quote = line.match(QUOTE);
    if (quote) {
      blocks.push({ kind: "quote", text: quote[1] });
      continue;
    }
    const bullet = line.match(BULLET);
    if (bullet) {
      const spaces = bullet[1].replace(/\t/g, "  ").length;
      blocks.push({ kind: "bullet", indent: Math.floor(spaces / 2), marker: spaces >= 2 ? "◦" : "•", text: bullet[2] });
      continue;
    }
    const numbered = line.match(NUMBERED);
    if (numbered) {
      const spaces = numbered[1].replace(/\t/g, "  ").length;
      blocks.push({ kind: "numbered", indent: Math.floor(spaces / 2), marker: `${numbered[2]}.`, text: numbered[3] });
      continue;
    }
    blocks.push({ kind: "paragraph", text: line });
  }
  return blocks;
}

function pushSegment(segments: InlineSegment[], text: string, style: InlineStyle): void {
  if (!text) return;
  const last = segments[segments.length - 1];
  if (last && last.style === style) last.text += text;
  else segments.push({ text, style });
}

function findClosing(text: string, marker: string, from: number): number {
  let index = from;
  while (index < text.length) {
    const found = text.indexOf(marker, index);
    if (found === -1) return -1;
    if (found > from && text[found - 1] !== "\\") return found;
    index = found + 1;
  }
  return -1;
}

export function parseInline(text: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  let buffer = "";
  let index = 0;
  const flush = () => {
    if (buffer) {
      pushSegment(segments, buffer, "plain");
      buffer = "";
    }
  };
  while (index < text.length) {
    const ch = text[index];
    if (ch === "`") {
      const end = text.indexOf("`", index + 1);
      if (end > index + 1) {
        flush();
        pushSegment(segments, text.slice(index + 1, end), "code");
        index = end + 1;
        continue;
      }
    }
    if (ch === "\\" && index + 1 < text.length && /[\\`*_{}\[\]()#+\-.!~>]/.test(text[index + 1])) {
      buffer += text[index + 1];
      index += 2;
      continue;
    }
    if (ch === "*" || ch === "_" || ch === "~") {
      const double = text[index + 1] === ch;
      if (double) {
        const marker = ch + ch;
        const style: InlineStyle = ch === "~" ? "strike" : "bold";
        const start = index + 2;
        if (start < text.length && !/\s/.test(text[start])) {
          const end = findClosing(text, marker, start);
          if (end > start) {
            flush();
            for (const inner of parseInline(text.slice(start, end))) {
              pushSegment(segments, inner.text, inner.style === "plain" ? style : inner.style);
            }
            index = end + 2;
            continue;
          }
        }
      } else if (ch !== "~") {
        const start = index + 1;
        if (start < text.length && !/\s/.test(text[start])) {
          const end = findClosing(text, ch, start);
          if (end > start) {
            flush();
            for (const inner of parseInline(text.slice(start, end))) {
              pushSegment(segments, inner.text, inner.style === "plain" ? "italic" : inner.style);
            }
            index = end + 1;
            continue;
          }
        }
      }
    }
    if (ch === "[") {
      const close = text.indexOf("]", index + 1);
      if (close > index + 1 && text[close + 1] === "(") {
        const endUrl = text.indexOf(")", close + 2);
        if (endUrl > close + 2) {
          flush();
          pushSegment(segments, text.slice(index + 1, close), "link");
          index = endUrl + 1;
          continue;
        }
      }
    }
    buffer += ch;
    index += 1;
  }
  flush();
  return segments;
}
