import { describe, expect, test } from "bun:test";
import { collectResearchSources, summarizeActivity, type ActivityToolLike, type Message } from "../src";

function tool(partial: Partial<ActivityToolLike> & Pick<ActivityToolLike, "id" | "name">): ActivityToolLike {
  return { arguments: "{}", status: "done", ...partial };
}

describe("summarizeActivity", () => {
  test("builds verb-led categories and separates browser work from file reads", () => {
    const tools: ActivityToolLike[] = [
      tool({ id: "1", name: "web_search", arguments: JSON.stringify({ query: "docs" }) }),
      tool({ id: "2", name: "web_fetch", arguments: JSON.stringify({ url: "https://example.com" }), status: "error", isError: true }),
      tool({ id: "3", name: "write", arguments: JSON.stringify({ path: "new.ts" }) }),
      tool({ id: "4", name: "edit", arguments: JSON.stringify({ path: "new.ts" }) }),
      tool({ id: "5", name: "edit", arguments: JSON.stringify({ path: "old.ts" }) }),
      tool({ id: "6", name: "edit", arguments: JSON.stringify({ path: "failed.ts" }), status: "error", isError: true }),
      tool({ id: "7", name: "bash", arguments: JSON.stringify({ command: "bun test" }) }),
      tool({ id: "8", name: "read", arguments: JSON.stringify({ path: "a.ts" }) }),
      tool({ id: "9", name: "read", arguments: JSON.stringify({ path: "b.ts" }) }),
      tool({ id: "10", name: "grep", arguments: JSON.stringify({ pattern: "x" }) }),
      tool({ id: "11", name: "glob", arguments: JSON.stringify({ pattern: "*" }) }),
    ];
    const stats = summarizeActivity(tools);
    expect(stats.created).toEqual(["new.ts"]);
    expect(stats.edited).toEqual(["old.ts"]);
    expect(stats.commands).toBe(1);
    expect(stats.webSearches).toBe(1);
    expect(stats.webPages).toBe(1);
    expect(stats.filesRead).toBe(2);
    expect(stats.fileSearches).toBe(2);
    expect(stats.failed).toBe(2);
    expect(stats.parts).toEqual([
      "Created 1 file",
      "Edited 1 file",
      "Ran 1 command",
      "Used browser (1 search, 1 page)",
      "Read 2 files",
      "Searched files 2 times",
    ]);
    expect(stats.parts.join(" · ")).not.toContain("read ·");
  });

  test("handles empty, reasoning-only, and failure-only work", () => {
    expect(summarizeActivity([]).parts).toEqual(["Reasoning"]);
    expect(summarizeActivity([tool({ id: "a", name: "subagent" })]).parts).toEqual(["1 action"]);
    const failed = summarizeActivity([tool({ id: "a", name: "web_search", status: "error", isError: true })]);
    expect(failed.failed).toBe(1);
    expect(failed.parts).toEqual(["Used browser (1 search)"]);
  });
});

describe("collectResearchSources", () => {
  const messages: Message[] = [
    {
      id: "m1",
      role: "assistant",
      content: "Let me research.",
      createdAt: "2026-12-27T10:00:00.000Z",
      toolCalls: [
        { id: "s1", name: "web_search", arguments: JSON.stringify({ query: "widget docs" }) },
        { id: "p1", name: "web_fetch", arguments: JSON.stringify({ url: "https://example.com/guide" }) },
        { id: "p2", name: "web_fetch", arguments: JSON.stringify({ url: "http://127.0.0.1/secret" }) },
      ],
    },
    {
      id: "m2",
      role: "tool",
      toolCallId: "s1",
      toolName: "web_search",
      createdAt: "2026-12-27T10:00:01.000Z",
      content: [
        'Web search results for "widget docs" (2):',
        "1. Widget Guide — example.com",
        "   URL: https://example.com/guide",
        "   All about widgets.",
        "2. Other Source",
        "   URL: https://other.example/x",
        "   Another snippet.",
        "Use web_fetch on the most promising URLs before relying on their details, and cite sources with their URLs.",
      ].join("\n"),
    },
    {
      id: "m3",
      role: "tool",
      toolCallId: "p1",
      toolName: "web_fetch",
      createdAt: "2026-12-27T10:00:02.000Z",
      content: [
        "Title: Widget Guide",
        "URL: https://example.com/guide",
        "Requested URL: https://example.com/old",
        "Content-Type: text/html",
        "",
        "Widgets are useful.",
        "",
        "Links on this page:",
        "- More — https://example.com/more",
      ].join("\n"),
    },
    {
      id: "m4",
      role: "tool",
      toolCallId: "p2",
      toolName: "web_fetch",
      isError: true,
      createdAt: "2026-12-27T10:00:03.000Z",
      content: "Error: Refusing to fetch 127.0.0.1: private, local, or reserved network addresses are not allowed.",
    },
  ];

  test("extracts searches, parsed results, fetched page excerpts, redirects, and errors", () => {
    const sources = collectResearchSources(messages);
    expect(sources).toHaveLength(3);
    expect(sources[0]).toMatchObject({
      kind: "search",
      query: "widget docs",
      isError: false,
      createdAt: "2026-12-27T10:00:01.000Z",
    });
    if (sources[0].kind === "search") {
      expect(sources[0].results).toEqual([
        { title: "Widget Guide", url: "https://example.com/guide", domain: "example.com", snippet: "All about widgets." },
        { title: "Other Source", url: "https://other.example/x", domain: "other.example", snippet: "Another snippet." },
      ]);
    }
    expect(sources[1]).toMatchObject({
      kind: "page",
      title: "Widget Guide",
      url: "https://example.com/guide",
      domain: "example.com",
      requestedUrl: "https://example.com/old",
      excerpt: "Widgets are useful.",
      truncated: false,
      isError: false,
    });
    expect(sources[2]).toMatchObject({
      kind: "page",
      url: "http://127.0.0.1/secret",
      domain: "127.0.0.1",
      isError: true,
    });
    expect(sources[2].kind === "page" ? sources[2].excerpt : "").toContain("Refusing to fetch");
  });

  test("returns nothing for sessions without web tools", () => {
    expect(collectResearchSources([])).toEqual([]);
    expect(collectResearchSources([{ id: "m", role: "assistant", content: "hi", createdAt: "2026-12-27T10:00:00.000Z" }])).toEqual([]);
  });
});
