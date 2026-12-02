import { EdufestApiError, type EdufestClient } from './client';
import { projectAction, projectMonitor, projectWindow } from './output';

/**
 * One status round costs six CLI reads, including one vote-monitor call.
 * Watch rounds stay at least 30 seconds apart.
 */
export const MIN_WATCH_SECONDS = 30;
export const MAX_WATCH_SECONDS = 10 * 60;

type Section<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string; retryAfterSeconds?: number };

export interface StatusSnapshot {
  at: number;
  health: Section<unknown>;
  mix: Section<unknown>;
  monitor: Section<unknown>;
  settings: Section<unknown>;
  target: string;
  votes: Section<unknown>;
  window: Section<unknown>;
}

async function section<T>(load: () => Promise<T>): Promise<Section<T>> {
  try {
    return { ok: true, data: await load() };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof EdufestApiError
          ? error.message
          : 'EduFest status read failed.',
      ...(error instanceof EdufestApiError
        ? { code: error.code, retryAfterSeconds: error.retryAfterSeconds }
        : {}),
    };
  }
}

const SESSION_ENDED = new Set(['unauthenticated', 'forbidden']);

function statusSections(snapshot: StatusSnapshot) {
  return [
    snapshot.health,
    snapshot.mix,
    snapshot.monitor,
    snapshot.settings,
    snapshot.votes,
    snapshot.window,
  ];
}

export function pollingFailures(snapshot: StatusSnapshot) {
  const failures = statusSections(snapshot).filter((part) => !part.ok);
  return {
    failed: failures.length > 0,
    retryAfterSeconds: Math.max(
      0,
      ...failures.map((part) => part.retryAfterSeconds ?? 0)
    ),
  };
}

/** True when every read was refused for the session itself (expired, revoked or role removed). */
export function sessionEnded(snapshot: StatusSnapshot) {
  return statusSections(snapshot).every(
    (section) => !section.ok && SESSION_ENDED.has(section.code ?? '')
  );
}

export async function collectStatus(
  client: EdufestClient,
  target: string,
  now = Date.now()
): Promise<StatusSnapshot> {
  const [health, settings, votes, mix, window, monitor] = await Promise.all([
    section(async () =>
      projectAction('health.read', await client.action('health.read'))
    ),
    section(async () =>
      projectAction('settings.read', await client.action('settings.read'))
    ),
    section(async () =>
      projectAction('votes.status', await client.action('votes.status'))
    ),
    section(async () =>
      projectAction('players.mix', await client.action('players.mix'))
    ),
    section(async () =>
      projectWindow(await client.votingWindow({ op: 'status' }))
    ),
    section(async () => projectMonitor(await client.voteMonitor())),
  ]);
  return { at: now, health, mix, monitor, settings, target, votes, window };
}

function num(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function get(source: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (value, key) =>
        value && typeof value === 'object'
          ? (value as Record<string, unknown>)[key]
          : undefined,
      source
    );
}

/** Total counted votes from a vote-monitor payload: `total`, or the sum over booths. */
export function totalVotes(monitor: unknown): number | undefined {
  const total = num(get(monitor, 'total'));
  if (total !== undefined) return total;
  const booths = get(monitor, 'booths');
  const rows = Array.isArray(booths)
    ? booths
    : booths && typeof booths === 'object'
      ? Object.values(booths)
      : undefined;
  if (!rows) return undefined;
  let sum = 0;
  for (const row of rows) {
    const value = num(row) ?? num(get(row, 'votes')) ?? num(get(row, 'count'));
    if (value === undefined) return undefined;
    sum += value;
  }
  return sum;
}

export function votesPerMinute(
  previous: StatusSnapshot | undefined,
  current: StatusSnapshot
) {
  if (!previous?.monitor.ok || !current.monitor.ok) return undefined;
  const before = totalVotes(previous.monitor.data);
  const after = totalVotes(current.monitor.data);
  const minutes = (current.at - previous.at) / 60_000;
  if (before === undefined || after === undefined || minutes <= 0)
    return undefined;
  return (after - before) / minutes;
}

export interface Anomaly {
  level: 'critical' | 'warning';
  message: string;
}

export interface AnomalyThresholds {
  errorRate: number;
  votesPerMinute: number;
}

export const DEFAULT_THRESHOLDS: AnomalyThresholds = {
  errorRate: 0.02,
  votesPerMinute: 600,
};

