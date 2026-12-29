import path from "node:path";
import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import { UncensoredCodeDaemonError, ensureDaemon, errorMessage } from "@uncensoredcode/client";
import { App } from "./App.tsx";
import { Splash } from "./Splash.tsx";
import { createTheme } from "./theme.ts";

export interface LaunchTuiOptions {
  sessionId?: string;
  cwd?: string;
  serverUrl?: string;
}

export async function launchTui(options: LaunchTuiOptions = {}): Promise<number> {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write(
      "uncensoredcode tui needs an interactive terminal (stdin and stdout must be a TTY).\n  For scripts and CI, use `uncensoredcode run` instead.\n",
    );
    return 1;
  }
  const colors = createTheme();
  let renderer: Awaited<ReturnType<typeof createCliRenderer>> | undefined;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      renderer?.destroy();
    } catch {
      undefined;
    }
  };
  try {
    renderer = await createCliRenderer({
      exitOnCtrlC: false,
      useMouse: true,
      autoFocus: true,
      useKittyKeyboard: { disambiguate: true, events: false },
      backgroundColor: colors.bg,
      screenMode: "alternate-screen",
      clearOnShutdown: true,
      openConsoleOnError: false,
    });
  } catch (error) {
    cleanup();
    process.stderr.write(`uncensoredcode: could not start the terminal UI: ${errorMessage(error)}\n`);
    return 1;
  }
  const activeRenderer = renderer;
  const onSignal = () => {
    cleanup();
    process.exit(0);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  process.once("SIGHUP", onSignal);
  let ensured: Awaited<ReturnType<typeof ensureDaemon>> | undefined;
  let transitioned = false;
  try {
    const root = createRoot(activeRenderer);
    const cancelSplash = () => {
      cleanup();
      process.exit(0);
    };
    const finishSplash = () => {
      if (transitioned || !ensured) return;
      transitioned = true;
      root.render(<App client={ensured.client} cwd={cwd} initialSessionId={options.sessionId} spawned={ensured.spawned} />);
    };
    root.render(<Splash ready={false} onDone={finishSplash} onCancel={cancelSplash} />);
    try {
      ensured = await ensureDaemon({ baseUrl: options.serverUrl });
    } catch (error) {
      cleanup();
      process.stderr.write(`uncensoredcode: ${errorMessage(error)}\n`);
      if (error instanceof UncensoredCodeDaemonError && error.hint) process.stderr.write(`  hint: ${error.hint}\n`);
      return 1;
    }
    root.render(<Splash ready onDone={finishSplash} onCancel={cancelSplash} />);
    await activeRenderer.closed;
    return 0;
  } catch (error) {
    cleanup();
    process.stderr.write(`uncensoredcode: the terminal UI stopped unexpectedly: ${errorMessage(error)}\n`);
    return 1;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    process.off("SIGHUP", onSignal);
    cleanup();
  }
}
