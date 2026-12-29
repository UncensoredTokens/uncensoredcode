export type CommandCategory = "providers" | "sessions" | "planning" | "agents" | "approvals" | "context" | "skills" | "appearance" | "help";

export type CommandClient = "gui" | "tui";

export interface UncensoredCodeCommandSpec {
  name: string;
  aliases: string[];
  args?: string;
  summary: string;
  category: CommandCategory;
  takesArgs: boolean;
  clients: CommandClient[];
}

export interface CommandCategoryInfo {
  id: CommandCategory;
  label: string;
  description: string;
}

export const COMMAND_CATEGORIES: CommandCategoryInfo[] = [
  { id: "providers", label: "Providers & models", description: "Connect services, pick models, tune access" },
  { id: "sessions", label: "Sessions", description: "Start, switch, and steer runs" },
  { id: "planning", label: "Modes & planning", description: "Plan, build, and run swarms" },
  { id: "agents", label: "Agents", description: "Delegate work and follow subagents" },
  { id: "approvals", label: "Approvals", description: "Answer tool permission requests" },
  { id: "context", label: "Context & history", description: "Compress context and roll changes back" },
  { id: "skills", label: "Skills", description: "Enable reusable instruction packs" },
  { id: "appearance", label: "View & settings", description: "Panels, motion, and preferences" },
  { id: "help", label: "Help", description: "Command reference and shortcuts" },
];

export const UNCENSOREDCODE_COMMANDS: UncensoredCodeCommandSpec[] = [
  {
    name: "connect",
    aliases: ["provider"],
    args: "[preset]",
    summary: "Open the provider list to paste a key or connect a local server",
    category: "providers",
    takesArgs: true,
    clients: ["gui", "tui"],
  },
  {
    name: "model",
    aliases: ["models"],
    args: "[search]",
    summary: "Open the model picker",
    category: "providers",
    takesArgs: true,
    clients: ["gui", "tui"],
  },
  {
    name: "thinking",
    aliases: ["effort"],
    args: "[off|low|medium|high]",
    summary: "Show or set this session's thinking level next to the model",
    category: "providers",
    takesArgs: true,
    clients: ["gui", "tui"],
  },
  {
    name: "usage",
    aliases: ["plan-usage"],
    summary: "Show ChatGPT plan usage recorded in UncensoredCode",
    category: "providers",
    takesArgs: false,
    clients: ["tui"],
  },
  {
    name: "settings",
    aliases: ["preferences"],
    args: "[providers|models|general|permissions|appearance]",
    summary: "Open UncensoredCode settings",
    category: "providers",
    takesArgs: true,
    clients: ["gui"],
  },
  {
    name: "permissions",
    aliases: ["perms", "access"],
    args: "[ask|full]",
    summary: "Switch session access or review what may run without asking",
    category: "providers",
    takesArgs: true,
    clients: ["gui", "tui"],
  },
  {
    name: "new",
    aliases: [],
    summary: "Start a fresh session",
    category: "sessions",
    takesArgs: false,
    clients: ["gui", "tui"],
  },
  {
    name: "sessions",
    aliases: ["resume"],
    summary: "Switch to another session",
    category: "sessions",
    takesArgs: false,
    clients: ["gui", "tui"],
  },
  {
    name: "delete",
    aliases: ["rm"],
    args: "[search]",
    summary: "Delete a recent conversation",
    category: "sessions",
    takesArgs: true,
    clients: ["gui", "tui"],
  },
  {
    name: "rename",
    aliases: ["title"],
    args: "<title>",
    summary: "Rename the current session",
    category: "sessions",
    takesArgs: true,
    clients: ["gui", "tui"],
  },
  {
    name: "queue",
    aliases: ["queued"],
    args: "[remove <n>|retry <n>|clear|resume]",
    summary: "Manage queued follow-up messages",
    category: "sessions",
    takesArgs: true,
    clients: ["gui", "tui"],
  },
  {
    name: "stop",
    aliases: ["cancel"],
    summary: "Cancel the current run",
    category: "sessions",
    takesArgs: false,
    clients: ["gui", "tui"],
  },
  {
    name: "plan",
    aliases: [],
    summary: "Plan mode: inspect the project and present a descriptive plan",
    category: "planning",
    takesArgs: false,
    clients: ["gui", "tui"],
  },
  {
    name: "build",
    aliases: [],
    summary: "Build mode: execute with tools",
    category: "planning",
    takesArgs: false,
    clients: ["gui", "tui"],
  },
  {
    name: "swarm",
    aliases: [],
    args: "[goal]",
    summary: "Run a swarm now, or set Swarm mode for the next message",
    category: "planning",
    takesArgs: true,
    clients: ["gui", "tui"],
  },
  {
    name: "agents",
    aliases: ["subagents", "agent", "subagent"],
    args: "[task]",
    summary: "Delegate work to a subagent or manage running agents",
    category: "agents",
    takesArgs: true,
    clients: ["gui", "tui"],
  },
  {
    name: "allow",
    aliases: [],
    summary: "Allow the pending tool request once",
    category: "approvals",
    takesArgs: false,
    clients: ["gui", "tui"],
  },
  {
    name: "allow-session",
    aliases: ["allow-all", "allow-run"],
    summary: "Allow the pending tool for the rest of this session",
    category: "approvals",
    takesArgs: false,
    clients: ["gui", "tui"],
  },
  {
    name: "deny",
    aliases: [],
    summary: "Deny the pending tool request",
    category: "approvals",
    takesArgs: false,
    clients: ["gui", "tui"],
  },
  {
    name: "compact",
    aliases: [],
    args: "[instructions]",
    summary: "Compress the conversation into a summary",
    category: "context",
    takesArgs: true,
    clients: ["gui", "tui"],
  },
  {
    name: "undo",
    aliases: [],
    summary: "Restore workspace files to before the last change",
    category: "context",
    takesArgs: false,
    clients: ["gui", "tui"],
  },
  {
    name: "redo",
    aliases: [],
    summary: "Re-apply the last undone change",
    category: "context",
    takesArgs: false,
    clients: ["gui", "tui"],
  },
  {
    name: "skills",
    aliases: ["skill"],
    args: "[list|reload|paste|new [name]|enable|disable]",
    summary: "Browse, paste, create, and enable reusable skills",
    category: "skills",
    takesArgs: true,
    clients: ["gui", "tui"],
  },
  {
    name: "reasoning",
    aliases: ["show-reasoning", "reasoning-blocks"],
    summary: "Show or hide model reasoning blocks",
    category: "appearance",
    takesArgs: false,
    clients: ["gui", "tui"],
  },
  {
    name: "details",
    aliases: ["expand", "tools"],
    summary: "Expand or collapse tool arguments and results",
    category: "appearance",
    takesArgs: false,
    clients: ["gui", "tui"],
  },
  {
    name: "theme",
    aliases: ["palette", "appearance"],
    args: "[light|dark]",
    summary: "Switch between UncensoredTokens Light and Dark themes",
    category: "appearance",
    takesArgs: true,
    clients: ["gui", "tui"],
  },
  {
    name: "animations",
    aliases: ["motion"],
    args: "[full|reduced|off]",
    summary: "Set mascot and interface motion",
    category: "appearance",
    takesArgs: true,
    clients: ["gui"],
  },
  {
    name: "update",
    aliases: ["upgrade", "check-update"],
    args: "[check]",
    summary: "Check for a newer UncensoredCode release and open update options",
    category: "help",
    takesArgs: true,
    clients: ["gui", "tui"],
  },
  {
    name: "help",
    aliases: ["?"],
    summary: "Show commands, shortcuts, and tips",
    category: "help",
    takesArgs: false,
    clients: ["gui", "tui"],
  },
  {
    name: "quit",
    aliases: ["exit"],
    summary: "Leave UncensoredCode",
    category: "help",
    takesArgs: false,
    clients: ["tui"],
  },
];

