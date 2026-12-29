export type DiffKind = "same" | "add" | "del";

export interface DiffLine {
  kind: DiffKind;
  text: string;
}

export interface DiffGap {
  kind: "gap";
  count: number;
}

export type DiffRow = DiffLine | DiffGap;

export function splitLines(text: string): string[] {
  if (text === "") return [];
  return text.replace(/\r\n/g, "\n").split("\n");
}

export function lineDiff(oldText: string, newText: string): DiffLine[] {
  const before = splitLines(oldText);
  const after = splitLines(newText);
  const n = before.length;
  const m = after.length;

  if (n === 0) return after.map((text) => ({ kind: "add", text }));
  if (m === 0) return before.map((text) => ({ kind: "del", text }));

  if (n * m > 90_000) {
    return [
      ...before.map((text) => ({ kind: "del" as const, text })),
      ...after.map((text) => ({ kind: "add" as const, text })),
    ];
  }

  const table: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i][j] = before[i] === after[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      lines.push({ kind: "same", text: before[i] });
      i++;
      j++;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      lines.push({ kind: "del", text: before[i] });
      i++;
    } else {
      lines.push({ kind: "add", text: after[j] });
      j++;
    }
  }
  while (i < n) {
    lines.push({ kind: "del", text: before[i] });
    i++;
  }
  while (j < m) {
    lines.push({ kind: "add", text: after[j] });
    j++;
  }
  return lines;
}

export function collapseDiff(lines: DiffLine[], context = 2): DiffRow[] {
  const rows: DiffRow[] = [];
  const lastChange = lines.reduce((acc, line, index) => (line.kind !== "same" ? index : acc), -1);
  const firstChange = lines.findIndex((line) => line.kind !== "same");

  if (firstChange === -1) {
    if (lines.length <= context * 2 + 1) return lines;
    return [
      ...lines.slice(0, context),
      { kind: "gap", count: lines.length - context * 2 },
      ...lines.slice(lines.length - context),
    ];
  }

  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line.kind !== "same") {
      rows.push(line);
      index++;
      continue;
    }
    let end = index;
    while (end < lines.length && lines[end].kind === "same") end++;
    const runLength = end - index;
    const before = index;
    const after = end;
    const isEdge = before === 0 || after === lines.length;
    const keep = isEdge ? Math.min(context, 1) : context;
    const visibleBefore = before < firstChange ? Math.min(before, 1) : keep;
    const visibleAfter = after > lastChange ? Math.min(lines.length - after, 1) : keep;
    const hidden = runLength - visibleBefore - visibleAfter;
    if (hidden > 0) {
      for (let k = 0; k < visibleBefore; k++) rows.push(lines[index + k]);
      rows.push({ kind: "gap", count: hidden });
      for (let k = runLength - visibleAfter; k < runLength; k++) rows.push(lines[index + k]);
    } else {
      for (let k = 0; k < runLength; k++) rows.push(lines[index + k]);
    }
    index = end;
  }
  return rows;
}

export function diffStats(lines: DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === "add") added++;
    else if (line.kind === "del") removed++;
  }
  return { added, removed };
}
