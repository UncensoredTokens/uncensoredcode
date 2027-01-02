import { spawn } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const SAMPLE_RATE = 22_050;
const DURATION_SECONDS = 0.24;
const WAV_NAME = "completion.wav";

export function buildCompletionWav(): Buffer {
  const sampleCount = Math.floor(SAMPLE_RATE * DURATION_SECONDS);
  const data = Buffer.alloc(sampleCount * 2);
  let phase = 0;
  for (let index = 0; index < sampleCount; index++) {
    const t = index / SAMPLE_RATE;
    const progress = t / DURATION_SECONDS;
    const frequency = 100 - 46 * progress;
    phase += (Math.PI * 2 * frequency) / SAMPLE_RATE;
    const attack = Math.min(1, t / 0.012);
    const decay = Math.exp(-t * 16);
    const body = Math.sin(phase) * 0.55 * attack * decay;
    const click = t < 0.035 ? Math.sin(Math.PI * 2 * 210 * t) * 0.12 * (1 - t / 0.035) : 0;
    const sample = Math.max(-1, Math.min(1, body + click));
    data.writeInt16LE(Math.round(sample * 32767), index * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function soundFile(): string | undefined {
  try {
    const dir = path.join(tmpdir(), "uncensoredcode");
    const file = path.join(dir, WAV_NAME);
    mkdirSync(dir, { recursive: true });
    if (!existsSync(file) || statSync(file).size < 44) writeFileSync(file, buildCompletionWav());
    return file;
  } catch {
    return undefined;
  }
}

function onPath(command: string, platform: NodeJS.Platform): boolean {
  const pathValue = process.env.PATH ?? "";
  const extensions = platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  for (const directory of pathValue.split(path.delimiter)) {
    if (!directory) continue;
    for (const extension of extensions) {
      if (existsSync(path.join(directory, `${command}${extension}`))) return true;
    }
  }
  return false;
}

export interface ChimeRuntime {
  platform?: NodeJS.Platform;
  spawnDetached?: (command: string, args: string[]) => boolean;
  bell?: () => void;
}

function defaultSpawnDetached(command: string, args: string[]): boolean {
  try {
    const child = spawn(command, args, { stdio: "ignore", windowsHide: true, detached: true });
    child.once("error", () => undefined);
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function soundCommand(platform: NodeJS.Platform, file: string): { command: string; args: string[] } | undefined {
  if (platform === "win32") {
    const escaped = file.replace(/'/g, "''");
    return {
      command: "powershell.exe",
      args: [
        "-NoProfile",
        "-NonInteractive",
        "-WindowStyle",
        "Hidden",
        "-Command",
        `$p = New-Object System.Media.SoundPlayer '${escaped}'; $p.PlaySync()`,
      ],
    };
  }
  if (platform === "darwin") return { command: "afplay", args: [file] };
  if (onPath("paplay", platform)) return { command: "paplay", args: [file] };
  if (onPath("pw-play", platform)) return { command: "pw-play", args: [file] };
  if (onPath("aplay", platform)) return { command: "aplay", args: ["-q", file] };
  if (onPath("ffplay", platform)) return { command: "ffplay", args: ["-nodisp", "-autoexit", "-loglevel", "quiet", file] };
  return undefined;
}

let lastPlayedAt = 0;

export function playCompletionChime(runtime: ChimeRuntime = {}): void {
  if (process.env.UNCENSOREDCODE_NO_SOUND === "1") return;
  const now = Date.now();
  if (now - lastPlayedAt < 350) return;
  lastPlayedAt = now;
  const bell = runtime.bell ?? (() => {
    try {
      process.stdout.write("\x07");
    } catch {
      void 0;
    }
  });
  const file = soundFile();
  if (!file) {
    bell();
    return;
  }
  const command = soundCommand(runtime.platform ?? process.platform, file);
  const spawnDetached = runtime.spawnDetached ?? defaultSpawnDetached;
  if (!command || !spawnDetached(command.command, command.args)) {
    bell();
    return;
  }
}
