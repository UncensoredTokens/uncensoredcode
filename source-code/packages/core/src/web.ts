import * as dns from "node:dns/promises";
import * as http from "node:http";
import * as https from "node:https";
import * as net from "node:net";
import { Readable } from "node:stream";
import * as zlib from "node:zlib";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { ToolError } from "./toolError";

export interface WebSearchResult {
  title: string;
  url: string;
  domain: string;
  snippet: string;
}

export interface WebPageLink {
  text: string;
  url: string;
}

export interface WebPage {
  url: string;
  finalUrl: string;
  title: string;
  contentType: string;
  text: string;
  links: WebPageLink[];
  truncated: boolean;
}

export interface WebTransport {
  search(query: string, options: { limit: number; signal?: AbortSignal }): Promise<WebSearchResult[]>;
  fetchPage(url: string, options: { maxChars: number; signal?: AbortSignal }): Promise<WebPage>;
}

const REQUEST_TIMEOUT_MS = 15000;
const MAX_REDIRECTS = 5;
const MAX_RAW_BYTES = 2 * 1024 * 1024;
const MAX_DECODED_BYTES = 4 * 1024 * 1024;
const MAX_LINKS = 40;
const MAX_URL_LENGTH = 2000;
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const DUCKDUCKGO_HTML = "https://html.duckduckgo.com/html/";
const DUCKDUCKGO_LITE = "https://lite.duckduckgo.com/lite/";
const BING_SEARCH = "https://www.bing.com/search";

function cleanInline(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function normalizeText(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v\u00a0]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function ipv4Octets(address: string): number[] | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value < 0 || value > 255) return null;
    octets.push(value);
  }
  return octets;
}

function isPublicIPv4(octets: number[]): boolean {
  const [a, b, c] = octets;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 192 && b === 88 && c === 99) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  if (a >= 224) return false;
  return true;
}

function parseIPv6(address: string): number[] | null {
  let value = address.trim().toLowerCase();
  const zone = value.indexOf("%");
  if (zone !== -1) value = value.slice(0, zone);
  if (!value.includes(":")) return null;

  // Convert a trailing dotted IPv4 part (for example ::ffff:127.0.0.1) into two hextets.
  const lastColon = value.lastIndexOf(":");
  const tail = value.slice(lastColon + 1);
  if (tail.includes(".")) {
    const v4 = ipv4Octets(tail);
    if (!v4) return null;
    value = `${value.slice(0, lastColon + 1)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }

  const halves = value.split("::");
  if (halves.length > 2) return null;
  const parseHalf = (half: string): number[] | null => {
    if (half === "") return [];
    const out: number[] = [];
    for (const piece of half.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(piece)) return null;
      out.push(Number.parseInt(piece, 16));
    }
    return out;
  };
  const left = parseHalf(halves[0]);
  const right = halves.length === 2 ? parseHalf(halves[1]) : [];
  if (!left || !right) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...Array.from({ length: missing }, () => 0), ...right];
}

function isPublicIPv6(address: string): boolean {
  const h = parseIPv6(address);
  if (!h) return false;

  // IPv4-mapped (::ffff:a.b.c.d) and deprecated IPv4-compatible (::a.b.c.d) forms.
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && (h[5] === 0xffff || h[5] === 0)) {
    return isPublicIPv4([h[6] >> 8, h[6] & 0xff, h[7] >> 8, h[7] & 0xff]);
  }

  // Only global unicast (2000::/3) can be public. This already excludes ::1, ::, fc00::/7,
  // fe80::/10, ff00::/8, NAT64 (64:ff9b::/96), discard (100::/64), and Teredo (2001::/32).
  if ((h[0] & 0xe000) !== 0x2000) return false;
  if (h[0] === 0x2001 && h[1] === 0x0db8) return false; // documentation
  if (h[0] === 0x2001 && h[1] === 0x0002 && h[2] === 0x0000) return false; // benchmarking
  if (h[0] === 0x2001 && (h[1] & 0xfff0) === 0x0010) return false; // ORCHID
  if (h[0] === 0x2002) return false; // 6to4 can embed private IPv4 space
  if (h[0] === 0x3fff && (h[1] & 0xf000) === 0) return false; // documentation (3fff::/20)
  return true;
}

/** True when an IP literal is loopback, private, link-local, multicast, reserved, or otherwise not public. */
export function isPrivateAddress(address: string): boolean {
  const trimmed = address.trim().replace(/^\[|\]$/g, "");
  const family = net.isIP(trimmed);
  if (family === 4) {
    const octets = ipv4Octets(trimmed);
    return !octets || !isPublicIPv4(octets);
  }
  if (family === 6) return !isPublicIPv6(trimmed);
  return true;
}

/** Parse and validate an http(s) URL for fetching. Credentials, fragments, and unsupported schemes are rejected. */
export function normalizeWebUrl(raw: unknown): URL {
  if (typeof raw !== "string" || !raw.trim()) throw new ToolError("url is required and must be a non-empty string.");
  const trimmed = raw.trim();
  if (trimmed.length > MAX_URL_LENGTH) throw new ToolError(`url is too long (max ${MAX_URL_LENGTH} characters).`);
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new ToolError(`Invalid URL "${trimmed}". Include http:// or https://.`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ToolError(`Unsupported URL scheme "${url.protocol}". Only http and https URLs can be fetched.`);
  }
  if (url.username || url.password) throw new ToolError("URLs with embedded usernames or passwords are not allowed.");
  if (!url.hostname) throw new ToolError("URL is missing a hostname.");
  url.hash = "";
  return url;
}

