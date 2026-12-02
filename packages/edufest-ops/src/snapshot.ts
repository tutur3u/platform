/**
 * One read of hall health, as the hall's `GET /api/obs/health` serves it.
 * Every section is optional, so a hall that does not report a service yet is
 * simply not evaluated for it. Counts are windowed as named; times are Unix
 * milliseconds. The contract carries no personal data.
 */
export interface ShardHealth {
  id: string;
  connections: number;
  capacity: number;
  /** Null when the shard never reported. */
  lastHeartbeatAt: number | null;
}

export interface HallSnapshot {
  /** When the hall assembled the snapshot. */
  at: number;
  /** Strictly increasing producer sequence, persisted across deployments. */
  sequence?: number;
  /** True during the event window (doors open to close). */
  eventOpen: boolean;
  worker?: {
    /** Requests and 5xx responses over the last five minutes. */
    requests5m: number;
    errors5m: number;
    p95Ms: number | null;
    versionId: string | null;
    /** When the active version became active. */
    versionSince: number | null;
  };
  shards?: ShardHealth[];
  voting?: {
    /** True inside the voting period. */
    active: boolean;
    /** Monotonic count of ballots accepted. */
    ballotsAccepted: number;
    /** Monotonic version bumped whenever the published tally changes. */
    tallyVersion: number;
    votes5m: number;
    maxQrNetworkVotes5m: number;
  };
  ingress?: { requests1m: number; joins1m: number };
  movement?: { teleports1m: number; online: number };
  transcribe?: { usedSeconds: number; quotaSeconds: number };
  screen?: { expected: number; connected: number };
  admin?: { ok: boolean; latencyMs: number | null };
}

export const MAX_SHARDS = 512;
const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/u;
const VERSION = /^[A-Za-z0-9._-]{1,64}$/u;

export class SnapshotError extends Error {
  constructor(readonly field: string) {
    super(`Invalid hall snapshot field: ${field}`);
  }
}

type Rec = Record<string, unknown>;

function record(value: unknown, field: string): Rec {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new SnapshotError(field);
  return value as Rec;
}

function count(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new SnapshotError(field);
  return value;
}

function nullableCount(value: unknown, field: string): number | null {
  return value === null || value === undefined ? null : count(value, field);
}

function bool(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw new SnapshotError(field);
  return value;
}

function section<T>(
  body: Rec,
  key: string,
  read: (value: Rec) => T
): T | undefined {
  return body[key] === undefined || body[key] === null
    ? undefined
    : read(record(body[key], key));
}

/** Strict parser: an invalid field rejects the whole read (fail closed). */
export function parseHallSnapshot(input: unknown): HallSnapshot {
  const body = record(input, 'snapshot');
  const snapshot: HallSnapshot = {
    at: count(body.at, 'at'),
    sequence: count(body.sequence, 'sequence'),
    eventOpen: bool(body.eventOpen, 'eventOpen'),
  };
  snapshot.worker = section(body, 'worker', (w) => {
    const versionId = w.versionId ?? null;
    if (
      versionId !== null &&
      (typeof versionId !== 'string' || !VERSION.test(versionId))
    )
      throw new SnapshotError('worker.versionId');
    const requests5m = count(w.requests5m, 'worker.requests5m');
    const errors5m = count(w.errors5m, 'worker.errors5m');
    if (errors5m > requests5m) throw new SnapshotError('worker.errors5m');
    return {
      requests5m,
      errors5m,
      p95Ms: nullableCount(w.p95Ms, 'worker.p95Ms'),
      versionId,
      versionSince: nullableCount(w.versionSince, 'worker.versionSince'),
    };
  });
  if (body.shards !== undefined && body.shards !== null) {
    if (!Array.isArray(body.shards) || body.shards.length > MAX_SHARDS)
      throw new SnapshotError('shards');
    const seen = new Set<string>();
    snapshot.shards = body.shards.map((raw, index) => {
      const shard = record(raw, `shards[${index}]`);
      if (
        typeof shard.id !== 'string' ||
        !ID.test(shard.id) ||
        seen.has(shard.id)
      )
        throw new SnapshotError(`shards[${index}].id`);
      seen.add(shard.id);
      return {
        id: shard.id,
        connections: count(shard.connections, `shards[${index}].connections`),
        capacity: count(shard.capacity, `shards[${index}].capacity`),
        lastHeartbeatAt: nullableCount(
          shard.lastHeartbeatAt,
          `shards[${index}].lastHeartbeatAt`
        ),
      };
    });
  }
  snapshot.voting = section(body, 'voting', (v) => ({
    active: bool(v.active, 'voting.active'),
    ballotsAccepted: count(v.ballotsAccepted, 'voting.ballotsAccepted'),
    tallyVersion: count(v.tallyVersion, 'voting.tallyVersion'),
    votes5m: count(v.votes5m, 'voting.votes5m'),
    maxQrNetworkVotes5m: count(
      v.maxQrNetworkVotes5m,
      'voting.maxQrNetworkVotes5m'
    ),
  }));
  snapshot.ingress = section(body, 'ingress', (i) => ({
    requests1m: count(i.requests1m, 'ingress.requests1m'),
    joins1m: count(i.joins1m, 'ingress.joins1m'),
  }));
  snapshot.movement = section(body, 'movement', (m) => ({
    teleports1m: count(m.teleports1m, 'movement.teleports1m'),
    online: count(m.online, 'movement.online'),
  }));
  snapshot.transcribe = section(body, 'transcribe', (t) => ({
    usedSeconds: count(t.usedSeconds, 'transcribe.usedSeconds'),
    quotaSeconds: count(t.quotaSeconds, 'transcribe.quotaSeconds'),
  }));
  snapshot.screen = section(body, 'screen', (s) => ({
    expected: count(s.expected, 'screen.expected'),
    connected: count(s.connected, 'screen.connected'),
  }));
  snapshot.admin = section(body, 'admin', (a) => ({
    ok: bool(a.ok, 'admin.ok'),
    latencyMs: nullableCount(a.latencyMs, 'admin.latencyMs'),
  }));
  for (const key of Object.keys(snapshot) as (keyof HallSnapshot)[])
    if (snapshot[key] === undefined) delete snapshot[key];
  return snapshot;
}