export function detectAnomalies(
  current: StatusSnapshot,
  previous?: StatusSnapshot,
  thresholds = DEFAULT_THRESHOLDS
): Anomaly[] {
  const out: Anomaly[] = [];
  for (const [name, part] of Object.entries({
    health: current.health,
    settings: current.settings,
    votes: current.votes,
    mix: current.mix,
    window: current.window,
    monitor: current.monitor,
  })) {
    if (!part.ok)
      out.push({
        level: 'critical',
        message: `${name} unreadable: ${part.error}`,
      });
  }
  if (current.health.ok) {
    const total = num(get(current.health.data, 'shards.total'));
    const reachable = num(get(current.health.data, 'shards.reachable'));
    if (total !== undefined && reachable !== undefined && reachable < total)
      out.push({
        level: 'critical',
        message: `${total - reachable} of ${total} player shards unreachable`,
      });
    const rate = num(get(current.health.data, 'errorRate15m'));
    if (rate !== undefined && rate > thresholds.errorRate)
      out.push({
        level: 'warning',
        message: `error rate ${(rate * 100).toFixed(1)}% over 15 min`,
      });
    const version = get(current.health.data, 'version.id');
    const before = previous?.health.ok
      ? get(previous.health.data, 'version.id')
      : undefined;
    if (before && version && before !== version)
      out.push({
        level: 'warning',
        message: `Worker version changed ${String(before)} -> ${String(version)}`,
      });
  }
  if (
    current.settings.ok &&
    get(current.settings.data, 'settings.open') === false
  )
    out.push({ level: 'warning', message: 'Hall is closed to new entries' });
  if (current.window.ok) {
    const accepting = get(current.window.data, 'effective.accepting');
    const phase = get(current.window.data, 'effective.phase');
    const closesAt = num(get(current.window.data, 'effective.closesAt'));
    const now = num(get(current.window.data, 'effective.now'));
    if (phase === 'open' && accepting !== true)
      out.push({
        level: 'critical',
        message: 'voting window is open but not accepting ballots',
      });
    if (
      closesAt !== undefined &&
      now !== undefined &&
      phase === 'open' &&
      now > closesAt
    )
      out.push({
        level: 'critical',
        message: 'voting window is past its close time but still open',
      });
  }
  const rate = votesPerMinute(previous, current);
  if (rate !== undefined && rate > thresholds.votesPerMinute)
    out.push({
      level: 'warning',
      message: `vote rate ${Math.round(rate)}/min is above ${thresholds.votesPerMinute}/min`,
    });
  if (rate !== undefined && rate < 0)
    out.push({
      level: 'critical',
      message: 'counted votes went down between reads',
    });
  return out;
}

function line(label: string, value: string) {
  return `${label.padEnd(10)} ${value}`;
}

function show(part: Section<unknown>, render: (data: unknown) => string) {
  return part.ok ? render(part.data) : `unavailable (${part.error})`;
}

export function renderStatus(
  current: StatusSnapshot,
  previous?: StatusSnapshot
) {
  const rate = votesPerMinute(previous, current);
  const anomalies = detectAnomalies(current, previous);
  return [
    `EduFest ${current.target}  ${new Date(current.at).toISOString()}`,
    line(
      'worker',
      show(current.health, (h) =>
        `${String(get(h, 'version.id') ?? '?')} ${String(get(h, 'version.tag') ?? '')}`.trim()
      )
    ),
    line(
      'shards',
      show(
        current.health,
        (h) =>
          `${String(get(h, 'shards.reachable') ?? '?')}/${String(get(h, 'shards.total') ?? '?')} reachable, rooms ${String(get(h, 'rooms.open') ?? '?')} open`
      )
    ),
    line(
      'errors',
      show(
        current.health,
        (h) =>
          `${((num(get(h, 'errorRate15m')) ?? 0) * 100).toFixed(2)}% (${String(get(h, 'errors15m') ?? 0)} in 15 min)`
      )
    ),
    line(
      'players',
      show(
        current.mix,
        (m) =>
          `${String(get(m, 'active15m') ?? '?')} active 15m, ${String(get(m, 'total') ?? '?')} total, ${String(get(m, 'removed') ?? 0)} removed`
      )
    ),
    line(
      'hall',
      show(current.settings, (s) =>
        ['open', 'reactions', 'roomSwitch', 'requireCode']
          .map(
            (key) =>
              `${key}=${String(get(s, `settings.${key}`) ?? get(s, key))}`
          )
          .join(' ')
      )
    ),
    line(
      'voting',
      show(
        current.window,
        (w) =>
          `${String(get(w, 'effective.phase') ?? '?')}, accepting=${String(get(w, 'effective.accepting') ?? '?')}`
      )
    ),
    line(
      'votes',
      show(
        current.monitor,
        (m) =>
          `${String(totalVotes(m) ?? '?')} counted${rate === undefined ? '' : `, ${rate.toFixed(1)}/min`}`
      )
    ),
    line(
      'revokes',
      show(
        current.votes,
        (v) =>
          `locked=${String(get(v, 'locked') ?? '?')}${get(v, 'pending') ? ', job pending' : ''}`
      )
    ),
    anomalies.length
      ? [
          '',
          'ANOMALIES',
          ...anomalies.map((a) => `  [${a.level}] ${a.message}`),
        ].join('\n')
      : '\nno anomalies',
  ].join('\n');
}