function isPrivateHostName(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, "");
  if (lower === "localhost" || lower.endsWith(".localhost") || lower.endsWith(".local") || lower.endsWith(".internal") || lower.endsWith(".home.arpa")) {
    return true;
  }
  return false;
}

interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

type LookupAddress = { address: string; family: number };

async function resolvePublicHost(url: URL): Promise<ResolvedAddress> {
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const literal = net.isIP(hostname);
  if (literal) {
    if (isPrivateAddress(hostname)) throw new ToolError(`Refusing to fetch ${url.hostname}: private, local, or reserved network addresses are not allowed.`);
    return { address: hostname, family: literal as 4 | 6 };
  }
  if (isPrivateHostName(hostname)) throw new ToolError(`Refusing to fetch ${url.hostname}: local hostnames are not allowed.`);
  if (!hostname.includes(".")) throw new ToolError(`Refusing to fetch "${hostname}": enter a public domain name.`);

  let addresses: LookupAddress[];
  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new ToolError(`Could not resolve host "${hostname}". Check the URL or your internet connection.`);
  }
  if (!addresses || addresses.length === 0) throw new ToolError(`Could not resolve host "${hostname}".`);
  if (addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new ToolError(`Refusing to fetch ${url.hostname}: it resolves to a private, local, or reserved network address.`);
  }
  const chosen = addresses.find((entry) => entry.family === 4) ?? addresses[0];
  return { address: chosen.address, family: chosen.family === 6 ? 6 : 4 };
}

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  truncated: boolean;
}

