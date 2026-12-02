import type { FlagValue } from '../args';

/**
 * Where a command's server side stands. `live` commands map onto an action the
 * Hall already implements and ieeai-admin already relays. `allowlist` actions
 * exist in the Hall but ieeai-admin does not relay them yet. `pending` commands
 * need a new server endpoint owned by another lane.
 */
export type Availability = 'live' | 'allowlist' | 'pending';

export type Call =
  | { kind: 'action'; name: string }
  | { kind: 'window' }
  | { kind: 'monitor' };

export interface CommandInput {
  args: string[];
  flags: Record<string, FlagValue>;
}

export interface CommandDef {
  action: string;
  availability: Availability;
  build?: (input: CommandInput) => Record<string, unknown>;
  call: Call;
  /** Client-side shaping of a read result (filters, projections). */
  view?: (result: unknown, input: CommandInput) => unknown;
  group: string;
  /** Lane or contract that owns the missing server side. */
  owner?: string;
  /** The Hall action itself takes the operator's reason as a parameter. */
  reasonInParams?: boolean;
  summary: string;
  usage?: string;
  write?: { destructive: boolean };
}

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

export const SID = /^[A-Za-z0-9:_.-]{1,128}$/u;
export const BOOTH = /^b\d{2}$/u;

export function arg(input: CommandInput, index: number, label: string) {
  const value = input.args[index];
  if (!value) throw new UsageError(`Missing <${label}>.`);
  return value;
}

export function sid(input: CommandInput, index = 0) {
  const value = arg(input, index, 'player-sid');
  if (!SID.test(value)) throw new UsageError('Invalid player sid.');
  return value;
}

export function booth(input: CommandInput, index = 0, allowAll = false) {
  const value = arg(input, index, allowAll ? 'booth|ALL' : 'booth');
  if (!(BOOTH.test(value) || (allowAll && value === 'ALL')))
    throw new UsageError(
      `Invalid booth "${value}". Use an id like b07${allowAll ? ' or ALL' : ''}.`
    );
  return value;
}

export function flag(input: CommandInput, key: string) {
  const value = input.flags[key];
  return typeof value === 'string' ? value : undefined;
}

export function requiredFlag(input: CommandInput, key: string) {
  const value = flag(input, key);
  if (!value) throw new UsageError(`Missing --${key}.`);
  return value;
}

export function intFlag(
  input: CommandInput,
  key: string,
  min: number,
  max: number
) {
  const raw = requiredFlag(input, key);
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max)
    throw new UsageError(`--${key} must be an integer from ${min} to ${max}.`);
  return value;
}

export function onOff(input: CommandInput, index: number) {
  const value = arg(input, index, 'on|off');
  if (value !== 'on' && value !== 'off') throw new UsageError('Use on or off.');
  return value === 'on';
}

export function action(name: string): Call {
  return { kind: 'action', name };
}

/** Settings the Hall accepts in settings.update, with their value types. */
export const SETTING_TYPES: Record<string, 'boolean' | 'number' | 'enum'> = {
  ballotMode: 'enum',
  consolidate: 'boolean',
  countGuestVotes: 'boolean',
  fillFirst: 'boolean',
  guestVoteNetCap: 'number',
  inPerson: 'boolean',
  inPersonCode: 'boolean',
  insights: 'boolean',
  open: 'boolean',
  playerCallbacks: 'boolean',
  reactions: 'boolean',
  requireCode: 'boolean',
  requiredMs: 'number',
  roomSwitch: 'boolean',
};
const BALLOT_MODES = new Set(['per-channel', 'combined']);

export function parseSettingAssignments(pairs: string[]) {
  if (!pairs.length) throw new UsageError('Pass at least one key=value.');
  const out: Record<string, unknown> = {};
  for (const pair of pairs) {
    const [key = '', value] = pair.split(/=(.*)/su, 2);
    const type = SETTING_TYPES[key];
    if (!type || value === undefined)
      throw new UsageError(
        `Unknown setting "${key}". Known: ${Object.keys(SETTING_TYPES).join(', ')}.`
      );
    if (type === 'boolean') {
      if (!['true', 'false', 'on', 'off'].includes(value))
        throw new UsageError(`${key} takes true/false.`);
      out[key] = value === 'true' || value === 'on';
    } else if (type === 'number') {
      const number = Number(value);
      if (!Number.isFinite(number) || number < 0)
        throw new UsageError(`${key} takes a non-negative number.`);
      out[key] = number;
    } else {
      if (!BALLOT_MODES.has(value))
        throw new UsageError(`${key} takes per-channel or combined.`);
      out[key] = value;
    }
  }
  return out;
}

/** Case-insensitive search across a players.list payload. */
export function findPlayers(result: unknown, query: string) {
  const needle = query.toLowerCase();
  const list = Array.isArray(result)
    ? result
    : result && typeof result === 'object' && 'players' in result
      ? (result as { players: unknown }).players
      : [];
  return (Array.isArray(list) ? list : []).filter((player) =>
    JSON.stringify(player).toLowerCase().includes(needle)
  );
}
