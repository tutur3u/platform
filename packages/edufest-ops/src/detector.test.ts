import { describe, expect, it } from 'vitest';
import { detect, EMPTY_MEMORY, type DetectorMemory } from './detector';
import { DEFAULT_SLO, withSlo } from './slo';
import {
  type HallSnapshot,
  parseHallSnapshot,
  SnapshotError,
} from './snapshot';

const NOW = 1_800_000_000_000;

function run(
  snapshot: Partial<HallSnapshot>,
  memory: DetectorMemory = EMPTY_MEMORY,
  slo = DEFAULT_SLO
) {
  return detect({ at: NOW, eventOpen: true, ...snapshot }, memory, slo, NOW);
}

const scenarios = (result: ReturnType<typeof run>) =>
  result.findings.map((f) => `${f.scenario}:${f.subject}:${f.severity}`);

describe('parseHallSnapshot', () => {
  it('accepts a full snapshot and drops absent sections', () => {
    const parsed = parseHallSnapshot({
      at: NOW,
      sequence: 1,
      eventOpen: true,
      worker: {
        requests5m: 10,
        errors5m: 1,
        p95Ms: null,
        versionId: 'abc-1',
        versionSince: null,
      },
      shards: [
        { id: 's1', connections: 3, capacity: 50, lastHeartbeatAt: NOW },
      ],
      screen: null,
    });
    expect(parsed.worker?.versionId).toBe('abc-1');
    expect(parsed.shards).toHaveLength(1);
    expect('screen' in parsed).toBe(false);
  });

  it.each([
    [{ at: -1, eventOpen: true }, 'at'],
    [{ at: NOW, sequence: 1, eventOpen: 'yes' }, 'eventOpen'],
    [
      {
        at: NOW,
        sequence: 1,
        eventOpen: true,
        worker: { requests5m: 1, errors5m: 2 },
      },
      'worker.errors5m',
    ],
    [
      {
        at: NOW,
        sequence: 1,
        eventOpen: true,
        shards: [{ id: 'S 1', connections: 0, capacity: 1 }],
      },
      'shards[0].id',
    ],
    [
      {
        at: NOW,
        sequence: 1,
        eventOpen: true,
        shards: [
          { id: 's1', connections: 0, capacity: 1, lastHeartbeatAt: null },
          { id: 's1', connections: 0, capacity: 1, lastHeartbeatAt: null },
        ],
      },
      'shards[1].id',
    ],
    [
      {
        at: NOW,
        sequence: 1,
        eventOpen: true,
        voting: { active: true, ballotsAccepted: 1.5 },
      },
      'voting.ballotsAccepted',
    ],
  ])('rejects %j at %s', (input, field) => {
    expect(() => parseHallSnapshot(input)).toThrow(new SnapshotError(field));
  });
});

