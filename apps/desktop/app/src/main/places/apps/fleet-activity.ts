import { randomUUID } from 'node:crypto';
import type { FleetEntry } from '../../../shared/places/fleet.ts';
import { NotValid, type PlaceList } from '../app.ts';
import { NoWord, Said } from '../ask.ts';

type Item = Record<string, unknown>;
function invalid(): never {
  throw new NoWord('No verified fleet snapshot');
}

function item(value: unknown): Item {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Item;
}

function key(value: unknown): string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(value)
    ? value
    : invalid();
}

/** A duplicate ID would make an answer or a machine ambiguous. */
function collection(value: unknown, limit: number) {
  if (!Array.isArray(value) || value.length > limit) invalid();
  const unique = new Map<string, Item>();
  for (const raw of value) {
    const one = item(raw);
    const id = key(one.id);
    if (unique.has(id)) invalid();
    unique.set(id, one);
  }
  return unique;
}

function label(value: unknown, limit: number): string {
  if (typeof value !== 'string') invalid();
  const clean = value
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .trim();
  if (!clean || clean.length > limit * 2) invalid();
  return clean;
}

function oneOf<const T extends string>(value: unknown, ...allowed: T[]): T {
  return allowed.find((candidate) => candidate === value) ?? invalid();
}

function count(value: unknown, min = 0) {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= min &&
    value <= 1_000_000
    ? value
    : invalid();
}

function time(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(
      value
    )
  )
    invalid();
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : invalid();
}

function commit(value: unknown) {
  if (value === undefined) return null;
  return typeof value === 'string' && /^[a-f0-9]{7,12}$/.test(value)
    ? value
    : invalid();
}

function addRelease(rows: FleetEntry[], value: unknown) {
  const release = item(value);
  const main = item(release.main);
  const prod =
    release.production === undefined ? null : item(release.production);
  const migrations =
    release.migrations === undefined ? null : item(release.migrations);
  rows.push({
    id: randomUUID(),
    kind: 'fleetRelease',
    fields: {
      main: oneOf(main.state, 'open', 'frozen'),
      queued: main.queued === undefined ? null : count(main.queued),
      head: commit(main.headSha),
      production: prod
        ? oneOf(prod.state, 'healthy', 'degraded', 'down', 'unknown')
        : null,
      deployed: commit(prod?.sha),
      migrations: migrations
        ? oneOf(
            migrations.state,
            'idle',
            'staging',
            'gated',
            'applying',
            'failed'
          )
        : null,
      pending: migrations ? count(migrations.pending) : null,
    },
  });
  for (const incident of collection(release.incidents, 10).values())
    rows.push({
      id: randomUUID(),
      kind: 'fleetIncident',
      fields: {
        title: label(incident.title, 120),
        severity: oneOf(incident.severity, 'critical', 'high', 'medium', 'low'),
        opened: time(incident.openedAt),
      },
    });
}

/** Only a receipt for this precise question counts. Pickup says nothing about execution. */
function answerFor(receipts: Item, id: string) {
  if (!Object.hasOwn(receipts, id))
    return { action: null, revision: null, answered: null, pickedUp: null };
  const receipt = item(receipts[id]);
  if (typeof receipt.pickedUp !== 'boolean') invalid();
  return {
    action: oneOf(receipt.action, 'approve', 'hold', 'reply'),
    revision: count(receipt.revision, 1),
    answered: time(receipt.answeredAt),
    pickedUp: receipt.pickedUp,
  };
}

/** Project WorkspaceFleet v1 once, before anything crosses into the page. */
function project(data: Item, checkedAt: number): FleetEntry[] {
  const counts = item(data.counts);
  const owner = item(data.orchestrator);
  const rows: FleetEntry[] = [
    {
      id: randomUUID(),
      kind: 'fleetSummary',
      fields: {
        generatedAt: time(data.generatedAt),
        receivedAt: time(data.receivedAt),
        checkedAt,
        name: label(owner.label, 24),
        state: oneOf(owner.state, 'running', 'waiting', 'idle', 'offline'),
        running: count(counts.running),
        waiting: count(counts.waiting),
        queued: count(counts.queued),
        idle: count(counts.idle),
        failed: count(counts.failed),
      },
    },
  ];
  const machines = new Map<string, string>();
  for (const [id, machine] of collection(data.machines, 32)) {
    const name = label(machine.label, 40);
    machines.set(id, name);
    rows.push({
      id: randomUUID(),
      kind: 'fleetMachine',
      fields: {
        name,
        state: oneOf(machine.status, 'online', 'offline', 'stale'),
        coverage:
          machine.laneCoverage === undefined
            ? null
            : oneOf(machine.laneCoverage, 'complete', 'partial', 'unavailable'),
        seen:
          machine.lastSeenAt === undefined ? null : time(machine.lastSeenAt),
      },
    });
  }
  const threads = new Map<string, string>();
  for (const [id, thread] of collection(data.lanes, 300)) {
    const title = label(thread.title, 80);
    threads.set(id, title);
    rows.push({
      id: randomUUID(),
      kind: 'fleetThread',
      fields: {
        title,
        project: thread.project ? label(thread.project, 40) : null,
        machine: machines.get(key(thread.machineId)) ?? null,
        state: oneOf(
          thread.state,
          'running',
          'waiting',
          'queued',
          'idle',
          'failed'
        ),
        resolution:
          thread.resolution === undefined
            ? null
            : oneOf(
                thread.resolution,
                'recovered',
                'quotaRecovered',
                'cancelled'
              ),
        updated: time(thread.updatedAt),
      },
    });
  }
  const receipts = item(data.receipts);
  for (const [id, question] of collection(data.asks, 50)) {
    if (question.kind !== undefined && question.kind !== 'ask') invalid();
    if (
      ['login', 'review', 'secret'].some((field) =>
        Object.hasOwn(question, field)
      )
    )
      invalid();
    rows.push({
      id: randomUUID(),
      kind: 'fleetQuestion',
      fields: {
        title: label(question.title, 120),
        thread:
          question.laneId === undefined
            ? null
            : (threads.get(key(question.laneId)) ?? null),
        urgency: oneOf(question.urgency, 'urgent', 'high', 'normal', 'fyi'),
        created: time(question.createdAt),
        deadline:
          question.deadlineAt === undefined ? null : time(question.deadlineAt),
        ...answerFor(receipts, id),
      },
    });
  }
  if (data.release !== undefined) addRelease(rows, data.release);
  return rows;
}

export const fleetActivity: PlaceList = {
  given: {},
  async run(ask) {
    if (!ask.isPersonal) throw new NotValid('workspace');
    try {
      const { value, at } = await ask.dated('fleetActivity');
      const data = item(value);
      if (
        at === null ||
        !Number.isFinite(at) ||
        data.version !== 1 ||
        data.workspaceId !== ask.workspace
      )
        invalid();
      return { rows: project(data, at), next: null };
    } catch (error) {
      // This route has an additional session and owner check independent of Tasks.
      if (!(error instanceof Said) || ![401, 403, 404].includes(error.status))
        throw error;
      const row: FleetEntry = {
        id: randomUUID(),
        kind: 'fleetUnavailable',
        fields: { reason: error.status === 404 ? 'absent' : 'access' },
      };
      return { rows: [row], next: null };
    }
  },
};
