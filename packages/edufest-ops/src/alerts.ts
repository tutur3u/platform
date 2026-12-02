import type { Severity } from './detector';
import type { Incident, IncidentEvent } from './incidents';
import { runbookPath, SCENARIOS, type ScenarioId } from './scenarios';

/**
 * Alert routing: severity per sink, dedupe per message id, a sliding-window
 * rate limit per sink, storm collapse, and an outbox with bounded retries.
 *
 * - `mira`: the Mira desk; every alert.
 * - `owner`: the owner's operator inbox; critical alerts and their resolves.
 * - `whatsapp`: Mira's WhatsApp line to the owner; critical only, under a
 *   strict hourly cap that stays below the provider's own limits.
 */
export const SINKS = ['mira', 'owner', 'whatsapp'] as const;
export type SinkId = (typeof SINKS)[number];
export type AlertLevel = 'info' | Severity;

export interface AlertMessage {
  /** Dedupe key: one delivery per sink, ever. */
  id: string;
  kind:
    | 'fire'
    | 'escalate'
    | 'resolve'
    | 'storm'
    | 'digest'
    | 'action'
    | 'breaker';
  level: AlertLevel;
  title: string;
  body: string;
  scenario?: ScenarioId;
  subject?: string;
  runbook?: string;
  at: number;
}

export interface SinkPolicy {
  minLevel: AlertLevel;
  max: number;
  windowMs: number;
}

export interface RouterPolicy {
  sinks: Record<SinkId, SinkPolicy>;
  /** More fires than this in one tick collapse into one storm alert. */
  stormThreshold: number;
  maxAttempts: number;
  outboxMax: number;
  /** Sent ids are remembered this long for dedupe. */
  dedupeTtlMs: number;
}

export const DEFAULT_ROUTER_POLICY: RouterPolicy = {
  sinks: {
    mira: { minLevel: 'info', max: 20, windowMs: 10 * 60_000 },
    owner: { minLevel: 'critical', max: 6, windowMs: 10 * 60_000 },
    whatsapp: { minLevel: 'critical', max: 5, windowMs: 60 * 60_000 },
  },
  stormThreshold: 4,
  maxAttempts: 3,
  outboxMax: 50,
  dedupeTtlMs: 12 * 60 * 60_000,
};

export interface Delivery {
  sink: SinkId;
  message: AlertMessage;
}

export interface RouterState {
  /** `${sink}|${id}` -> sent at. */
  sent: Record<string, number>;
  /** Send times per sink inside its window. */
  windows: Record<SinkId, number[]>;
  /** Alerts held back by the rate limit since the last digest. */
  suppressed: Record<SinkId, number>;
  outbox: { sink: SinkId; message: AlertMessage; attempts: number }[];
  /** Consecutive failed deliveries per sink. */
  failures: Record<SinkId, number>;
}

export const EMPTY_ROUTER: RouterState = {
  sent: {},
  windows: { mira: [], owner: [], whatsapp: [] },
  suppressed: { mira: 0, owner: 0, whatsapp: 0 },
  outbox: [],
  failures: { mira: 0, owner: 0, whatsapp: 0 },
};

const LEVEL: Record<AlertLevel, number> = { info: 0, warn: 1, critical: 2 };

function describe(incident: Incident): string {
  const spec = SCENARIOS[incident.scenario];
  const subject = incident.subject === 'global' ? '' : ` (${incident.subject})`;
  return `${spec.title}${subject}`;
}

function round(value: number) {
  return Math.round(value * 1000) / 1000;
}

/** Alert text from an incident transition. No personal data, only metrics. */
export function eventMessage(event: IncidentEvent, now: number): AlertMessage {
  const { incident } = event;
  const base = {
    scenario: incident.scenario,
    subject: incident.subject,
    runbook: runbookPath(incident.scenario),
    at: now,
  };
  if (event.kind === 'resolve')
    return {
      ...base,
      id: `resolve:${incident.key}:${incident.firedAt ?? incident.openedAt}`,
      kind: 'resolve',
      level: incident.announced ?? incident.severity,
      title: `Resolved: ${describe(incident)}`,
      body: `Clean for ${incident.cleanTicks} reads.`,
    };
  return {
    ...base,
    id: `${event.kind}:${incident.key}:${incident.firedAt ?? incident.openedAt}:${incident.severity}`,
    kind: event.kind,
    level: incident.severity,
    title: `${incident.severity === 'critical' ? 'CRITICAL' : 'WARN'}: ${describe(incident)}`,
    body: `Value ${round(incident.value)} against threshold ${round(incident.threshold)}. Runbook: ${base.runbook}`,
  };
}

