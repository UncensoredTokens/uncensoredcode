import type { Message } from "./index";

export type ActivityToolStatus = "running" | "done" | "error" | "cancelled";

export interface ActivityToolLike {
  id: string;
  name: string;
  arguments: string;
  result?: string;
  isError?: boolean;
  status: ActivityToolStatus;
  summary?: string;
}

export interface ActivityCounts {
  created: string[];
  edited: string[];
  commands: number;
  webSearches: number;
  webPages: number;
  filesRead: number;
  fileSearches: number;
  failed: number;
  total: number;
  parts: string[];
}

function parseArgs(raw: string): Record<string, unknown> | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  try {
    const value: unknown = JSON.parse(trimmed);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function stringArg(args: Record<string, unknown> | null, keys: string[]): string | undefined {
  if (!args) return undefined;
  for (const key of keys) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function isFailed(tool: ActivityToolLike): boolean {
  return tool.status === "error" || Boolean(tool.isError);
}

/** Aggregate a list of tool calls into the verb-led work-log counts shown in the desktop and terminal. */
export function summarizeActivity(tools: ActivityToolLike[]): ActivityCounts {
  const created = new Set<string>();
  const edited = new Set<string>();
  let commands = 0;
  let webSearches = 0;
  let webPages = 0;
  let filesRead = 0;
  let fileSearches = 0;
  let failed = 0;

  for (const tool of tools) {
    const args = parseArgs(tool.arguments);
    const failedTool = isFailed(tool);
    if (failedTool) failed += 1;
    switch (tool.name) {
      case "write": {
        if (!failedTool && tool.status !== "cancelled") created.add(stringArg(args, ["path", "file_path", "file"]) ?? tool.id);
        break;
      }
      case "edit": {
        if (!failedTool && tool.status !== "cancelled") edited.add(stringArg(args, ["path", "file_path", "file"]) ?? tool.id);
        break;
      }
      case "bash":
        commands += 1;
        break;
      case "web_search":
        webSearches += 1;
        break;
      case "web_fetch":
        webPages += 1;
        break;
      case "read":
        filesRead += 1;
        break;
      case "glob":
      case "grep":
        fileSearches += 1;
        break;
      default:
        break;
    }
  }

  // A file that was created and then edited is reported as created, not counted in both buckets.
  for (const path of created) edited.delete(path);

  const parts: string[] = [];
  if (created.size > 0) parts.push(`${created.size === 1 ? "Created" : "Created"} ${plural(created.size, "file")}`);
  if (edited.size > 0) parts.push(`Edited ${plural(edited.size, "file")}`);
  if (commands > 0) parts.push(`Ran ${plural(commands, "command")}`);
  if (webSearches > 0 || webPages > 0) {
    const detail: string[] = [];
    if (webSearches > 0) detail.push(plural(webSearches, "search", "searches"));
    if (webPages > 0) detail.push(plural(webPages, "page"));
    parts.push(`Used browser (${detail.join(", ")})`);
  }
  if (filesRead > 0) parts.push(`Read ${plural(filesRead, "file")}`);
  if (fileSearches > 0) parts.push(`Searched files ${plural(fileSearches, "time")}`);
  if (parts.length === 0 && failed === 0) {
    if (tools.length === 0) parts.push("Reasoning");
    else parts.push(plural(tools.length, "action"));
  }

  return {
    created: [...created],
    edited: [...edited],
    commands,
    webSearches,
    webPages,
    filesRead,
    fileSearches,
    failed,
    total: tools.length,
    parts,
  };
}

export interface ResearchSearchResult {
  title: string;
  url: string;
  domain?: string;
  snippet?: string;
}

export interface ResearchSourceBase {
  id: string;
  kind: "search" | "page";
  createdAt: string;
  isError: boolean;
}

export interface ResearchSearchSource extends ResearchSourceBase {
  kind: "search";
  query: string;
  results: ResearchSearchResult[];
}

export interface ResearchPageSource extends ResearchSourceBase {
  kind: "page";
  title: string;
  url: string;
  domain: string;
  requestedUrl?: string;
  excerpt: string;
  contentType?: string;
  truncated: boolean;
}

export type ResearchSource = ResearchSearchSource | ResearchPageSource;

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

function parseSearchOutput(output: string): { query: string; results: ResearchSearchResult[] } {
  const lines = output.split(/\r?\n/);
  const header = /^Web search results for "(.*)" \((\d+)\):?$/i.exec(lines[0]?.trim() ?? "");
  const query = header?.[1] ?? "";
  const results: ResearchSearchResult[] = [];
  let current: ResearchSearchResult | null = null;
  for (const rawLine of lines.slice(1)) {
    const line = rawLine.trimEnd();
    const item = /^(\d+)\.\s+(.*)$/.exec(line);
    if (item) {
      if (current) results.push(current);
      const heading = item[2];
      const split = heading.lastIndexOf(" — ");
      current = {
        title: split > 0 ? heading.slice(0, split) : heading,
        url: "",
        ...(split > 0 ? { domain: heading.slice(split + 3) } : {}),
        snippet: "",
      };
      continue;
    }
    if (!current) continue;
    const urlLine = /^\s+URL:\s*(\S+)/.exec(line);
    if (urlLine) {
      current.url = urlLine[1];
      if (!current.domain) current.domain = domainOf(current.url);
      continue;
    }
    if (/^\s{3}\S/.test(line)) {
      const snippet = line.trim();
      if (snippet && !snippet.startsWith("Use web_fetch")) current.snippet = current.snippet ? `${current.snippet} ${snippet}` : snippet;
    }
  }
  if (current) results.push(current);
  return { query, results };
}

function parsePageOutput(output: string, fallbackUrl: string): Omit<ResearchPageSource, "id" | "kind" | "createdAt" | "isError"> {
  const lines = output.split(/\r?\n/);
  let title = "";
  let url = fallbackUrl;
  let requestedUrl: string | undefined;
  let contentType: string | undefined;
  let bodyStart = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("Title: ")) title = line.slice(7).trim();
    else if (line.startsWith("URL: ")) url = line.slice(5).trim();
    else if (line.startsWith("Requested URL: ")) requestedUrl = line.slice(15).trim();
    else if (line.startsWith("Content-Type: ")) contentType = line.slice(14).trim();
    else if (line.trim() === "") {
      bodyStart = i + 1;
      break;
    }
  }
  let excerpt = lines.slice(bodyStart).join("\n").trim();
  const linksAt = excerpt.search(/\n\nLinks on this page:\n/);
  if (linksAt !== -1) excerpt = excerpt.slice(0, linksAt).trim();
  const truncated = /\.\.\. \(page content truncated/.test(excerpt);
  excerpt = excerpt.replace(/\n*\.\.\. \(page content truncated[^\n]*\)\s*$/, "").trim();
  return {
    title: title || domainOf(url) || "Web page",
    url,
    domain: domainOf(url),
    ...(requestedUrl && requestedUrl !== url ? { requestedUrl } : {}),
    excerpt,
    ...(contentType ? { contentType } : {}),
    truncated,
  };
}

/** Collect web searches and fetched pages from a session's transcript for the Sources panel. */
export function collectResearchSources(messages: Message[]): ResearchSource[] {
  const toolResults = new Map<string, Message>();
  for (const message of messages) {
    if (message.role === "tool" && message.toolCallId) toolResults.set(message.toolCallId, message);
  }
  const sources: ResearchSource[] = [];
  for (const message of messages) {
    if (message.role !== "assistant" || !message.toolCalls) continue;
    for (const call of message.toolCalls) {
      if (call.name !== "web_search" && call.name !== "web_fetch") continue;
      const args = parseArgs(call.arguments) ?? {};
      const result = toolResults.get(call.id);
      const output = result?.content ?? "";
      const isError = Boolean(result?.isError);
      const createdAt = result?.createdAt ?? message.createdAt;
      if (call.name === "web_search") {
        const parsed = parseSearchOutput(output);
        sources.push({
          id: call.id,
          kind: "search",
          createdAt,
          isError,
          query: parsed.query || stringArg(args, ["query", "q"]) || "Web search",
          results: parsed.results,
        });
      } else {
        const fallbackUrl = stringArg(args, ["url"]) ?? "";
        if (isError) {
          sources.push({
            id: call.id,
            kind: "page",
            createdAt,
            isError: true,
            title: fallbackUrl || "Web page",
            url: fallbackUrl,
            domain: domainOf(fallbackUrl),
            excerpt: output,
            truncated: false,
          });
        } else {
          sources.push({
            id: call.id,
            kind: "page",
            createdAt,
            isError: false,
            ...parsePageOutput(output, fallbackUrl),
          });
        }
      }
    }
  }
  return sources;
}
