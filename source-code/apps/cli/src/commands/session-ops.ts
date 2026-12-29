import type { CompactionSummary } from "@uncensoredcode/protocol";
import { flagBool, flagString, parseArgs } from "../args.ts";
import { colorEnabledFor, createPainter, formatCheckpoint, shortId } from "../format.ts";
import { requireDaemon, resolveTargetSession } from "../session-utils.ts";

export async function compactCommand(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv, {
    boolean: ["json", "help"],
    value: ["session", "instructions", "server"],
    alias: { h: "help", s: "session" },
  });
  if (flagBool(parsed.flags, "help")) {
    process.stdout.write("Usage: uncensoredcode compact [--session id|last] [--instructions text] [--json] [--server url]\n\nCompacts the conversation context into a structured summary.\n");
    return 0;
  }
  if (parsed.unknown.length > 0) {
    process.stderr.write(`uncensoredcode compact: unknown option ${parsed.unknown[0]}.\n`);
    return 1;
  }
  if (parsed.missing.length > 0) {
    process.stderr.write(`uncensoredcode compact: missing value for --${parsed.missing[0]}.\n`);
    return 1;
  }
  const paint = createPainter(colorEnabledFor(process.stdout));
  const json = flagBool(parsed.flags, "json");
  const { client } = await requireDaemon(parsed.flags);
  const session = await resolveTargetSession(client, flagString(parsed.flags, "session"));
  const instructions = flagString(parsed.flags, "instructions");
  const result = await client.compact(session.id, instructions ? { instructions } : {});
  if (json) {
    process.stdout.write(`${JSON.stringify({ compaction: result.compaction, session: result.session }, null, 2)}\n`);
    return 0;
  }
  const record = result.compaction;
  process.stdout.write(
    `${paint.leaf("✓")} Compacted session ${paint.bold(shortId(session.id))} ${paint.dim(`(${record.reason})`)}: ${record.beforeTokens} → ${record.afterTokens} tokens, removed ${record.removedMessageCount} messages\n`,
  );
  const summary: CompactionSummary = record.summary;
  const sections: Array<[string, string[]]> = [
    ["Goal", summary.goal ? [summary.goal] : []],
    ["Constraints", summary.constraints],
    ["Decisions", summary.decisions],
    ["Files", summary.files],
    ["Changes", summary.changes],
    ["Tests", summary.tests],
    ["Open tasks", summary.openTasks],
    ["Key facts", summary.keyFacts],
  ];
  for (const [title, entries] of sections) {
    const list = entries.filter((entry) => entry && entry.trim());
    if (list.length === 0) continue;
    process.stdout.write(`\n${paint.gold(title)}\n`);
    for (const entry of list) process.stdout.write(`  • ${entry}\n`);
  }
  return 0;
}

export async function undoCommand(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv, {
    boolean: ["json", "help"],
    value: ["session", "server"],
    alias: { h: "help", s: "session" },
  });
  if (flagBool(parsed.flags, "help")) {
    process.stdout.write("Usage: uncensoredcode undo [--session id|last] [--json] [--server url]\n\nRestores workspace files to before the last change.\n");
    return 0;
  }
  if (parsed.unknown.length > 0) {
    process.stderr.write(`uncensoredcode undo: unknown option ${parsed.unknown[0]}.\n`);
    return 1;
  }
  if (parsed.missing.length > 0) {
    process.stderr.write(`uncensoredcode undo: missing value for --${parsed.missing[0]}.\n`);
    return 1;
  }
  const paint = createPainter(colorEnabledFor(process.stdout));
  const json = flagBool(parsed.flags, "json");
  const { client } = await requireDaemon(parsed.flags);
  const session = await resolveTargetSession(client, flagString(parsed.flags, "session"));
  const result = await client.undo(session.id);
  if (json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }
  if (!result.restored) {
    process.stdout.write(`Nothing to undo in session ${paint.bold(shortId(session.id))}.\n`);
    return 0;
  }
  const checkpoint = result.session.checkpoints[result.session.checkpoints.length - 1];
  const detail = checkpoint ? ` ${paint.dim(`(${formatCheckpoint(checkpoint)})`)}` : "";
  process.stdout.write(`${paint.leaf("✓")} Undid the last change in session ${paint.bold(shortId(session.id))}${detail}\n`);
  return 0;
}

export async function redoCommand(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv, {
    boolean: ["json", "help"],
    value: ["session", "server"],
    alias: { h: "help", s: "session" },
  });
  if (flagBool(parsed.flags, "help")) {
    process.stdout.write("Usage: uncensoredcode redo [--session id|last] [--json] [--server url]\n\nRe-applies the last undone change.\n");
    return 0;
  }
  if (parsed.unknown.length > 0) {
    process.stderr.write(`uncensoredcode redo: unknown option ${parsed.unknown[0]}.\n`);
    return 1;
  }
  if (parsed.missing.length > 0) {
    process.stderr.write(`uncensoredcode redo: missing value for --${parsed.missing[0]}.\n`);
    return 1;
  }
  const paint = createPainter(colorEnabledFor(process.stdout));
  const json = flagBool(parsed.flags, "json");
  const { client } = await requireDaemon(parsed.flags);
  const session = await resolveTargetSession(client, flagString(parsed.flags, "session"));
  const result = await client.redo(session.id);
  if (json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }
  if (!result.restored) {
    process.stdout.write(`Nothing to redo in session ${paint.bold(shortId(session.id))}.\n`);
    return 0;
  }
  process.stdout.write(`${paint.leaf("✓")} Re-applied the last undone change in session ${paint.bold(shortId(session.id))}\n`);
  return 0;
}
