import { compactJson, shortPath, truncate } from "./format";

export interface ToolView {
  name: string;
  summary: string;
  path?: string;
  url?: string;
  command?: string;
  pattern?: string;
  oldText?: string;
  newText?: string;
  content?: string;
  resultText?: string;
  prettyArgs: string;
  prettyResult: string;
  isEdit: boolean;
  isWrite: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickString(record: Record<string, unknown> | null, keys: string[]): string | undefined {
  if (!record) return undefined;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string") return value;
  }
  return undefined;
}

function parseMaybe(raw?: string): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

function resultToText(raw?: string): string {
  if (!raw) return "";
  const parsed = parseMaybe(raw);
  if (isRecord(parsed)) {
    const keys = ["output", "result", "content", "stdout", "text", "message", "summary", "diff"];
    for (const key of keys) {
      const value = parsed[key];
      if (typeof value === "string") return value;
      if (value !== undefined && value !== null && typeof value !== "object") return String(value);
    }
    return JSON.stringify(parsed, null, 2);
  }
  if (typeof parsed === "string") return parsed;
  return raw;
}

export function extractToolView(name: string, rawArgs: string, rawResult?: string): ToolView {
  const parsedArgs = parseMaybe(rawArgs);
  const args = isRecord(parsedArgs) ? parsedArgs : null;
  const toolName = name || "tool";
  const path = pickString(args, ["path", "file", "file_path", "filePath", "filename", "target_file", "target"]);
  const command = pickString(args, ["command", "cmd", "script"]);
  const url = pickString(args, ["url", "href", "link"]);
  const pattern = pickString(args, ["pattern", "query", "regex", "glob"]);
  const oldText = pickString(args, ["oldString", "old_string", "oldText", "old_text", "search", "find", "before"]);
  const newText = pickString(args, ["newString", "new_string", "newText", "new_text", "replace", "replacement", "after"]);
  const content = pickString(args, ["content", "text", "contents", "data", "file_text"]);
  const resultText = resultToText(rawResult);

  let summary = "";
  if (toolName === "read") summary = path ? shortPath(path) : compactJson(rawArgs, 60);
  else if (toolName === "write") summary = path ? shortPath(path) : "write file";
  else if (toolName === "edit") summary = path ? shortPath(path) : "edit file";
  else if (toolName === "bash") summary = command ? truncate(command.replace(/\s+/g, " "), 90) : compactJson(rawArgs, 70);
  else if (toolName === "glob" || toolName === "grep") {
    summary = [pattern, path ? `in ${shortPath(path, 30)}` : ""].filter(Boolean).join(" ") || compactJson(rawArgs, 70);
  } else if (toolName === "web_search") {
    summary = pattern ? truncate(pattern.replace(/\s+/g, " "), 90) : compactJson(rawArgs, 70);
  } else if (toolName === "web_fetch") {
    summary = url ? truncate(url.replace(/^https?:\/\//i, "").replace(/\/$/, ""), 90) : compactJson(rawArgs, 70);
  } else if (toolName === "submit_plan") {
    const goal = pickString(args, ["goal"]);
    summary = goal ? truncate(goal, 80) : "Submit plan for review";
  } else if (toolName === "update_task") {
    const id = pickString(args, ["taskId", "task_id", "id"]);
    const status = pickString(args, ["status"]);
    const outcome = /^Task\s+\S+\s+"([^"]+)"\s*->\s*(\w+)/.exec(resultText.trim());
    const label = outcome?.[1] ?? id;
    const nextStatus = outcome?.[2] ?? status;
    summary = [label, nextStatus ? `→ ${nextStatus}` : ""].filter(Boolean).join(" ") || "Update task";
  } else {
    summary = path ? shortPath(path) : compactJson(rawArgs, 80);
  }

  const prettyArgs = parsedArgs !== undefined ? JSON.stringify(parsedArgs, null, 2) : rawArgs || "{}";
  const prettyResult = rawResult ? (parseMaybe(rawResult) !== undefined ? JSON.stringify(parseMaybe(rawResult), null, 2) : rawResult) : "";

  const isEdit = Boolean(oldText !== undefined && newText !== undefined);
  const isWrite = content !== undefined && content !== null;

  return {
    name: toolName,
    summary: summary || toolName,
    path,
    url,
    command,
    pattern,
    oldText,
    newText,
    content,
    resultText,
    prettyArgs,
    prettyResult,
    isEdit,
    isWrite,
  };
}