export function findUncensoredCodeCommand(nameOrAlias: string): UncensoredCodeCommandSpec | undefined {
  const wanted = nameOrAlias.trim().toLowerCase();
  if (!wanted) return undefined;
  return UNCENSOREDCODE_COMMANDS.find((spec) => spec.name === wanted || spec.aliases.includes(wanted));
}

export function commandsForClient(client: CommandClient): UncensoredCodeCommandSpec[] {
  return UNCENSOREDCODE_COMMANDS.filter((spec) => spec.clients.includes(client));
}

export function matchUncensoredCodeCommands(query: string, client?: CommandClient): UncensoredCodeCommandSpec[] {
  const normalized = query.trim().toLowerCase().replace(/^\//, "");
  const pool = client ? commandsForClient(client) : UNCENSOREDCODE_COMMANDS;
  if (!normalized) return pool;
  return pool.filter((spec) => {
    const haystacks = [spec.name, ...spec.aliases, spec.summary, spec.category];
    return haystacks.some((value) => value.toLowerCase().includes(normalized));
  });
}

export function parseUncensoredCodeCommand(text: string, client?: CommandClient): { spec: UncensoredCodeCommandSpec; name: string; args: string; raw: string } | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return null;
  const match = trimmed.match(/^\/([a-zA-Z?][a-zA-Z0-9-]*)(?:\s+([\s\S]*))?$/);
  if (!match) return null;
  const typed = match[1].toLowerCase();
  const spec = findUncensoredCodeCommand(typed);
  if (!spec) return null;
  if (client && !spec.clients.includes(client)) return null;
  return { spec, name: typed, args: (match[2] ?? "").trim(), raw: trimmed };
}
