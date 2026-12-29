import { UncensoredCodeDaemonError, ensureDaemon, errorMessage, type EnsureDaemonResult, type UncensoredCodeClient } from "@uncensoredcode/client";
import type { Session } from "@uncensoredcode/protocol";
import { flagString } from "./args.ts";
import { pickLastSession } from "./format.ts";

export class CliError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode = 1) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
  }
}

export function daemonBaseUrl(flags: Record<string, string | boolean>): string | undefined {
  return flagString(flags, "server");
}

export async function requireDaemon(flags: Record<string, string | boolean>): Promise<EnsureDaemonResult> {
  try {
    return await ensureDaemon({ baseUrl: daemonBaseUrl(flags) });
  } catch (error) {
    const hint = error instanceof UncensoredCodeDaemonError && error.hint ? `\n  hint: ${error.hint}` : "";
    throw new CliError(`${errorMessage(error)}${hint}`);
  }
}

export async function resolveTargetSession(
  client: UncensoredCodeClient,
  sessionFlag: string | undefined,
  cwd = process.cwd(),
): Promise<Session> {
  try {
    if (!sessionFlag || sessionFlag === "last" || sessionFlag === "latest") {
      const { sessions } = await client.listSessions();
      const last = pickLastSession(sessions, cwd, false);
      if (!last) {
        if (sessions.length === 0) {
          throw new CliError(`No sessions found. Start one with \`uncensoredcode run "..."\` or \`uncensoredcode\`.`);
        }
        throw new CliError(`No session found for ${cwd}. Pass --session <id> to pick one of ${sessions.length} existing session(s).`);
      }
      return await client.getSession(last.id);
    }
    return await client.getSession(sessionFlag);
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(errorMessage(error));
  }
}
