#!/usr/bin/env bun
import { errorMessage } from "@uncensoredcode/client";
import { UNCENSOREDCODE_VERSION } from "@uncensoredcode/protocol";
import { flagBool, flagString, parseArgs } from "./args.ts";
import { doctorCommand, modelsCommand, providersCommand, sessionsCommand } from "./commands/inspect.ts";
import { RUN_HELP, runCommand } from "./commands/run.ts";
import { SERVE_HELP, serveCommand } from "./commands/serve.ts";
import { compactCommand, redoCommand, undoCommand } from "./commands/session-ops.ts";
import { UPDATE_HELP, updateCommand } from "./commands/update.ts";
import { launchTui } from "./tui/launch.tsx";

export const HELP_TEXT = `uncensoredcode — a terminal coding agent with a little grain spirit

Usage:
  uncensoredcode [tui] [options]                 Launch the interactive TUI
  uncensoredcode run [options] <prompt...>       Run one headless task and print the result
  uncensoredcode serve [options]                 Run the UncensoredCode daemon
  uncensoredcode sessions [--json]               List sessions
  uncensoredcode providers [--json]              List configured providers
  uncensoredcode models [--provider id]          List models with context, price and badges
  uncensoredcode compact [--session id]          Compact a session's conversation context
  uncensoredcode undo | redo [--session id]      Undo or redo workspace changes
  uncensoredcode doctor                          Check daemon, home, config, providers and sessions
  uncensoredcode update [--check]                Check for or install a newer UncensoredCode release
  uncensoredcode help | --help | --version       Show this help or the version

TUI (uncensoredcode / uncensoredcode tui):
  --session <id>      Open a specific session
  --cwd <path>        Workspace for new sessions (default: current directory)
  --server <url>      Daemon base URL (overrides UNCENSOREDCODE_URL)

  Inside the TUI: /connect [preset] · /model [search] · /plan · /swarm <goal>
  /allow, /allow-session (this session), /deny · tool permission approvals
  /permissions [ask|full] opens session Access · /permissions full runs without asking.
  A allow once · S allow for this session · D deny · F full access · esc cancels a run · ctrl+c leaves.

Run (uncensoredcode run --help for every option):
  --cwd <path> · --session <id|last> · --continue · --new
  --provider <id> · --model <id> · --plan · --swarm · --auto
  --json (NDJSON events on stdout) · --quiet · --timeout <seconds> · --server <url>

Daemon:
  The CLI starts the bundled local daemon automatically when none is running
  (uncensoredcode-daemon next to the CLI) and reuses it afterwards. The default
  URL is http://127.0.0.1:4096, stored with its token in ~/.uncensoredcode/daemon.json.

Environment:
  UNCENSOREDCODE_URL            Daemon base URL (default http://127.0.0.1:4096)
  UNCENSOREDCODE_TOKEN          Daemon auth token (overrides daemon.json)
  UNCENSOREDCODE_HOME           UncensoredCode home directory (default ~/.uncensoredcode)

Exit codes: 0 success, 1 error, 130 interrupted.
`;

export const TUI_HELP = `uncensoredcode tui — interactive terminal UI

Usage:
  uncensoredcode tui [--session id] [--cwd path] [--server url]

Options:
  --session <id>    Open a specific session
  --cwd <path>      Workspace for new sessions (default: current directory)
  --server <url>    Daemon base URL (overrides UNCENSOREDCODE_URL)

Key shortcuts:
  enter send · shift+enter newline · tab complete /command · pgup/pgdn scroll
  esc cancel run · ctrl+c quit · ctrl+t expand tool details
  A / S / D answer tool approvals when the composer is empty
`;

async function tuiCommand(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv, {
    boolean: ["help"],
    value: ["session", "cwd", "server"],
    alias: { h: "help", s: "session" },
  });
  if (flagBool(parsed.flags, "help")) {
    process.stdout.write(TUI_HELP);
    return 0;
  }
  if (parsed.unknown.length > 0) {
    process.stderr.write(`uncensoredcode tui: unknown option ${parsed.unknown[0]}. Try \`uncensoredcode tui --help\`.\n`);
    return 1;
  }
  if (parsed.missing.length > 0) {
    process.stderr.write(`uncensoredcode tui: missing value for --${parsed.missing[0]}.\n`);
    return 1;
  }
  return await launchTui({
    sessionId: flagString(parsed.flags, "session"),
    cwd: flagString(parsed.flags, "cwd"),
    serverUrl: flagString(parsed.flags, "server"),
  });
}

async function main(argv: string[]): Promise<number> {
  if (argv.length === 0) {
    return await launchTui({});
  }
  const command = argv[0];
  const rest = argv.slice(1);
  switch (command) {
    case "help":
    case "--help":
    case "-h": {
      if (rest[0] === "run") {
        process.stdout.write(RUN_HELP);
        return 0;
      }
      if (rest[0] === "serve") {
        process.stdout.write(SERVE_HELP);
        return 0;
      }
      if (rest[0] === "tui") {
        process.stdout.write(TUI_HELP);
        return 0;
      }
      if (rest[0] === "update") {
        process.stdout.write(UPDATE_HELP);
        return 0;
      }
      process.stdout.write(HELP_TEXT);
      return 0;
    }
    case "--version":
    case "-v":
    case "version":
      process.stdout.write(`uncensoredcode ${UNCENSOREDCODE_VERSION}\n`);
      return 0;
    case "tui":
      return await tuiCommand(rest);
    case "run":
      return await runCommand(rest);
    case "serve":
      return await serveCommand(rest);
    case "sessions":
      return await sessionsCommand(rest);
    case "providers":
      return await providersCommand(rest);
    case "models":
      return await modelsCommand(rest);
    case "compact":
      return await compactCommand(rest);
    case "undo":
      return await undoCommand(rest);
    case "redo":
      return await redoCommand(rest);
    case "doctor":
      return await doctorCommand(rest);
    case "update":
      return await updateCommand(rest);
    default:
      process.stderr.write(`uncensoredcode: unknown command "${command}". Run \`uncensoredcode help\` to see what UncensoredCode can do.\n`);
      return 1;
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`uncensoredcode: ${errorMessage(error)}\n`);
    process.exit(1);
  },
);
