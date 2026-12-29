import { UNCENSOREDCODE_VERSION, type UpdateAsset, type UpdateCheckResponse } from "@uncensoredcode/protocol";

const DEFAULT_REPO = "UncensoredTokens/uncensoredcode";
const DEFAULT_CACHE_MS = 6 * 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 10_000;
const ASSET_PATTERN = /\.(exe|zip|tar\.gz|run)$/i;

interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease: string;
}

function parseVersion(raw: string): ParsedVersion | null {
  const cleaned = raw.trim().replace(/^v/i, "");
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(cleaned);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? "",
  };
}

/**
 * Returns > 0 when `left` is newer than `right`, < 0 when older, 0 when equal.
 */
export function compareVersions(left: string, right: string): number {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return 0;
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.prerelease === b.prerelease) return 0;
  if (!a.prerelease) return 1;
  if (!b.prerelease) return -1;
  return a.prerelease.localeCompare(b.prerelease);
}

export interface CheckForUpdateOptions {
  currentVersion?: string;
  repo?: string;
  force?: boolean;
  cacheMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

let cachedResponse: UpdateCheckResponse | null = null;
let cachedAtMs = 0;

export function resetUpdateCheckCache(): void {
  cachedResponse = null;
  cachedAtMs = 0;
}

export async function checkForUpdate(options: CheckForUpdateOptions = {}): Promise<UpdateCheckResponse> {
  const currentVersion = (options.currentVersion ?? UNCENSOREDCODE_VERSION).trim().replace(/^v/i, "");
  const repo = options.repo ?? DEFAULT_REPO;
  const cacheMs = options.cacheMs ?? DEFAULT_CACHE_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = Date.now();

  if (
    !options.force &&
    !options.fetchImpl &&
    cachedResponse &&
    cachedResponse.currentVersion === currentVersion &&
    now - cachedAtMs < cacheMs
  ) {
    return cachedResponse;
  }

  const checkedAt = new Date(now).toISOString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const maybeUnref = timer as unknown as { unref?: () => void };
  if (typeof maybeUnref.unref === "function") maybeUnref.unref();

  try {
    const response = await fetchImpl(`https://api.github.com/repos/${repo}/releases/latest`, {
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `uncensoredcode/${currentVersion}`,
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      const result: UpdateCheckResponse = {
        currentVersion,
        available: false,
        checkedAt,
        error:
          response.status === 404
            ? "No public release found yet."
            : `Update check returned HTTP ${response.status}.`,
        assets: [],
      };
      if (!options.fetchImpl) {
        cachedResponse = result;
        cachedAtMs = now;
      }
      return result;
    }

    const data = (await response.json()) as {
      tag_name?: unknown;
      name?: unknown;
      html_url?: unknown;
      body?: unknown;
      published_at?: unknown;
      assets?: Array<{ name?: unknown; browser_download_url?: unknown; size?: unknown }>;
    };

    const rawTag = typeof data.tag_name === "string" ? data.tag_name.trim() : "";
    const latestVersion = rawTag ? rawTag.replace(/^v/i, "") : undefined;
    const assets: UpdateAsset[] = Array.isArray(data.assets)
      ? data.assets
          .filter(
            (asset): asset is { name: string; browser_download_url: string; size?: number } =>
              typeof asset?.name === "string" &&
              typeof asset?.browser_download_url === "string" &&
              ASSET_PATTERN.test(asset.name),
          )
          .map((asset) => ({
            name: asset.name,
            url: asset.browser_download_url,
            size: typeof asset.size === "number" ? asset.size : 0,
          }))
      : [];

    const available = Boolean(latestVersion && compareVersions(latestVersion, currentVersion) > 0);
    const notes = typeof data.body === "string" ? data.body.trim().slice(0, 1200) : undefined;
    const result: UpdateCheckResponse = {
      currentVersion,
      ...(latestVersion ? { latestVersion } : {}),
      ...(typeof data.name === "string" && data.name.trim() ? { releaseName: data.name.trim() } : {}),
      ...(typeof data.html_url === "string" && data.html_url.trim() ? { releaseUrl: data.html_url.trim() } : {}),
      ...(notes ? { notes } : {}),
      ...(typeof data.published_at === "string" ? { publishedAt: data.published_at } : {}),
      available,
      checkedAt,
      assets,
    };
    if (!options.fetchImpl) {
      cachedResponse = result;
      cachedAtMs = now;
    }
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const result: UpdateCheckResponse = {
      currentVersion,
      available: false,
      checkedAt,
      error: message.includes("abort") ? "Update check timed out." : message,
      assets: [],
    };
    return result;
  } finally {
    clearTimeout(timer);
  }
}
