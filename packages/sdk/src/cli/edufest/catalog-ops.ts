import {
  action,
  arg,
  type CommandDef,
  flag,
  intFlag,
  onOff,
  sid,
  UsageError,
} from './catalog-core';

export const LOCKDOWN_MODES = ['open', 'readonly', 'closed'] as const;
export const KILL_FEATURES = [
  'voting',
  'reactions',
  'emotes',
  'likes',
  'roster',
  'roomSwitch',
  'uploads',
  'guestAdmission',
  'names',
  'screens',
] as const;
/** At most this many blocked ranges exist at once (the Hall refuses more). */
export const MAX_BLOCKED_NETS = 2048;
export const ACCESS_MODES = ['off', 'codes', 'signed_in'] as const;
/**
 * Hall limit overrides and their clamps; the Hall clamps again. The guest vote
 * cap per network is a Hall setting (`settings set guestVoteNetCap=<n>`).
 */
export const LIMIT_BOUNDS: Record<string, [number, number]> = {
  connectBurst: [10, 2000],
  maxConnectionsPerIp: [20, 2000],
  maxDrops: [10, 200],
  messageBurst: [5, 60],
  messageRatePerSec: [5, 60],
  reactRatePerSec: [0.2, 5],
  voteRatePerSec: [0.1, 2],
};

function oneOf<T extends string>(
  value: string,
  allowed: readonly T[],
  label: string
): T {
  if (!(allowed as readonly string[]).includes(value))
    throw new UsageError(`${label} must be one of: ${allowed.join(', ')}.`);
  return value as T;
}

/**
 * Network ranges the Hall can block: an IPv4 /32 or /24, or an IPv6 /48 or /64.
 * Broader ranges would cut off a whole venue's carrier, so they are refused.
 */
export function parseNet(value: string) {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(24|32)$/u.exec(
    value
  );
  if (v4) {
    const parts = v4.slice(1, 5).map(Number);
    if (
      parts.some((part) => part > 255) ||
      v4.slice(1, 5).some((part) => part.length > 1 && part.startsWith('0'))
    )
      throw new UsageError('Invalid IPv4 range.');
    if (v4[5] === '24' && parts[3] !== 0)
      throw new UsageError('An IPv4 /24 ends in .0.');
    return value;
  }
  const v6 = /^([0-9a-f]{1,4}(?::[0-9a-f]{1,4}){2,3})::\/(48|64)$/iu.exec(
    value
  );
  if (v6) {
    const groups = v6[1]!.split(':').length;
    if ((v6[2] === '48' && groups !== 3) || (v6[2] === '64' && groups !== 4))
      throw new UsageError('IPv6 /48 needs 3 groups and /64 needs 4 groups.');
    return value.toLowerCase();
  }
  throw new UsageError(
    'Use an IPv4 /32 or /24 (a.b.c.d/32, a.b.c.0/24) or IPv6 /48 or /64 (x:x:x::/48).'
  );
}

function lookupParams(input: { flags: Record<string, string | boolean> }) {
  // The Hall keeps networks only as keyed hashes, so it cannot look players up by network.
  const keys = (['name', 'sid'] as const).filter(
    (key) => typeof input.flags[key] === 'string'
  );
  if (keys.length !== 1)
    throw new UsageError('Pass exactly one of --name or --sid.');
  const key = keys[0]!;
  const value = input.flags[key] as string;
  if (key === 'sid') return { sid: sid({ args: [value], flags: {} }) };
  if (!value.trim() || value.length > 64)
    throw new UsageError('--name must be 1-64 characters.');
  return { name: value };
}

