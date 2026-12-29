export interface DiffHunkRow {
  kind: "context" | "add" | "del" | "meta";
  text: string;
  oldNo?: number;
  newNo?: number;
}

export interface DiffHunk {
  header: string;
  rows: DiffHunkRow[];
}

export interface SplitDiffRow {
  left?: { kind: "context" | "del" | "empty"; text: string; no?: number };
  right?: { kind: "context" | "add" | "empty"; text: string; no?: number };
}

/** Parse a unified diff patch (as produced by `git diff`) into hunks and rows. */
export function parseUnifiedPatch(patch: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let current: DiffHunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  for (const raw of patch.split(/\r?\n/)) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
    if (hunk) {
      oldNo = Number.parseInt(hunk[1], 10);
      newNo = Number.parseInt(hunk[2], 10);
      current = { header: raw, rows: [] };
      hunks.push(current);
      continue;
    }
    if (!current) continue;
    if (raw.startsWith("\\ No newline")) {
      current.rows.push({ kind: "meta", text: raw });
      continue;
    }
    if (raw.startsWith("+")) {
      current.rows.push({ kind: "add", text: raw.slice(1), newNo });
      newNo += 1;
    } else if (raw.startsWith("-")) {
      current.rows.push({ kind: "del", text: raw.slice(1), oldNo });
      oldNo += 1;
    } else if (raw.startsWith(" ")) {
      current.rows.push({ kind: "context", text: raw.slice(1), oldNo, newNo });
      oldNo += 1;
      newNo += 1;
    }
  }
  return hunks;
}

/** Pair deleted and added lines inside a hunk for a side-by-side split view. */
export function toSplitRows(hunk: DiffHunk): SplitDiffRow[] {
  const out: SplitDiffRow[] = [];
  let index = 0;
  while (index < hunk.rows.length) {
    const row = hunk.rows[index];
    if (row.kind === "context") {
      out.push({
        left: { kind: "context", text: row.text, ...(row.oldNo !== undefined ? { no: row.oldNo } : {}) },
        right: { kind: "context", text: row.text, ...(row.newNo !== undefined ? { no: row.newNo } : {}) },
      });
      index += 1;
      continue;
    }
    if (row.kind === "meta") {
      index += 1;
      continue;
    }
    const dels: DiffHunkRow[] = [];
    const adds: DiffHunkRow[] = [];
    while (index < hunk.rows.length && hunk.rows[index].kind === "del") {
      dels.push(hunk.rows[index]);
      index += 1;
    }
    while (index < hunk.rows.length && hunk.rows[index].kind === "add") {
      adds.push(hunk.rows[index]);
      index += 1;
    }
    const count = Math.max(dels.length, adds.length);
    for (let i = 0; i < count; i += 1) {
      const del = dels[i];
      const add = adds[i];
      out.push({
        left: del ? { kind: "del", text: del.text, ...(del.oldNo !== undefined ? { no: del.oldNo } : {}) } : { kind: "empty", text: "" },
        right: add ? { kind: "add", text: add.text, ...(add.newNo !== undefined ? { no: add.newNo } : {}) } : { kind: "empty", text: "" },
      });
    }
  }
  return out;
}