function requestOnce(url: URL, resolved: ResolvedAddress, signal?: AbortSignal): Promise<RawResponse> {
  return new Promise<RawResponse>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ToolError("Web request was cancelled."));
      return;
    }
    const transport = url.protocol === "https:" ? https : http;
    const lookup = ((
      _hostname: string,
      options: { all?: boolean } | undefined,
      callback: (error: Error | null, address: string | LookupAddress[], family?: number) => void,
    ) => {
      if (options && options.all) callback(null, [{ address: resolved.address, family: resolved.family }]);
      else callback(null, resolved.address, resolved.family);
    }) as unknown as https.RequestOptions["lookup"];

    let settled = false;
    let timedOut = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fn();
    };
    const fail = (error: Error) => {
      finish(() => reject(error));
    };

    const request = transport.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers: {
          "user-agent": USER_AGENT,
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,application/json;q=0.7,*/*;q=0.5",
          "accept-language": "en-US,en;q=0.8",
          "accept-encoding": "gzip, deflate, br",
          connection: "close",
        },
        lookup,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let bytes = 0;
        let truncated = false;
        response.on("data", (chunk: Buffer | string) => {
          const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
          const remaining = MAX_RAW_BYTES - bytes;
          if (remaining <= 0) {
            truncated = true;
            return;
          }
          if (buffer.byteLength > remaining) {
            chunks.push(buffer.subarray(0, remaining));
            bytes += remaining;
            truncated = true;
          } else {
            chunks.push(buffer);
            bytes += buffer.byteLength;
          }
        });
        response.on("end", () => {
          finish(() => {
            resolve({
              status: response.statusCode ?? 0,
              headers: response.headers,
              body: Buffer.concat(chunks),
              truncated,
            });
          });
        });
        response.on("error", (error) => fail(error));
        response.on("aborted", () => fail(new Error("Connection closed before the page finished loading.")));
      },
    );

    const onAbort = () => {
      request.destroy();
      fail(new ToolError("Web request was cancelled."));
    };
    const timer = setTimeout(() => {
      timedOut = true;
      request.destroy();
      fail(new ToolError(`Request timed out after ${REQUEST_TIMEOUT_MS / 1000} seconds.`));
    }, REQUEST_TIMEOUT_MS);
    signal?.addEventListener("abort", onAbort, { once: true });
    request.on("error", (error) => {
      if (timedOut) return;
      fail(error);
    });
    request.end();
  });
}

interface SafeResponse {
  finalUrl: URL;
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  truncated: boolean;
}

async function safeGet(rawUrl: string | URL, signal?: AbortSignal): Promise<SafeResponse> {
  let current = typeof rawUrl === "string" ? normalizeWebUrl(rawUrl) : normalizeWebUrl(rawUrl.toString());
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const resolved = await resolvePublicHost(current);
    let response: RawResponse;
    try {
      response = await requestOnce(current, resolved, signal);
    } catch (error) {
      if (error instanceof ToolError) throw error;
      if (signal?.aborted) throw new ToolError("Web request was cancelled.");
      const code = (error as NodeJS.ErrnoException)?.code;
      const detail = error instanceof Error ? error.message : String(error);
      if (code === "ENOTFOUND") throw new ToolError(`Could not resolve host "${current.hostname}".`);
      if (code === "ECONNREFUSED") throw new ToolError(`Connection refused by ${current.hostname}.`);
      if (code === "ECONNRESET") throw new ToolError(`Connection reset by ${current.hostname}.`);
      throw new ToolError(`Could not fetch ${current.hostname}: ${detail}`);
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.location;
      if (!location) throw new ToolError(`HTTP ${response.status} redirect from ${current.hostname} did not include a Location header.`);
      if (redirects === MAX_REDIRECTS) throw new ToolError(`Too many redirects (max ${MAX_REDIRECTS}) while fetching ${current.hostname}.`);
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        throw new ToolError(`Invalid redirect location from ${current.hostname}.`);
      }
      current = normalizeWebUrl(next.toString());
      continue;
    }
    return { finalUrl: current, status: response.status, headers: response.headers, body: response.body, truncated: response.truncated };
  }
  throw new ToolError(`Too many redirects while fetching ${current.hostname}.`);
}

async function collectLimited(stream: NodeJS.ReadableStream, maxBytes: number): Promise<{ buffer: Buffer; truncated: boolean }> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  let truncated = false;
  for await (const chunk of stream as AsyncIterable<Buffer | string>) {
    const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    const remaining = maxBytes - bytes;
    if (remaining <= 0) {
      truncated = true;
      break;
    }
    if (buffer.byteLength > remaining) {
      chunks.push(buffer.subarray(0, remaining));
      bytes += remaining;
      truncated = true;
      break;
    }
    chunks.push(buffer);
    bytes += buffer.byteLength;
  }
  if (truncated) {
    const destroyable = stream as unknown as { destroy?: () => void };
    destroyable.destroy?.();
  }
  return { buffer: Buffer.concat(chunks), truncated };
}

async function decodeBody(raw: Buffer, encodingHeader: string | string[] | undefined, alreadyTruncated: boolean): Promise<{ buffer: Buffer; truncated: boolean }> {
  const rawEncoding = Array.isArray(encodingHeader) ? encodingHeader.join(",") : encodingHeader ?? "";
  const encodings = rawEncoding
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry && entry !== "identity");
  if (encodings.length === 0) {
    const truncated = alreadyTruncated || raw.byteLength > MAX_DECODED_BYTES;
    return { buffer: raw.subarray(0, MAX_DECODED_BYTES), truncated };
  }
  // Decode in the reverse order the encodings were applied.
  let current = raw;
  let truncated = alreadyTruncated;
  for (const encoding of encodings.reverse()) {
    let decoder: NodeJS.ReadWriteStream;
    if (encoding === "gzip" || encoding === "x-gzip") decoder = zlib.createGunzip();
    else if (encoding === "deflate") decoder = zlib.createInflate();
    else if (encoding === "br") decoder = zlib.createBrotliDecompress();
    else throw new ToolError(`Unsupported content encoding "${encoding}".`);
    const source = Readable.from([current]);
    let result: { buffer: Buffer; truncated: boolean };
    try {
      result = await collectLimited(source.pipe(decoder) as unknown as NodeJS.ReadableStream, MAX_DECODED_BYTES);
    } catch {
      throw new ToolError(
        truncated
          ? "The server response was too large to decode. The page may be too big to read."
          : "The server sent a compressed response that could not be decoded.",
      );
    }
    if (result.truncated) truncated = true;
    current = result.buffer;
  }
  return { buffer: current, truncated };
}

function decodeText(buffer: Buffer, contentType: string): string {
  const charsetMatch = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(contentType);
  const charset = charsetMatch?.[1]?.trim() || "utf-8";
  try {
    return new TextDecoder(charset as ConstructorParameters<typeof TextDecoder>[0]).decode(buffer);
  } catch {
    return new TextDecoder("utf-8").decode(buffer);
  }
}

interface DomElement {
  textContent: string | null;
  getAttribute(name: string): string | null;
  querySelector(selector: string): DomElement | null;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
  remove(): void;
}

interface DomDocument {
  body?: DomElement | null;
  documentElement?: DomElement | null;
  querySelector(selector: string): DomElement | null;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
}

function parseHtmlDocument(html: string): DomDocument {
  return parseHTML(html).document as unknown as DomDocument;
}

function decodeDuckDuckGoHref(rawHref: string | null | undefined): string | null {
  const href = (rawHref ?? "").trim();
  if (!href) return null;
  let candidate = href.startsWith("//") ? `https:${href}` : href;
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    if ((host === "duckduckgo.com" || host.endsWith(".duckduckgo.com")) && (parsed.pathname === "/l/" || parsed.pathname === "/l")) {
      const target = parsed.searchParams.get("uddg");
      if (target) candidate = target;
      else return null;
    }
  } catch {
    return null;
  }
  try {
    const target = new URL(candidate);
    if (target.protocol !== "http:" && target.protocol !== "https:") return null;
    target.hash = "";
    return target.toString();
  } catch {
    return null;
  }
}

function resultDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

function decodeBingHref(rawHref: string | null | undefined): string | null {
  const href = (rawHref ?? "").trim();
  if (!href) return null;
  try {
    const parsed = new URL(href, "https://www.bing.com");
    const host = parsed.hostname.toLowerCase();
    if ((host === "bing.com" || host.endsWith(".bing.com")) && parsed.pathname.startsWith("/ck/a")) {
      const encoded = parsed.searchParams.get("u");
      if (!encoded || !encoded.startsWith("a1")) return null;
      const bytes = Buffer.from(encoded.slice(2).replace(/-/g, "+").replace(/_/g, "/"), "base64");
      const target = new URL(bytes.toString("utf8"));
      if (target.protocol !== "http:" && target.protocol !== "https:") return null;
      target.hash = "";
      return target.toString();
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Parse DuckDuckGo HTML/Lite and Bing HTML result pages into a normalized list. */
export function parseSearchResults(html: string, limit = 5): WebSearchResult[] {
  const document = parseHtmlDocument(html);
  const results: WebSearchResult[] = [];
  const seen = new Set<string>();
  const push = (
    titleRaw: string | null | undefined,
    hrefRaw: string | null | undefined,
    snippetRaw: string | null | undefined,
    decoder: (href: string | null | undefined) => string | null = decodeDuckDuckGoHref,
  ) => {
    if (results.length >= limit) return;
    const url = decoder(hrefRaw);
    if (!url || seen.has(url)) return;
    const title = cleanInline(titleRaw) || resultDomain(url) || url;
    seen.add(url);
    results.push({ title, url, domain: resultDomain(url), snippet: cleanInline(snippetRaw) });
  };

  for (const block of Array.from(document.querySelectorAll(".result"))) {
    if (results.length >= limit) break;
    const className = block.getAttribute("class") ?? "";
    if (/\bresult--ad\b/.test(className)) continue;
    const anchor = block.querySelector(".result__a") ?? block.querySelector("a.result__url");
    const snippet = block.querySelector(".result__snippet");
    push(anchor?.textContent, anchor?.getAttribute("href"), snippet?.textContent);
  }

  if (results.length === 0) {
    const links = Array.from(document.querySelectorAll("a.result-link"));
    const snippets = Array.from(document.querySelectorAll(".result-snippet"));
    links.forEach((anchor, index) => {
      push(anchor.textContent, anchor.getAttribute("href"), snippets[index]?.textContent);
    });
  }

  if (results.length === 0) {
    for (const block of Array.from(document.querySelectorAll("li.b_algo"))) {
      if (results.length >= limit) break;
      const className = block.getAttribute("class") ?? "";
      if (/\bb_ad\b/.test(className)) continue;
      const anchor = block.querySelector("h2 a");
      const snippet =
        block.querySelector(".b_caption p") ?? block.querySelector(".b_snippet") ?? block.querySelector(".b_caption") ?? block.querySelector("p");
      push(anchor?.textContent, anchor?.getAttribute("href"), snippet?.textContent, decodeBingHref);
    }
  }
  return results;
}

export function extractReadablePage(html: string, baseUrl: string): { title: string; text: string; links: WebPageLink[] } {
  const document = parseHtmlDocument(html);
  const links: WebPageLink[] = [];
  const seenLinks = new Set<string>();
  for (const anchor of Array.from(document.querySelectorAll("a[href]"))) {
    if (links.length >= MAX_LINKS) break;
    const href = anchor.getAttribute("href");
    if (!href) continue;
    let absolute: URL;
    try {
      absolute = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (absolute.protocol !== "http:" && absolute.protocol !== "https:") continue;
    absolute.hash = "";
    const url = absolute.toString();
    if (url === baseUrl || seenLinks.has(url)) continue;
    seenLinks.add(url);
    const text = cleanInline(anchor.textContent).slice(0, 120);
    links.push({ text, url });
  }

  const pageTitle = cleanInline(document.querySelector("title")?.textContent);
  let title = pageTitle;
  let text = "";
  try {
    const article = new Readability(document as never, { charThreshold: 180 }).parse();
    if (article) {
      title = cleanInline(article.title) || title;
      text = normalizeText(article.textContent ?? "");
    }
  } catch {
    // Fall back to a simple visible-text extraction below.
  }

  if (text.length < 80) {
    for (const node of Array.from(document.querySelectorAll("script, style, noscript, svg, template, iframe, canvas, nav, footer, header, aside, form, button"))) {
      node.remove();
    }
    const bodyText = normalizeText(document.body?.textContent ?? document.documentElement?.textContent ?? "");
    if (bodyText.length > text.length) text = bodyText;
  }

  return { title: title || resultDomain(baseUrl) || "Untitled page", text, links };
}

function stripTags(html: string): string {
  return cleanInline(html.replace(/<[^>]*>/g, " "));
}

async function searchEndpoint(endpoint: string, query: string, limit: number, signal?: AbortSignal): Promise<WebSearchResult[]> {
  const separator = endpoint.includes("?") ? "&" : "?";
  const url = `${endpoint}${separator}q=${encodeURIComponent(query)}`;
  const response = await safeGet(url, signal);
  if (response.status >= 400) throw new ToolError(`The search engine returned HTTP ${response.status}.`);
  const body = await decodeBody(response.body, response.headers["content-encoding"], response.truncated);
  const html = decodeText(body.buffer, String(response.headers["content-type"] ?? "text/html"));
  return parseSearchResults(html, limit);
}

async function defaultSearch(query: string, options: { limit: number; signal?: AbortSignal }): Promise<WebSearchResult[]> {
  let lastError: unknown;
  // Keyless public endpoints: DuckDuckGo first, with Bing's HTML results as a fallback when
  // DuckDuckGo rate-limits or serves a bot challenge. No API key or account is needed.
  for (const endpoint of [
    `${DUCKDUCKGO_HTML}?kl=us-en`,
    `${DUCKDUCKGO_LITE}?kl=us-en`,
    `${BING_SEARCH}?setlang=en&cc=US`,
  ]) {
    try {
      const results = await searchEndpoint(endpoint, query, options.limit, options.signal);
      if (results.length > 0) return results;
      lastError = undefined;
    } catch (error) {
      if (error instanceof ToolError && error.message === "Web request was cancelled.") throw error;
      lastError = error;
    }
  }
  if (lastError) {
    throw lastError instanceof ToolError ? lastError : new ToolError(`Web search failed: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
  }
  return [];
}

function isTextualContentType(contentType: string): boolean {
  const type = contentType.split(";")[0].trim().toLowerCase();
  if (!type) return true;
  if (type.startsWith("text/")) return true;
  if (type === "application/xhtml+xml" || type === "application/xml" || type === "application/json") return true;
  return type.endsWith("+xml") || type.endsWith("+json");
}

function truncatePageText(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  return { text: text.slice(0, maxChars).trimEnd(), truncated: true };
}

async function defaultFetchPage(rawUrl: string, options: { maxChars: number; signal?: AbortSignal }): Promise<WebPage> {
  const response = await safeGet(rawUrl, options.signal);
  if (response.status >= 400) {
    throw new ToolError(`HTTP ${response.status}${response.headers["status-text"] ? ` ${String(response.headers["status-text"])}` : ""} while fetching ${response.finalUrl.toString()}.`);
  }
  const contentType = String(response.headers["content-type"] ?? "text/html");
  if (!isTextualContentType(contentType)) {
    throw new ToolError(`Cannot read ${response.finalUrl.hostname}: content type "${contentType.split(";")[0]}" is not readable web text.`);
  }
  const decoded = await decodeBody(response.body, response.headers["content-encoding"], response.truncated);
  if (decoded.buffer.subarray(0, 8192).includes(0)) {
    throw new ToolError(`Cannot read ${response.finalUrl.hostname}: the response is binary, not web text.`);
  }
  const bodyText = decodeText(decoded.buffer, contentType);
  const type = contentType.split(";")[0].trim().toLowerCase();
  const looksHtml = type === "text/html" || type === "application/xhtml+xml" || /^\s*(?:<!doctype html|<html|<head|<body)/i.test(bodyText);

  let title: string;
  let text: string;
  let links: WebPageLink[] = [];
  if (looksHtml) {
    const extracted = extractReadablePage(decoded.buffer.toString("utf8"), response.finalUrl.toString());
    title = extracted.title;
    text = extracted.text;
    links = extracted.links;
  } else if (type === "application/json" || type.endsWith("+json")) {
    title = response.finalUrl.hostname;
    try {
      text = JSON.stringify(JSON.parse(bodyText), null, 2);
    } catch {
      text = bodyText.trim();
    }
  } else {
    title = response.finalUrl.hostname;
    text = type === "text/plain" || type === "text/markdown" ? bodyText.trim() : stripTags(bodyText);
  }

  const limited = truncatePageText(text, options.maxChars);
  return {
    url: rawUrl,
    finalUrl: response.finalUrl.toString(),
    title,
    contentType: type || "text/html",
    text: limited.text,
    links,
    truncated: decoded.truncated || limited.truncated,
  };
}

/** Default transport: keyless DuckDuckGo search plus direct, SSRF-guarded page fetches. */
export function createDefaultWebTransport(): WebTransport {
  return {
    search: defaultSearch,
    fetchPage: defaultFetchPage,
  };
}
