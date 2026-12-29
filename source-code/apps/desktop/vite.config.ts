import { defineConfig } from "vite";
import type { ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

interface DaemonFile {
  baseUrl?: string;
  token?: string;
  port?: number;
  pid?: number;
}

function readDaemonFile(): DaemonFile | null {
  try {
    const home = process.env.UNCENSOREDCODE_HOME || path.join(os.homedir(), ".uncensoredcode");
    const raw = fs.readFileSync(path.join(home, "daemon.json"), "utf8");
    const parsed = JSON.parse(raw) as DaemonFile;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function resolveToken(): string {
  if (process.env.UNCENSOREDCODE_TOKEN) return process.env.UNCENSOREDCODE_TOKEN;
  return readDaemonFile()?.token ?? "";
}

const daemon = readDaemonFile();
const port = Number(process.env.UNCENSOREDCODE_PORT || daemon?.port || 4096);
const target = `http://127.0.0.1:${port}`;

const proxy: Record<string, ProxyOptions> = {
  "/v1": {
    target,
    changeOrigin: true,
    ws: false,
    configure: (proxyServer) => {
      proxyServer.on("proxyReq", (proxyReq) => {
        const token = resolveToken();
        if (token) proxyReq.setHeader("Authorization", `Bearer ${token}`);
        proxyReq.setHeader("Accept-Encoding", "identity");
      });
      proxyServer.on("error", (_error, _request, response) => {
        if (response && "writeHead" in response && typeof response.writeHead === "function" && !response.headersSent) {
          response.writeHead(502, { "Content-Type": "application/json" });
          response.end(
            JSON.stringify({
              error: { message: "UncensoredCode daemon is not reachable. Start it with `bun run daemon` or `uncensoredcode serve`.", code: "daemon_offline" },
            }),
          );
        }
      });
    },
  },
};

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    proxy,
  },
  preview: {
    port: 4173,
    strictPort: true,
    proxy,
  },
  build: {
    outDir: "dist",
    target: "es2022",
    sourcemap: false,
    chunkSizeWarningLimit: 1600,
  },
});
