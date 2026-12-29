export interface ArgSpec {
  boolean?: string[];
  value?: string[];
  alias?: Record<string, string>;
}

export interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
  unknown: string[];
  missing: string[];
}

export function parseArgs(argv: string[], spec: ArgSpec = {}): ParsedArgs {
  const booleans = new Set(spec.boolean ?? []);
  const values = new Set(spec.value ?? []);
  const alias = spec.alias ?? {};
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const unknown: string[] = [];
  const missing: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg === "-" || !arg.startsWith("-")) {
      positionals.push(arg);
      continue;
    }
    const isLong = arg.startsWith("--");
    const body = isLong ? arg.slice(2) : arg.slice(1);
    if (!body) {
      positionals.push(arg);
      continue;
    }
    const equals = body.indexOf("=");
    const rawName = equals === -1 ? body : body.slice(0, equals);
    const inline = equals === -1 ? undefined : body.slice(equals + 1);
    let name = alias[rawName] ?? rawName;
    let negated = false;
    if (!booleans.has(name) && !values.has(name) && name.startsWith("no-")) {
      const positive = alias[name.slice(3)] ?? name.slice(3);
      if (booleans.has(positive)) {
        name = positive;
        negated = true;
      }
    }
    const known = booleans.has(name) || values.has(name);
    if (!known) unknown.push(isLong ? `--${rawName}` : `-${rawName}`);
    if (values.has(name)) {
      if (inline !== undefined) {
        flags[name] = inline;
      } else if (i + 1 < argv.length) {
        flags[name] = argv[i + 1];
        i += 1;
      } else {
        flags[name] = "";
        missing.push(name);
      }
      continue;
    }
    if (inline !== undefined) {
      if (known) flags[name] = negated ? !/^(false|0|no|off)$/i.test(inline) : !/^(false|0|no|off)$/i.test(inline);
      else flags[name] = inline;
      continue;
    }
    flags[name] = !negated;
  }

  return { positionals, flags, unknown, missing };
}

export function flagString(flags: Record<string, string | boolean>, name: string): string | undefined {
  const value = flags[name];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export function flagNumber(flags: Record<string, string | boolean>, name: string): number | undefined {
  const raw = flagString(flags, name);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

export function flagBool(flags: Record<string, string | boolean>, name: string): boolean {
  return flags[name] === true;
}
