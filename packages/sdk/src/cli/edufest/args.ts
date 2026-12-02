import { UsageError } from './catalog-core';

/**
 * Strict flags for event-day commands. Boolean flags never take a value, so
 * `--yes b07` can never turn a booth id into the value of --yes, and every
 * value flag must be given one. Unknown flags are refused.
 */
export const BOOLEAN_FLAGS = new Set([
  'all',
  'audit',
  'confirm-production',
  'dry-run',
  'force-local',
  'help',
  'json',
  'no-update-check',
  'off',
  'retry',
  'watch',
  'yes',
]);
export const VALUE_FLAGS = new Set([
  'base-url',
  'id',
  'interval',
  'minutes',
  'mode',
  'name',
  'params',
  'period',
  'reason',
  'request-id',
  'revision',
  'sid',
  'since',
  'target',
  'until',
]);

export interface EdufestArgs {
  flags: Record<string, string | boolean>;
  positionals: string[];
}

export function parseEdufestArgs(argv: string[]): EdufestArgs {
  const flags: Record<string, string | boolean> = {};
  const positionals: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!;
    if (arg === '--') {
      positionals.push(...argv.slice(index + 1));
      break;
    }
    if (arg === '-h') {
      flags.help = true;
      continue;
    }
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const [key = '', inline] = arg.slice(2).split(/=(.*)/su, 2);
    if (key in flags) throw new UsageError(`--${key} was given twice.`);
    if (BOOLEAN_FLAGS.has(key)) {
      if (inline !== undefined && inline !== 'true')
        throw new UsageError(`--${key} does not take a value.`);
      flags[key] = true;
      continue;
    }
    if (!VALUE_FLAGS.has(key)) throw new UsageError(`Unknown flag --${key}.`);
    const value = inline ?? argv[index + 1];
    if (value === undefined || (inline === undefined && value.startsWith('--')))
      throw new UsageError(`Pass a value to --${key}.`);
    if (inline === undefined) index++;
    flags[key] = value;
  }
  return { flags, positionals };
}
