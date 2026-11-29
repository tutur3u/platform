import { argumentFlags } from './argument-flags';

export type FlagValue = boolean | string;

export interface ParsedArgs {
  flags: Record<string, FlagValue>;
  positionals: string[];
}

export class InvalidFlagError extends Error {
  readonly exitCode = 2;

  constructor(key: string, validFlags: ReadonlySet<string>) {
    const [name = ''] = key.trim().split(/\s+/u, 1);
    let nearest = 'help';
    let distance = Infinity;
    for (const flag of validFlags) {
      const candidateDistance = editDistance(name, flag);
      if (candidateDistance < distance) {
        nearest = flag;
        distance = candidateDistance;
      }
    }
    const reason = /\s/u.test(key) ? 'Whitespace in flag key' : 'Unknown flag';
    super(
      `${reason} ${JSON.stringify(`--${key}`)}. Did you mean --${nearest}?`
    );
  }
}

function editDistance(input: string, flag: string) {
  let row = Array.from({ length: flag.length + 1 }, (_, index) => index);
  for (let i = 0; i < input.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < flag.length; j++) {
      next.push(
        Math.min(
          next[j]! + 1,
          row[j + 1]! + 1,
          row[j]! + Number(input[i] !== flag[j])
        )
      );
    }
    row = next;
  }
  return row[flag.length]!;
}

export function parseArgs(
  args: string[],
  validFlags:
    | ReadonlySet<string>
    | ((group: string | undefined) => ReadonlySet<string>) = argumentFlags
): ParsedArgs {
  const flags: Record<string, FlagValue> = {};
  const positionals: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }

    const [rawKey, inlineValue] = arg.slice(2).split(/=(.*)/su, 2);
    const key = rawKey || '';
    const allowedFlags =
      typeof validFlags === 'function'
        ? validFlags(positionals[0])
        : validFlags;
    if (/\s/u.test(key) || !allowedFlags.has(key))
      throw new InvalidFlagError(key, allowedFlags);

    if (inlineValue !== undefined) {
      flags[key] = inlineValue;
      continue;
    }

    const next = args[i + 1];
    if (next && !next.startsWith('--')) {
      flags[key] = next;
      i += 1;
      continue;
    }

    flags[key] = true;
  }

  return { flags, positionals };
}

export function getFlag(flags: Record<string, FlagValue>, key: string) {
  const value = flags[key];
  return typeof value === 'string' ? value : undefined;
}

/**
 * A present --dry-run always means a dry run. A value captured after it (for
 * example `--dry-run <address>`) is refused instead of read as "not a dry run".
 */
export function isDryRun(flags: Record<string, FlagValue>) {
  if (!Object.hasOwn(flags, 'dry-run')) return false;
  const value = flags['dry-run'];
  if (value === true || value === 'true') return true;
  throw new Error('Pass --dry-run without a value (or as --dry-run=true).');
}

export function getDefaultAction(group?: string) {
  return group &&
    [
      'boards',
      'labels',
      'lists',
      'projects',
      'relationships',
      'task-templates',
      'tasks',
      'workspaces',
    ].includes(group)
    ? 'list'
    : undefined;
}

export function getTaskStateFilters(flags: Record<string, FlagValue>) {
  if (flags.all === true) {
    return {};
  }

  if (flags.done === true || flags.completed === true) {
    return {
      completed: 'only' as const,
      closed: flags.closed === true ? ('only' as const) : undefined,
    };
  }

  if (flags.closed === true) {
    return {
      completed: undefined,
      closed: 'only' as const,
    };
  }

  return {
    completed:
      flags['include-done'] === true ? undefined : ('exclude' as const),
    closed: flags['include-closed'] === true ? undefined : ('exclude' as const),
  };
}

export function parseCsv(value?: string) {
  return value
    ? value
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
    : [];
}
