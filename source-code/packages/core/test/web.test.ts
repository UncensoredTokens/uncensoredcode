import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import type { ProviderConfig } from "@uncensoredcode/protocol";
import {
  createDefaultWebTransport,
  executeCoreTool,
  extractReadablePage,
  isPrivateAddress,
  normalizeWebUrl,
  parseSearchResults,
  summarizeToolCall,
  type WebPage,
  type WebSearchResult,
  type WebTransport,
} from "../src";
import { addFakeProvider, createFakeAdapter, eventsOfType, setupEngine, waitForEventType, type FakeAdapter, type FakeAdapterOptions } from "./helpers";

const SEARCH_RESULTS: WebSearchResult[] = [
  { title: "Example Domain", url: "https://example.com/a", domain: "example.com", snippet: "First result snippet." },
  { title: "Second Result", url: "https://example.org/b", domain: "example.org", snippet: "Second result snippet." },
];

const PAGE: WebPage = {
  url: "https://example.com/a",
  finalUrl: "https://example.com/a",
  title: "Example Page",
  contentType: "text/html",
  text: "Readable body text about widgets.",
  links: [{ text: "More", url: "https://example.com/more" }],
  truncated: false,
};

function fakeWeb(overrides: Partial<WebTransport> = {}): WebTransport & { searches: Array<{ query: string; limit: number }>; pages: Array<{ url: string; maxChars: number }> } {
  const searches: Array<{ query: string; limit: number }> = [];
  const pages: Array<{ url: string; maxChars: number }> = [];
  return {
    searches,
    pages,
    async search(query, options) {
      searches.push({ query, limit: options.limit });
      return SEARCH_RESULTS.slice(0, options.limit);
    },
    async fetchPage(url, options) {
      pages.push({ url, maxChars: options.maxChars });
      return { ...PAGE, url, finalUrl: url };
    },
    ...overrides,
  };
}