describe('detect', () => {
  it('is quiet on a healthy hall', () => {
    const result = run({
      worker: {
        requests5m: 3000,
        errors5m: 3,
        p95Ms: 200,
        versionId: 'v',
        versionSince: NOW - 3_600_000,
      },
      shards: [
        {
          id: 's1',
          connections: 40,
          capacity: 50,
          lastHeartbeatAt: NOW - 1000,
        },
      ],
      screen: { expected: 3, connected: 3 },
      admin: { ok: true, latencyMs: 100 },
    });
    expect(result.findings).toEqual([]);
  });

  it('ignores error ratios below the request floor', () => {
    expect(
      run({
        worker: {
          requests5m: 10,
          errors5m: 10,
          p95Ms: null,
          versionId: null,
          versionSince: null,
        },
      }).findings
    ).toEqual([]);
  });

  it('names a recent deploy when errors are critical', () => {
    const worker = {
      requests5m: 1000,
      errors5m: 100,
      p95Ms: null,
      versionId: 'v2',
      versionSince: NOW - 60_000,
    };
    expect(scenarios(run({ worker }))).toEqual(['bad-deploy:global:critical']);
    expect(
      scenarios(run({ worker: { ...worker, versionSince: NOW - 7_200_000 } }))
    ).toEqual(['worker-error-spike:global:critical']);
    expect(scenarios(run({ worker: { ...worker, errors5m: 30 } }))).toEqual([
      'worker-error-spike:global:warn',
    ]);
  });

  it('flags a stale shard heartbeat and saturation per shard', () => {
    const result = run({
      shards: [
        {
          id: 's1',
          connections: 0,
          capacity: 50,
          lastHeartbeatAt: NOW - 120_000,
        },
        { id: 's2', connections: 48, capacity: 50, lastHeartbeatAt: NOW },
        { id: 's3', connections: 5, capacity: 50, lastHeartbeatAt: null },
      ],
    });
    expect(scenarios(result)).toEqual([
      'shard-dead:s1:critical',
      'shard-saturated:s2:critical',
      'shard-dead:s3:critical',
    ]);
  });

  it('skips hall checks outside the event window', () => {
    const result = detect(
      {
        at: NOW,
        eventOpen: false,
        shards: [
          { id: 's1', connections: 0, capacity: 1, lastHeartbeatAt: null },
        ],
      },
      EMPTY_MEMORY,
      DEFAULT_SLO,
      NOW
    );
    expect(result.findings).toEqual([]);
  });

  it('detects a mass disconnect against the last two reads', () => {
    const shard = (connections: number) => [
      { id: 's1', connections, capacity: 500, lastHeartbeatAt: NOW },
    ];
    const first = run({ shards: shard(200) });
    const second = run({ shards: shard(80) }, first.memory);
    expect(scenarios(second)).toEqual(['mass-disconnect:global:critical']);
    const third = run({ shards: shard(80) }, second.memory);
    expect(scenarios(third)).toEqual(['mass-disconnect:global:critical']);
    expect(run({ shards: shard(80) }, third.memory).findings).toEqual([]);
  });

  it('detects a stuck tally only while ballots keep arriving in the voting period', () => {
    const voting = (ballots: number, tally: number, active = true) => ({
      active,
      ballotsAccepted: ballots,
      tallyVersion: tally,
      votes5m: 10,
      maxQrNetworkVotes5m: 1,
    });
    const seeded = run({ voting: voting(10, 1) }).memory;
    const later = (ms: number, v: ReturnType<typeof voting>) =>
      detect(
        { at: NOW + ms, eventOpen: true, voting: v },
        seeded,
        DEFAULT_SLO,
        NOW + ms
      );
    expect(later(60_000, voting(20, 1)).findings).toEqual([]);
    expect(later(130_000, voting(20, 1)).findings[0]?.severity).toBe('warn');
    expect(later(200_000, voting(20, 1)).findings[0]?.severity).toBe(
      'critical'
    );
    expect(later(200_000, voting(10, 1)).findings).toEqual([]);
    expect(later(200_000, voting(20, 1, false)).findings).toEqual([]);
    expect(later(200_000, voting(20, 2)).findings).toEqual([]);
  });

  it('learns rate baselines only from calm reads', () => {
    let memory = EMPTY_MEMORY;
    for (let i = 0; i < 5; i += 1)
      memory = run(
        { ingress: { requests1m: 300, joins1m: 20 } },
        memory
      ).memory;
    const flood = run({ ingress: { requests1m: 6000, joins1m: 20 } }, memory);
    expect(scenarios(flood)).toEqual(['flood:global:critical']);
    expect(flood.memory.baselines.requests1m).toBe(memory.baselines.requests1m);
    expect(
      scenarios(run({ ingress: { requests1m: 300, joins1m: 900 } }, memory))
    ).toEqual(['flood:global:critical']);
  });

  it('treats one QR network dominating the votes as critical', () => {
    const result = run({
      voting: {
        active: true,
        ballotsAccepted: 1,
        tallyVersion: 1,
        votes5m: 60,
        maxQrNetworkVotes5m: 45,
      },
    });
    expect(scenarios(result)).toEqual(['vote-rate-anomaly:global:critical']);
  });

  it('rates movement per online player above the floor', () => {
    expect(
      scenarios(run({ movement: { teleports1m: 700, online: 100 } }))
    ).toEqual(['movement-anomaly:global:critical']);
    expect(run({ movement: { teleports1m: 700, online: 5 } }).findings).toEqual(
      []
    );
  });

  it('projects transcribe exhaustion and stops paging once burning stops', () => {
    const slo = withSlo({ eventEndAt: NOW + 60 * 60_000 });
    const first = detect(
      {
        at: NOW,
        eventOpen: true,
        transcribe: { usedSeconds: 5000, quotaSeconds: 10_000 },
      },
      EMPTY_MEMORY,
      slo,
      NOW
    );
    expect(first.findings).toEqual([]);
    const burning = detect(
      {
        at: NOW + 60_000,
        eventOpen: true,
        transcribe: { usedSeconds: 5200, quotaSeconds: 10_000 },
      },
      first.memory,
      slo,
      NOW + 60_000
    );
    expect(scenarios(burning)).toEqual(['transcribe-quota:global:warn']);
    const near = detect(
      {
        at: NOW + 120_000,
        eventOpen: true,
        transcribe: { usedSeconds: 9500, quotaSeconds: 10_000 },
      },
      burning.memory,
      slo,
      NOW + 120_000
    );
    expect(scenarios(near)).toEqual(['transcribe-quota:global:critical']);
    const stopped = detect(
      {
        at: NOW + 180_000,
        eventOpen: true,
        transcribe: { usedSeconds: 9500, quotaSeconds: 10_000 },
      },
      near.memory,
      slo,
      NOW + 180_000
    );
    expect(scenarios(stopped)).toEqual(['transcribe-quota:global:warn']);
  });

  it('grades screen drops and repeated admin failures', () => {
    expect(scenarios(run({ screen: { expected: 3, connected: 2 } }))).toEqual([
      'screen-drop:global:warn',
    ]);
    expect(scenarios(run({ screen: { expected: 3, connected: 1 } }))).toEqual([
      'screen-drop:global:critical',
    ]);
    const once = run({ admin: { ok: false, latencyMs: null } });
    expect(scenarios(once)).toEqual(['admin-down:global:warn']);
    expect(
      scenarios(run({ admin: { ok: false, latencyMs: null } }, once.memory))
    ).toEqual(['admin-down:global:critical']);
    expect(scenarios(run({ admin: { ok: true, latencyMs: 5000 } }))).toEqual([
      'admin-down:global:warn',
    ]);
  });
});
