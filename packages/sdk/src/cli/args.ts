import { argumentFlags } from './argument-flags';

const valueRequiredFlags = new Set([
  'file',
  'json-payload',
  'key',
  'reason',
  'section',
  'value',
]);

export type FlagValue = boolean | string;

export interface ParsedArgs {
  flags: Record<string, FlagValue>;
  positionals: string[];
}

export class InvalidFlagError extends Error {
  readonly exitCode = 2;

  static unknown(
    key: string,
    validFlags: ReadonlySet<string>,
    precedingFlag?: string
  ) {
    const name = /^[a-z0-9][a-z0-9_-]*/iu.exec(key)?.[0] ?? '';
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
    // An unrecognized option-like argument after a bare option may be its
    // value. Restrict that diagnostic to the preceding recognized name.
    const option = precedingFlag
      ? `after "--${precedingFlag}"`
      : JSON.stringify(`--${name}`);
    return new InvalidFlagError(
      `${reason} ${option}. Did you mean --${nearest}?`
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
    | ((
        group: string | undefined,
        resource?: string
      ) => ReadonlySet<string>) = argumentFlags
): ParsedArgs {
  const flags: Record<string, FlagValue> = {};
  const positionals: string[] = [];
  let precedingFlag: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      precedingFlag = undefined;
      continue;
    }

    const [rawKey, inlineValue] = arg.slice(2).split(/=(.*)/su, 2);
    const key = rawKey || '';
    const allowedFlags =
      typeof validFlags === 'function'
        ? validFlags(positionals[0], positionals[1])
        : validFlags;
    if (/\s/u.test(key) || !allowedFlags.has(key))
      throw InvalidFlagError.unknown(key, allowedFlags, precedingFlag);
    precedingFlag = undefined;

    if (key === 'include-revoked') {
      if (inlineValue !== undefined)
        throw new InvalidFlagError('Pass --include-revoked without a value.');
      flags[key] = true;
      continue;
    }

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

    if (valueRequiredFlags.has(key)) {
      throw new InvalidFlagError(`Pass a value to --${key}.`);
    }

    flags[key] = true;
    precedingFlag = key;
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