function eligible(policy: RouterPolicy, sink: SinkId, message: AlertMessage) {
  return LEVEL[message.level] >= LEVEL[policy.sinks[sink].minLevel];
}

/**
 * Queues new messages and returns what to deliver now. Callers report each
 * delivery with `recordDelivery`; failed ones stay in the outbox.
 */
export function route(
  state: RouterState,
  messages: readonly AlertMessage[],
  now: number,
  policy: RouterPolicy = DEFAULT_ROUTER_POLICY
): { state: RouterState; deliveries: Delivery[] } {
  const sent = Object.fromEntries(
    Object.entries(state.sent).filter(([, at]) => now - at < policy.dedupeTtlMs)
  );
  const windows = { ...state.windows };
  const suppressed = { ...state.suppressed };
  for (const sink of SINKS)
    windows[sink] = (state.windows[sink] ?? []).filter(
      (at) => now - at < policy.sinks[sink].windowMs
    );

  const fires = messages.filter((m) => m.kind === 'fire');
  let incoming = [...messages];
  if (fires.length > policy.stormThreshold) {
    const level: AlertLevel = fires.some((m) => m.level === 'critical')
      ? 'critical'
      : 'warn';
    incoming = [
      {
        id: `storm:${now}`,
        kind: 'storm',
        level,
        title: `Alert storm: ${fires.length} incidents opened together`,
        body: fires
          .map((m) => m.title)
          .join('\n')
          .slice(0, 1800),
        at: now,
      },
      ...messages.filter((m) => m.kind !== 'fire'),
    ];
  }

  const queued = [...state.outbox];
  const has = (sink: SinkId, id: string) =>
    sent[`${sink}|${id}`] !== undefined ||
    queued.some((item) => item.sink === sink && item.message.id === id);
  for (const message of incoming)
    for (const sink of SINKS)
      if (eligible(policy, sink, message) && !has(sink, message.id))
        queued.push({ sink, message, attempts: 0 });

  const deliveries: Delivery[] = [];
  const outbox: RouterState['outbox'] = [];
  // Critical first, then oldest, so a cap never starves a page behind noise.
  queued.sort(
    (a, b) =>
      LEVEL[b.message.level] - LEVEL[a.message.level] ||
      a.message.at - b.message.at
  );
  for (const item of queued) {
    const sinkPolicy = policy.sinks[item.sink];
    if (windows[item.sink].length < sinkPolicy.max) {
      windows[item.sink].push(now);
      deliveries.push({ sink: item.sink, message: item.message });
      outbox.push({ ...item, attempts: item.attempts + 1 });
    } else if (item.message.level === 'critical') {
      // A critical alert waits for capacity instead of being dropped.
      outbox.push(item);
    } else if (item.message.kind !== 'digest') {
      suppressed[item.sink] += 1;
    }
  }
  for (const sink of SINKS) {
    const capacity = policy.sinks[sink].max - windows[sink].length;
    if (suppressed[sink] > 0 && capacity > 0) {
      const message: AlertMessage = {
        id: `digest:${sink}:${now}`,
        kind: 'digest',
        level: 'info',
        title: `${suppressed[sink]} alerts held back by the rate limit`,
        body: 'Open the Mira desk or run `ttr edufest status` for the full list.',
        at: now,
      };
      windows[sink].push(now);
      deliveries.push({ sink, message });
      outbox.push({ sink, message, attempts: 1 });
      suppressed[sink] = 0;
    }
  }
  return {
    state: {
      ...state,
      sent,
      windows,
      suppressed,
      outbox: outbox.slice(0, policy.outboxMax),
    },
    deliveries,
  };
}

/** Settles a delivery: success marks it sent; failure retries until capped. */
export function recordDelivery(
  state: RouterState,
  delivery: Delivery,
  ok: boolean,
  now: number,
  policy: RouterPolicy = DEFAULT_ROUTER_POLICY
): RouterState {
  const match = (item: RouterState['outbox'][number]) =>
    item.sink === delivery.sink && item.message.id === delivery.message.id;
  const failures = {
    ...state.failures,
    [delivery.sink]: ok ? 0 : state.failures[delivery.sink] + 1,
  };
  if (ok)
    return {
      ...state,
      failures,
      sent: { ...state.sent, [`${delivery.sink}|${delivery.message.id}`]: now },
      outbox: state.outbox.filter((item) => !match(item)),
    };
  return {
    ...state,
    failures,
    outbox: state.outbox.filter(
      (item) => !match(item) || item.attempts < policy.maxAttempts
    ),
  };
}