function fakeConfig(id: string): ProviderConfig {
  return {
    id,
    name: "Fake Provider",
    kind: "openai-compatible",
    preset: "custom",
    baseUrl: "http://fake.local/v1",
    models: ["fake-model"],
    defaultModel: "fake-model",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

async function setupWebEngine(options: FakeAdapterOptions, web = fakeWeb()) {
  const adapters = new Map<string, FakeAdapter>();
  adapters.set("fake", createFakeAdapter(fakeConfig("fake"), options));
  const ctx = await setupEngine({
    seedMock: false,
    webTransport: web,
    providerFactory: (config) => adapters.get(config.id) ?? createFakeAdapter(config, { steps: [] }),
  });
  await addFakeProvider(ctx.engine, "Fake Provider", { id: "fake" });
  return { ...ctx, web, adapter: adapters.get("fake")! };
}

describe("web safety helpers", () => {
  test("blocks loopback, private, link-local, multicast, reserved, and mapped addresses", () => {
    for (const address of [
      "127.0.0.1",
      "127.8.9.10",
      "0.0.0.0",
      "10.1.2.3",
      "100.64.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "192.0.2.5",
      "198.18.0.1",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "::",
      "fc00::1",
      "fd12::1",
      "fe80::1",
      "ff02::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::ffff:10.0.0.1",
      "2001:db8::1",
      "64:ff9b::7f00:1",
      "not-an-ip",
    ]) {
      expect(isPrivateAddress(address)).toBe(true);
    }
    for (const address of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700:4700::1111", "2001:4860:4860::8888", "::ffff:8.8.8.8"]) {
      expect(isPrivateAddress(address)).toBe(false);
    }
  });

  test("validates http(s) URLs and rejects unsafe forms", () => {
    expect(normalizeWebUrl("https://example.com/a?b=1#frag").toString()).toBe("https://example.com/a?b=1");
    expect(normalizeWebUrl("http://example.com").toString()).toBe("http://example.com/");
    expect(() => normalizeWebUrl("")).toThrow("non-empty");
    expect(() => normalizeWebUrl("not a url")).toThrow("Invalid URL");
    expect(() => normalizeWebUrl("file:///etc/passwd")).toThrow("Unsupported URL scheme");
    expect(() => normalizeWebUrl("javascript:alert(1)")).toThrow("Unsupported URL scheme");
    expect(() => normalizeWebUrl("ftp://example.com/file")).toThrow("Unsupported URL scheme");
    expect(() => normalizeWebUrl("https://user:pass@example.com")).toThrow("embedded usernames or passwords");
    expect(() => normalizeWebUrl(`https://example.com/${"a".repeat(2100)}`)).toThrow("too long");
  });
});

describe("search result parsing", () => {
  test("parses DuckDuckGo HTML results, decodes redirect links, and skips ads and duplicates", () => {
    const html = `
      <html><body>
        <div class="result result--ad"><a class="result__a" href="https://duckduckgo.com/y.js?ad=1">Sponsored</a></div>
        <div class="result results_links">
          <h2><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdocs%3Fx%3D1&amp;rut=abc">Example <b>Docs</b></a></h2>
          <a class="result__snippet" href="#">First   snippet
            text</a>
        </div>
        <div class="result results_links">
          <h2><a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdocs%3Fx%3D1">Duplicate</a></h2>
          <div class="result__snippet">Duplicate snippet</div>
        </div>
        <div class="result results_links">
          <h2><a class="result__a" href="https://example.org/page">Second</a></h2>
          <div class="result__snippet">Second snippet</div>
        </div>
      </body></html>`;
    const results = parseSearchResults(html, 5);
    expect(results).toEqual([
      { title: "Example Docs", url: "https://example.com/docs?x=1", domain: "example.com", snippet: "First snippet text" },
      { title: "Second", url: "https://example.org/page", domain: "example.org", snippet: "Second snippet" },
    ]);
    expect(parseSearchResults(html, 1)).toHaveLength(1);
  });

  test("parses DuckDuckGo Lite results", () => {
    const html = `
      <table>
        <tr><td><a class="result-link" href="https://example.com/a">Lite <b>One</b></a></td></tr>
        <tr><td class="result-snippet">Lite snippet one</td></tr>
        <tr><td><a class="result-link" href="https://example.org/b">Lite Two</a></td></tr>
        <tr><td class="result-snippet">Lite snippet two</td></tr>
      </table>`;
    expect(parseSearchResults(html, 5)).toEqual([
      { title: "Lite One", url: "https://example.com/a", domain: "example.com", snippet: "Lite snippet one" },
      { title: "Lite Two", url: "https://example.org/b", domain: "example.org", snippet: "Lite snippet two" },
    ]);
  });

  test("parses Bing results and decodes ck/a redirect links", () => {
    const target = Buffer.from("https://example.com/guide?q=1", "utf8").toString("base64url");
    const html = `
      <ol>
        <li class="b_algo"><h2><a href="https://www.bing.com/ck/a?!&amp;&amp;p=abc&amp;u=a1${target}&amp;ntb=1">Guide <strong>Title</strong></a></h2>
          <div class="b_caption"><p>Bing result snippet.</p></div></li>
        <li class="b_algo"><h2><a href="https://example.org/direct">Direct Result</a></h2>
          <div class="b_snippet">Direct snippet.</div></li>
      </ol>`;
    expect(parseSearchResults(html, 5)).toEqual([
      { title: "Guide Title", url: "https://example.com/guide?q=1", domain: "example.com", snippet: "Bing result snippet." },
      { title: "Direct Result", url: "https://example.org/direct", domain: "example.org", snippet: "Direct snippet." },
    ]);
  });
});

describe("readable page extraction", () => {
  test("extracts title, article text, and absolute links while dropping scripts", () => {
    const paragraphs = Array.from(
      { length: 6 },
      (_, i) =>
        `<p>Paragraph ${i + 1}: Widgets are useful tools for assembling reliable software systems. This article explains how widgets work in detail and why teams adopt them.</p>`,
    ).join("");
    const html = `<!doctype html><html><head><title>Widget Guide</title><script>alert('ignore me')</script><style>.x{color:red}</style></head>
      <body><nav><a href="/nav">Nav</a></nav><article><h1>Widget Guide</h1>${paragraphs}
      <p><a href="/docs/widget">Widget docs</a> and <a href="https://other.example/x#part">Other</a> <a href="mailto:x@example.com">Mail</a></p>
      </article><footer>Footer text</footer></body></html>`;
    const page = extractReadablePage(html, "https://example.com/articles/widgets");
    expect(page.title).toBe("Widget Guide");
    expect(page.text).toContain("Widgets are useful tools");
    expect(page.text).not.toContain("ignore me");
    expect(page.text).not.toContain("color:red");
    expect(page.links.map((link) => link.url)).toContain("https://example.com/docs/widget");
    expect(page.links.map((link) => link.url)).toContain("https://other.example/x");
    expect(page.links.some((link) => link.url.startsWith("mailto:"))).toBe(false);
  });

  test("falls back to visible body text when the page has no article", () => {
    const page = extractReadablePage("<html><head><title>Small</title></head><body><script>x()</script><p>Just one short line.</p></body></html>", "https://example.com/");
    expect(page.title).toBe("Small");
    expect(page.text).toBe("Just one short line.");
  });
});

describe("web tools", () => {
  test("web_search validates input, formats results, and caps the limit", async () => {
    const web = fakeWeb();
    const result = await executeCoreTool("web_search", { query: "  example   domain ", limit: 99 }, { workspace: "/tmp", web });
    expect(result.isError).toBe(false);
    expect(web.searches).toEqual([{ query: "example domain", limit: 10 }]);
    expect(result.output).toContain('Web search results for "example domain" (2):');
    expect(result.output).toContain("1. Example Domain — example.com");
    expect(result.output).toContain("   URL: https://example.com/a");
    expect(result.output).toContain("   First result snippet.");
    expect(result.output).toContain("cite sources with their URLs");

    expect((await executeCoreTool("web_search", { query: "x", limit: 0 }, { workspace: "/tmp", web })).isError).toBe(false);
    expect(web.searches.at(-1)?.limit).toBe(1);
    const empty = await executeCoreTool("web_search", { query: "   " }, { workspace: "/tmp", web });
    expect(empty.isError).toBe(true);
    expect(empty.output).toContain("query must be a non-empty string");
    const tooLong = await executeCoreTool("web_search", { query: "x".repeat(401) }, { workspace: "/tmp", web });
    expect(tooLong.isError).toBe(true);
  });

  test("web_search reports an empty result set clearly", async () => {
    const web = fakeWeb({ search: async () => [] });
    const result = await executeCoreTool("web_search", { query: "nothing at all" }, { workspace: "/tmp", web });
    expect(result.isError).toBe(false);
    expect(result.output).toContain("No web search results");
  });

  test("web_fetch formats page text, links, and truncation, and passes maxChars", async () => {
    const seen: Array<{ url: string; maxChars: number }> = [];
    const web = fakeWeb({
      fetchPage: async (url, options) => {
        seen.push({ url, maxChars: options.maxChars });
        return { ...PAGE, url, finalUrl: `${url}/final`, truncated: true };
      },
    });
    const result = await executeCoreTool("web_fetch", { url: "https://example.com/a", maxChars: 50000 }, { workspace: "/tmp", web });
    expect(result.isError).toBe(false);
    expect(seen).toEqual([{ url: "https://example.com/a", maxChars: 40000 }]);
    expect(result.output).toContain("Title: Example Page");
    expect(result.output).toContain("URL: https://example.com/a/final");
    expect(result.output).toContain("Requested URL: https://example.com/a");
    expect(result.output).toContain("Readable body text about widgets.");
    expect(result.output).toContain("page content truncated");
    expect(result.output).toContain("- More — https://example.com/more");

    const bad = await executeCoreTool("web_fetch", { url: 42 }, { workspace: "/tmp", web });
    expect(bad.isError).toBe(true);
    expect(bad.output).toContain("url must be a string");
  });

  test("the default web transport refuses local, private, and non-http requests before connecting", async () => {
    const web = createDefaultWebTransport();
    await expect(web.fetchPage("http://127.0.0.1:1/secret", { maxChars: 12000 })).rejects.toThrow("private, local, or reserved");
    await expect(web.fetchPage("http://[::1]:1/secret", { maxChars: 12000 })).rejects.toThrow("private, local, or reserved");
    await expect(web.fetchPage("http://localhost:1/secret", { maxChars: 12000 })).rejects.toThrow("local hostnames are not allowed");
    await expect(web.fetchPage("http://intranet/secret", { maxChars: 12000 })).rejects.toThrow("public domain name");
    await expect(web.fetchPage("file:///C:/Windows/win.ini", { maxChars: 12000 })).rejects.toThrow("Unsupported URL scheme");
    await expect(web.fetchPage("https://user:pass@example.com/", { maxChars: 12000 })).rejects.toThrow("embedded usernames or passwords");
  });

  test("web transport errors become tool errors and summaries are human-readable", async () => {
    const web = fakeWeb({
      fetchPage: async () => {
        throw new Error("boom");
      },
    });
    const result = await executeCoreTool("web_fetch", { url: "https://example.com" }, { workspace: "/tmp", web });
    expect(result.isError).toBe(true);
    expect(result.output).toBe("Error: boom");
    expect(summarizeToolCall("web_search", { query: "latest release notes" }, "{}")).toBe("Search the web for latest release notes");
    expect(summarizeToolCall("web_fetch", { url: "https://example.com/docs?x=1" }, "{}")).toBe("Read example.com/docs");
  });
});

describe("engine web research", () => {
  test("runs web_search then web_fetch without approvals by default and shows live activity", async () => {
    const web = fakeWeb();
    const ctx = await setupWebEngine(
      {
        steps: [
          { toolCalls: [{ name: "web_search", arguments: JSON.stringify({ query: "widget docs" }) }] },
          { toolCalls: [{ name: "web_fetch", arguments: JSON.stringify({ url: "https://example.com/a" }) }] },
          { text: "Widgets are documented at https://example.com/a." },
        ],
      },
      web,
    );
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Research widgets online" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(web.searches).toEqual([{ query: "widget docs", limit: 5 }]);
      expect(web.pages).toEqual([{ url: "https://example.com/a", maxChars: 12000 }]);
      const toolMessages = final.messages.filter((message) => message.role === "tool");
      expect(toolMessages.map((message) => message.toolName)).toEqual(["web_search", "web_fetch"]);
      expect(toolMessages[0].content).toContain("Example Domain");
      expect(toolMessages[1].content).toContain("Readable body text about widgets.");
      expect(toolMessages.every((message) => !message.isError)).toBe(true);
      const started = eventsOfType(ctx.events, "tool.started");
      expect(started[0].summary).toBe("Search the web for widget docs");
      expect(started[1].summary).toBe("Read example.com/a");
      expect(final.messages.at(-1)?.content).toContain("https://example.com/a");
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("an explicit Deny in Settings blocks web tools", async () => {
    const web = fakeWeb();
    const ctx = await setupWebEngine(
      {
        steps: [
          { toolCalls: [{ name: "web_search", arguments: JSON.stringify({ query: "blocked" }) }] },
          { text: "I could not search." },
        ],
      },
      web,
    );
    try {
      await ctx.engine.updateConfig({ permissions: { web_search: "deny", web_fetch: "deny" } });
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Search anyway", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      expect(web.searches).toEqual([]);
      const tool = ctx.engine.getSession(session.id).messages.find((message) => message.role === "tool");
      expect(tool?.isError).toBe(true);
      expect(tool?.content).toContain('Tool "web_search" is denied by the current permission settings.');
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("Ask setting creates an approval card, and allowing for the session grants the web tool", async () => {
    const web = fakeWeb();
    const ctx = await setupWebEngine(
      {
        steps: [
          { toolCalls: [{ name: "web_search", arguments: JSON.stringify({ query: "needs approval" }) }] },
          { text: "Searched after approval." },
        ],
      },
      web,
    );
    try {
      await ctx.engine.updateConfig({ permissions: { web_search: "ask" } });
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.updateSession(session.id, { access: "ask" });
      const sending = ctx.engine.sendMessage(session.id, { text: "Search with approval" });
      const [requested] = await waitForEventType(ctx.events, "approval.requested");
      expect(requested.approval.kind).toBe("tool");
      expect(requested.approval.toolName).toBe("web_search");
      expect(requested.approval.summary).toBe("Search the web for needs approval");
      expect(web.searches).toEqual([]);
      await ctx.engine.resolveApproval(requested.approval.id, "allow_session");
      await sending;
      await ctx.engine.waitForIdle(session.id);
      expect(web.searches).toEqual([{ query: "needs approval", limit: 5 }]);
      expect(ctx.engine.getSession(session.id).approvedTools).toContain("web_search");
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("Full Access skips Ask prompts but still honors Deny", async () => {
    const web = fakeWeb();
    const ctx = await setupWebEngine(
      {
        steps: [
          { toolCalls: [{ name: "web_fetch", arguments: JSON.stringify({ url: "https://example.com/a" }) }] },
          { text: "Fetched." },
        ],
      },
      web,
    );
    try {
      await ctx.engine.updateConfig({ permissions: { web_fetch: "ask" } });
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.updateSession(session.id, { access: "full" });
      await ctx.engine.sendMessage(session.id, { text: "Fetch it" });
      await ctx.engine.waitForIdle(session.id);
      expect(web.pages).toHaveLength(1);
      expect(eventsOfType(ctx.events, "approval.requested")).toHaveLength(0);

      await ctx.engine.updateConfig({ permissions: { web_fetch: "deny" } });
      await ctx.engine.sendMessage(session.id, { text: "Fetch again" });
      await ctx.engine.waitForIdle(session.id);
      expect(web.pages).toHaveLength(1);
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("a research subagent can use web_search and web_fetch with its own fresh context", async () => {
    const web = fakeWeb();
    let subagentStep = 0;
    const ctx = await setupWebEngine(
      {
        steps: (request) => {
          const system = request.messages[0]?.content ?? "";
          if (system.includes("You are an UncensoredCode subagent")) {
            if (subagentStep++ === 0) {
              return { toolCalls: [{ name: "web_search", arguments: JSON.stringify({ query: "subagent web query" }) }] };
            }
            return { text: "Subagent report: Example Domain is at https://example.com/a." };
          }
          return { text: "Parent done." };
        },
      },
      web,
    );
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      const started = await ctx.engine.startSubagent(session.id, { title: "Web scout", task: "Search the web for examples.", access: "research" });
      await ctx.engine.waitForIdle(session.id);
      const fresh = ctx.engine.getSession(session.id);
      const detail = ctx.engine.getSubagent(session.id, started.subagent.id);
      expect(fresh.subagents[0]?.status).toBe("done");
      expect(detail.messages.some((message) => message.role === "tool" && message.toolName === "web_search" && message.content.includes("Example Domain"))).toBe(true);
      expect(fresh.subagents[0]?.summary).toContain("Subagent report");
      expect(web.searches).toEqual([{ query: "subagent web query", limit: 5 }]);
      const childRequest = ctx.adapter.requests.find((request) => request.messages[0]?.content.includes("You are an UncensoredCode subagent"));
      expect(childRequest?.messages[0].content).toContain("web_search, web_fetch");
      expect(childRequest?.tools?.map((tool) => tool.name)).toEqual(["read", "glob", "grep", "web_search", "web_fetch"]);
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("thinking level defaults to high, persists on the session, and is sent to the provider", async () => {
    const web = fakeWeb();
    const ctx = await setupWebEngine({ steps: [{ text: "First answer." }, { text: "Second answer." }] }, web);
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      expect(session.thinkingLevel).toBe("high");
      await ctx.engine.sendMessage(session.id, { text: "Hello" });
      await ctx.engine.waitForIdle(session.id);
      expect(ctx.adapter.requests[0]?.reasoningEffort).toBe("high");

      const updated = await ctx.engine.updateSession(session.id, { thinkingLevel: "low" });
      expect(updated.thinkingLevel).toBe("low");
      await ctx.engine.sendMessage(session.id, { text: "Again" });
      await ctx.engine.waitForIdle(session.id);
      expect(ctx.adapter.requests.at(-1)?.reasoningEffort).toBe("low");

      const support = await ctx.engine.getThinkingSupport("fake", "fake-model");
      expect(support).toEqual({ support: "supported", modelId: "fake-model" });
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("getSessionChanges returns per-file diffs from checkpoints for the session and latest run", async () => {
    const web = fakeWeb();
    const ctx = await setupWebEngine(
      {
        steps: [
          {
            toolCalls: [
              { name: "write", arguments: JSON.stringify({ path: "new.txt", content: "created line\n" }) },
              { name: "edit", arguments: JSON.stringify({ path: "old.txt", oldString: "before", newString: "after" }) },
            ],
          },
          { text: "Files updated." },
        ],
      },
      web,
    );
    try {
      writeFileSync(path.join(ctx.workspace, "old.txt"), "before\n", "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      const empty = await ctx.engine.getSessionChanges(session.id);
      expect(empty.files).toEqual([]);
      expect(empty.truncated).toBe(false);

      await ctx.engine.sendMessage(session.id, { text: "Update the files", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);

      const changes = await ctx.engine.getSessionChanges(session.id, "session");
      expect(changes.scope).toBe("session");
      expect(changes.truncated).toBe(false);
      expect(changes.baseSha).toBeTruthy();
      expect(changes.headSha).toBeTruthy();
      const byPath = new Map(changes.files.map((file) => [file.path, file]));
      expect([...byPath.keys()].sort()).toEqual(["new.txt", "old.txt"]);
      expect(byPath.get("new.txt")).toMatchObject({ status: "added", additions: 1, deletions: 0 });
      expect(byPath.get("new.txt")?.patch).toContain("+created line");
      expect(byPath.get("old.txt")).toMatchObject({ status: "modified", additions: 1, deletions: 1 });
      expect(byPath.get("old.txt")?.patch).toContain("-before");
      expect(byPath.get("old.txt")?.patch).toContain("+after");

      const runChanges = await ctx.engine.getSessionChanges(session.id, "run");
      expect(runChanges.files.map((file) => file.path).sort()).toEqual(["new.txt", "old.txt"]);
      expect(runChanges.baseSha).toBe(changes.baseSha);

      const undone = await ctx.engine.undo(session.id);
      expect(undone.restored).toBe(true);
      const afterUndo = await ctx.engine.getSessionChanges(session.id);
      expect(afterUndo.files).toEqual([]);
    } finally {
      await ctx.cleanup();
    }
  }, 20000);
});
