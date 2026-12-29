import { afterEach, describe, expect, test } from "bun:test";
import { checkForUpdate, compareVersions, resetUpdateCheckCache } from "../src/update";

afterEach(() => resetUpdateCheckCache());

describe("compareVersions", () => {
  test("compares semantic versions with or without v prefix", () => {
    expect(compareVersions("1.0.2", "1.0.1")).toBeGreaterThan(0);
    expect(compareVersions("v1.1.0", "1.0.9")).toBeGreaterThan(0);
    expect(compareVersions("1.0.1", "v1.0.1")).toBe(0);
    expect(compareVersions("1.0.1", "1.0.2")).toBeLessThan(0);
    expect(compareVersions("1.0.2", "1.0.2-beta.1")).toBeGreaterThan(0);
  });
});

describe("checkForUpdate", () => {
  test("reports available update and filters installer assets", async () => {
    const fakeFetch = (async () =>
      new Response(
        JSON.stringify({
          tag_name: "v1.2.0",
          name: "UncensoredCode v1.2.0",
          html_url: "https://github.com/UncensoredTokens/uncensoredcode/releases/tag/v1.2.0",
          body: "Bug fixes and improvements",
          published_at: "2026-12-30T00:00:00Z",
          assets: [
            { name: "UncensoredCode_1.2.0_x64-setup.exe", browser_download_url: "https://example.com/setup.exe", size: 64_000_000 },
            { name: "checksums.txt", browser_download_url: "https://example.com/checksums.txt", size: 100 },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as unknown as typeof fetch;

    const result = await checkForUpdate({ currentVersion: "1.0.2", fetchImpl: fakeFetch });
    expect(result.available).toBe(true);
    expect(result.latestVersion).toBe("1.2.0");
    expect(result.assets).toHaveLength(1);
    expect(result.assets[0]?.name).toBe("UncensoredCode_1.2.0_x64-setup.exe");
  });

  test("reports up-to-date when latest matches current", async () => {
    const fakeFetch = (async () =>
      new Response(JSON.stringify({ tag_name: "v1.0.2", assets: [] }), { status: 200 })) as unknown as typeof fetch;
    const result = await checkForUpdate({ currentVersion: "1.0.2", fetchImpl: fakeFetch });
    expect(result.available).toBe(false);
    expect(result.latestVersion).toBe("1.0.2");
    expect(result.error).toBeUndefined();
  });

  test("handles 404 private repo gracefully", async () => {
    const fakeFetch = (async () => new Response("Not Found", { status: 404 })) as unknown as typeof fetch;
    const result = await checkForUpdate({ currentVersion: "1.0.2", fetchImpl: fakeFetch });
    expect(result.available).toBe(false);
    expect(result.error).toContain("No public release");
  });

  test("handles network failure gracefully", async () => {
    const fakeFetch = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    const result = await checkForUpdate({ currentVersion: "1.0.2", fetchImpl: fakeFetch });
    expect(result.available).toBe(false);
    expect(result.error).toContain("offline");
  });
});
