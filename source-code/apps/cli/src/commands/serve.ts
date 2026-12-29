import { spawn } from "node:child_process";
import path from "node:path";
import { resolveDaemonSpawn } from "@uncensoredcode/client";
import { flagBool, flagString, parseArgs } from "../args.ts";

export const SERVE_HELP = `uncensoredcode serve — run the UncensoredCode daemon

Usage:
  uncensoredcode serve [--port n] [--host address] [--home dir] [--daemon]

Options:
  --port <n>     Port to listen on (default: 4096 or UNCENSOREDCODE_PORT)
  --host <addr>  Address to bind (default: 127.0.0.1 or UNCENSOREDCODE_HOST)
  --home <dir>   UncensoredCode home directory (default: UNCENSOREDCODE_HOME or ~/.uncensoredcode)
  --daemon       Start detached in the background and exit

Uses the bundled uncensoredcode-daemon binary next to the CLI, or apps/daemon/src/index.ts when running from the repository with Bun.
`;

export async function serveCommand(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv, {
    boolean: ["daemon", "help"],
    value: ["port", "host", "home"],
    alias: { h: "help", d: "daemon" },
  });
  if (flagBool(parsed.flags, "help")) {
    process.stdout.write(SERVE_HELP);
    return 0;
  }
  if (parsed.unknown.length > 0) {
    process.stderr.write(`uncensoredcode serve: unknown option ${parsed.unknown[0]}. Try \`uncensoredcode serve --help\`.\n`);
    return 1;
  }
  if (parsed.missing.length > 0) {
    process.stderr.write(`uncensoredcode serve: missing value for --${parsed.missing[0]}.\n`);
    return 1;
  }
  const spec = resolveDaemonSpawn({});
  if (!spec) {
    process.stderr.write(
      "uncensoredcode serve: the UncensoredCode daemon binary was not found.\n" +
        "  Reinstall UncensoredCode with the bundled daemon, or run from the repository checkout with Bun.\n",
    );
    return 1;
  }
  const args = [...spec.args];
  const port = flagString(parsed.flags, "port");
  const host = flagString(parsed.flags, "host");
  const home = flagString(parsed.flags, "home");
  if (port) args.push("--port", port);
  if (host) args.push("--host", host);
  const env: Record<string, string | undefined> = { ...process.env };
  if (home) env.UNCENSOREDCODE_HOME = path.resolve(home);
  if (port) env.UNCENSOREDCODE_PORT = port;
  if (host) env.UNCENSOREDCODE_HOST = host;

  if (flagBool(parsed.flags, "daemon")) {
    const child = spawn(spec.command, args, {
      cwd: spec.cwd,
      env,
      stdio: "ignore",
      detached: true,
      windowsHide: true,
    });
    let spawnError: Error | undefined;
    child.on("error", (error) => {
      spawnError = error;
    });
    child.unref();
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (spawnError) {
      process.stderr.write(`uncensoredcode serve: could not start the daemon: ${spawnError.message}\n`);
      return 1;
    }
    const shownHost = host ?? env.UNCENSOREDCODE_HOST ?? "127.0.0.1";
    const shownPort = port ?? env.UNCENSOREDCODE_PORT ?? "4096";
    process.stdout.write(`UncensoredCode daemon starting in the background (pid ${child.pid ?? "?"}) at http://${shownHost}:${shownPort}\n`);
    return 0;
  }

  return await new Promise<number>((resolve) => {
    const child = spawn(spec.command, args, { cwd: spec.cwd, env, stdio: "inherit" });
    let settled = false;
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      resolve(code);
    };
    child.on("error", (error) => {
      process.stderr.write(`uncensoredcode serve: could not start the daemon: ${error.message}\n`);
      finish(1);
    });
    child.on("exit", (code, signal) => {
      if (signal) finish(1);
      else finish(code ?? 0);
    });
  });
}