/** Event-day defences on the Hall operations contract (H3). */
export const OPS_COMMANDS: CommandDef[] = [
  {
    group: 'ops',
    action: 'state',
    availability: 'pending',
    owner: 'H3',
    call: action('ops.state'),
    summary:
      'lockdown mode, kill switches, limits, blocked networks and access mode',
  },
  {
    group: 'ops',
    action: 'lockdown',
    availability: 'pending',
    owner: 'H3',
    call: action('ops.lockdown.set'),
    usage: 'open|readonly|closed',
    summary:
      'readonly freezes player writes, renames and guest check-ins; closed also refuses new connections',
    write: { destructive: true },
    build: (input) => ({
      mode: oneOf(arg(input, 0, 'mode'), LOCKDOWN_MODES, 'mode'),
    }),
  },
  {
    group: 'ops',
    action: 'kill',
    availability: 'pending',
    owner: 'H3',
    call: action('ops.kill.set'),
    usage: `<${KILL_FEATURES.join('|')}> on|off`,
    summary: 'switch one feature off (kill on) or back on (kill off)',
    write: { destructive: false },
    build: (input) => ({
      feature: oneOf(arg(input, 0, 'feature'), KILL_FEATURES, 'feature'),
      off: onOff(input, 1),
    }),
  },
  {
    group: 'ops',
    action: 'limits',
    availability: 'pending',
    owner: 'H3',
    call: action('ops.limits.set'),
    usage: '<key> <value|default>',
    summary:
      'override one rate limit (the Hall clamps it); default removes the override',
    write: { destructive: false },
    build: (input) => {
      const key = arg(input, 0, 'key');
      const bounds = LIMIT_BOUNDS[key];
      if (!bounds)
        throw new UsageError(
          `Unknown limit. Known: ${Object.keys(LIMIT_BOUNDS).join(', ')}.`
        );
      const raw = arg(input, 1, 'value|default');
      if (raw === 'default') return { key, value: null };
      const value = Number(raw);
      if (!Number.isFinite(value) || value < bounds[0] || value > bounds[1])
        throw new UsageError(`${key} takes ${bounds[0]} to ${bounds[1]}.`);
      return { key, value };
    },
  },
  {
    group: 'players',
    action: 'kick',
    availability: 'pending',
    owner: 'H3',
    call: action('players.kick'),
    usage: '<sid>',
    summary:
      'disconnect a player and keep them out for 5 minutes, without banning',
    write: { destructive: true },
    build: (input) => ({ sid: sid(input) }),
  },
  {
    group: 'players',
    action: 'timeout',
    availability: 'pending',
    owner: 'H3',
    call: action('players.mute'),
    usage: '<sid> --minutes <n> | <sid> --off',
    summary: 'mute a player for a bounded time, or lift it',
    write: { destructive: false },
    build: (input) =>
      input.flags.off === true
        ? { sid: sid(input), on: false, minutes: 0 }
        : {
            sid: sid(input),
            on: true,
            minutes: intFlag(input, 'minutes', 1, 1440),
          },
  },
  {
    group: 'players',
    action: 'lookup',
    availability: 'pending',
    owner: 'H3',
    call: action('players.lookup'),
    usage: '--name <n> | --sid <sid>',
    summary: 'find players, including disconnected ones, by name or sid',
    build: lookupParams,
  },
  {
    group: 'net',
    action: 'block',
    availability: 'pending',
    owner: 'H3',
    call: action('net.block'),
    usage: '<range> --minutes <n>',
    summary: 'block an IPv4 /32 or /24, or IPv6 /48 or /64, for up to 24 h',
    write: { destructive: true },
    build: (input) => ({
      net: parseNet(arg(input, 0, 'range')),
      minutes: intFlag(input, 'minutes', 1, 1440),
    }),
  },
  {
    group: 'net',
    action: 'unblock',
    availability: 'pending',
    owner: 'H3',
    call: action('net.unblock'),
    usage: '<range>',
    summary: 'lift a network block',
    write: { destructive: false },
    build: (input) => ({ net: parseNet(arg(input, 0, 'range')) }),
  },
  {
    group: 'access',
    action: 'mode',
    availability: 'pending',
    owner: 'H3',
    call: action('access.allowlist.set'),
    usage: 'off|codes|signed_in',
    summary:
      'who may enter: anyone (off), entry-code holders, or signed-in accounts',
    write: { destructive: true },
    build: (input) => ({
      mode: oneOf(arg(input, 0, 'mode'), ACCESS_MODES, 'mode'),
    }),
  },
  {
    group: 'audit',
    action: 'tail',
    availability: 'pending',
    owner: 'H3',
    call: action('ops.audit.tail'),
    usage: '[--since <ISO time|epoch ms>]',
    summary:
      'control audit rows since a time (defaults to the last 15 minutes)',
    build: (input) => {
      const raw = flag(input, 'since');
      if (!raw) return { since: Date.now() - 15 * 60_000 };
      const since = /^\d{10,16}$/u.test(raw) ? Number(raw) : Date.parse(raw);
      if (!Number.isFinite(since))
        throw new UsageError(
          '--since takes an ISO time or epoch milliseconds.'
        );
      return { since };
    },
  },
  {
    group: 'votes',
    action: 'tally',
    availability: 'pending',
    owner: 'H2/H3',
    call: action('votes.tally'),
    summary: 'counted votes per booth with a reconciliation checksum',
  },
];
