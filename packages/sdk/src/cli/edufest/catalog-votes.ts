import {
  action,
  arg,
  booth,
  type CommandDef,
  flag,
  intFlag,
  requiredFlag,
  UsageError,
} from './catalog-core';

const CHANGE_ID = /^cr_[0-9a-f]{32}$/u;
const PERIOD_ID = /^vp_[0-9a-f-]{1,36}$/u;

function changeId(value: string) {
  if (!CHANGE_ID.test(value))
    throw new UsageError('Change ids look like cr_<32 hex>.');
  return value;
}

/** Parses an ISO time or +<minutes> into epoch milliseconds. */
export function parseEndsAt(value: string, now = Date.now()) {
  const relative = /^\+(\d{1,4})m?$/u.exec(value);
  if (relative) return now + Number(relative[1]) * 60_000;
  const at = Date.parse(value);
  if (!Number.isFinite(at))
    throw new UsageError('--until takes an ISO time or +<minutes>.');
  if (at <= now) throw new UsageError('--until must be in the future.');
  return at;
}

/** Voting count, tally, window and integrity commands. */
export const VOTE_COMMANDS: CommandDef[] = [
  {
    group: 'votes',
    action: 'status',
    availability: 'live',
    call: action('votes.status'),
    summary: 'revoke lock, pending revoke jobs and vote totals',
  },
  {
    group: 'votes',
    action: 'monitor',
    availability: 'live',
    call: { kind: 'monitor' },
    summary: 'live per-booth vote counts as the admin vote monitor shows them',
  },
  {
    group: 'votes',
    action: 'window',
    availability: 'live',
    call: { kind: 'window' },
    summary: 'Audience Choice window: phase, accepting, opens and closes',
    build: () => ({ op: 'status' }),
  },
  {
    group: 'votes',
    action: 'open',
    availability: 'live',
    call: { kind: 'window' },
    summary: 'open the voting window early',
    write: { destructive: false },
    build: () => ({ op: 'open_early' }),
  },
  {
    group: 'votes',
    action: 'close',
    availability: 'live',
    call: { kind: 'window' },
    summary: 'close the voting window now',
    write: { destructive: true },
    build: () => ({ op: 'close' }),
  },
  {
    group: 'votes',
    action: 'extend',
    availability: 'live',
    call: { kind: 'window' },
    usage: '--until <ISO time|+minutes>',
    summary: 'move the close time later',
    write: { destructive: false },
    build: (input) => ({
      op: 'extend',
      endsAt: parseEndsAt(requiredFlag(input, 'until')),
    }),
  },
  {
    group: 'votes',
    action: 'scoring',
    availability: 'allowlist',
    call: action('scoring.read'),
    usage: '[--period <id>]',
    summary: 'counted score per booth from the scoring ledger',
    build: (input) => {
      const period = flag(input, 'period');
      if (period && !PERIOD_ID.test(period))
        throw new UsageError('Invalid --period.');
      return period ? { period } : {};
    },
  },
  {
    group: 'votes',
    action: 'verify',
    availability: 'allowlist',
    call: action('integrity.read'),
    summary:
      'compare vote counters with stored rows, meter health and the last snapshot',
  },
  {
    group: 'votes',
    action: 'recount',
    availability: 'allowlist',
    call: action('integrity.read'),
    summary: 'recount every booth from stored rows (read-only)',
    build: () => ({ recount: '1' }),
  },
  {
    group: 'votes',
    action: 'periods',
    availability: 'allowlist',
    call: action('periods.health'),
    summary: 'voting periods and which one is in force',
  },
  {
    group: 'votes',
    action: 'snapshots',
    availability: 'allowlist',
    call: action('snapshots.list'),
    summary: 'list stored tally snapshots',
  },
  {
    group: 'votes',
    action: 'snapshot',
    availability: 'allowlist',
    call: action('snapshots.take'),
    summary: 'store a tally snapshot now',
    write: { destructive: false },
  },
  {
    group: 'votes',
    action: 'freeze',
    availability: 'allowlist',
    call: action('scoring.lock.set'),
    summary:
      'turn the scoring lock on; score-changing actions then need a second organiser',
    write: { destructive: false },
    build: () => ({ on: true }),
  },
  {
    group: 'votes',
    action: 'lock-status',
    availability: 'allowlist',
    call: action('scoring.lock.read'),
    summary: 'show the scoring lock',
  },
  {
    group: 'votes',
    action: 'lock-revokes',
    availability: 'live',
    call: action('votes.revoke'),
    usage: 'on|off',
    summary: 'block or allow vote revokes for every booth',
    write: { destructive: false },
    build: (input) => {
      const value = arg(input, 0, 'on|off');
      if (value !== 'on' && value !== 'off')
        throw new UsageError('Use on or off.');
      return { locked: value === 'on', confirmation: 'ALL' };
    },
  },
  {
    group: 'votes',
    action: 'revoke',
    availability: 'live',
    call: action('votes.revoke'),
    usage: '<booth|ALL>',
    summary:
      'revoke every vote for one booth or ALL (needs the scoring lock off)',
    write: { destructive: true },
    build: (input) => {
      const id = booth(input, 0, true);
      return { booth: id, confirmation: id };
    },
  },
  {
    group: 'votes',
    action: 'void-inperson',
    availability: 'live',
    call: action('inperson.void'),
    usage: '<booth> --minutes <n>',
    summary: "void a booth's in-person votes from the last <n> minutes",
    write: { destructive: true },
    build: (input) => {
      const id = booth(input);
      return {
        booth: id,
        minutes: intFlag(input, 'minutes', 1, 1440),
        confirmation: id,
      };
    },
  },
  // Second-organiser change desk used while the scoring lock is on.
  {
    group: 'changes',
    action: 'list',
    availability: 'allowlist',
    call: action('changes.list'),
    summary: 'pending change requests',
    usage: '[--all]',
    build: (input) => ({
      status: input.flags.all === true ? 'all' : 'pending',
    }),
  },
  {
    group: 'changes',
    action: 'request',
    availability: 'allowlist',
    call: action('changes.request'),
    usage: '<kind> [--params <json>]',
    summary: 'ask a second organiser to approve a locked change',
    write: { destructive: false },
    reasonInParams: true,
    build: (input) => {
      const raw = flag(input, 'params');
      let params: unknown = {};
      if (raw) {
        try {
          params = JSON.parse(raw);
        } catch {
          throw new UsageError('--params must be JSON.');
        }
      }
      return { kind: arg(input, 0, 'kind'), params };
    },
  },
  {
    group: 'changes',
    action: 'approve',
    availability: 'allowlist',
    call: action('changes.decide'),
    usage: '<change-id>',
    summary: "approve another organiser's request (runs it)",
    write: { destructive: true },
    build: (input) => ({
      id: changeId(arg(input, 0, 'change-id')),
      decision: 'approve',
    }),
  },
  {
    group: 'changes',
    action: 'reject',
    availability: 'allowlist',
    call: action('changes.decide'),
    usage: '<change-id>',
    summary: 'reject a request',
    write: { destructive: false },
    build: (input) => ({
      id: changeId(arg(input, 0, 'change-id')),
      decision: 'reject',
    }),
  },
  {
    group: 'changes',
    action: 'cancel',
    availability: 'allowlist',
    call: action('changes.cancel'),
    usage: '<change-id>',
    summary: 'cancel your own request',
    write: { destructive: false },
    build: (input) => ({ id: changeId(arg(input, 0, 'change-id')) }),
  },
  {
    group: 'votes',
    action: 'period',
    availability: 'pending',
    owner: 'H2',
    call: action('periods.manage'),
    usage: 'create|activate|end …',
    summary: 'create, activate or end a voting period',
    write: { destructive: true },
  },
];
