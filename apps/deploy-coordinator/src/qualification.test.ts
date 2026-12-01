import { describe, expect, it } from 'vitest';
import { LIMITS } from './core';
import { QUALIFIED_QUEUE_LIMIT } from './qualification';
import { harness, STORES } from './test-support';

const now = Date.UTC(2026, 10, 20);
const artifact = {
  kind: 'actions',
  id: 'sealed',
  digest: `sha256:${'a'.repeat(64)}`,
};
const liveSha = 'f'.repeat(40);

describe.each(STORES)('Upskii qualified queue (%s store)', (_, store) => {
  function ready() {
    const h = harness(store, 'production', 'upskii');
    const claim = (id: string, ancestors: string[] = []) =>
      h.call(
        {
          op: 'claim',
          id,
          workerId: 'ci',
          runId: null,
          proof: {
            liveSha,
            ancestors: [liveSha, ...ancestors],
            coveredByLive: false,
          },
        },
        now + 2
      );
    return { ...h, claim };
  }

  it('prefers ancestry over run order and keeps fallback until success', () => {
    const h = ready();
    const newer = h.deploy(100, now, { artifact });
    const older = h.deploy(102, now + 1, { artifact });
    expect(h.claim(older.id).decision).toBe('wait');
    const selected = h.claim(newer.id, [older.sha]);
    expect(selected.decision).toBe('granted');
    h.call(
      {
        op: 'complete',
        id: newer.id,
        runId: null,
        input: {
          grant: selected.grant,
          outcome: 'failed',
          artifact: null,
          failureReason: 'PRECHECK_FAILED',
          url: null,
          failureSafe: true,
        },
      },
      now + 3
    );
    expect(h.claim(older.id).decision).toBe('granted');
  });

  it('supersedes included work only after a successful publication', () => {
    const h = ready();
    const newer = h.deploy(102, now, { artifact });
    const older = h.deploy(100, now + 1, { artifact });
    const selected = h.claim(newer.id, [older.sha]);
    expect(selected.decision).toBe('granted');
    expect(h.call({ op: 'get', id: older.id }, now + 2).status).toBe('queued');
    const lateRetry = h.deploy(103, now + 2, { artifact, sha: older.sha });
    h.complete(newer.id, selected.grant, now + 3);
    expect(h.call({ op: 'get', id: older.id }, now + 4)).toMatchObject({
      status: 'superseded',
      supersededBy: newer.id,
    });
    expect(h.call({ op: 'get', id: lateRetry.id }, now + 4).status).toBe(
      'queued'
    );
  });

  it('rejects stale live proofs and supersedes candidates already covered by live', () => {
    const h = ready();
    const published = h.deploy(100, now, { artifact });
    const selected = h.claim(published.id);
    expect(selected.decision).toBe('granted');
    h.complete(published.id, selected.grant, now + 3);

    const duplicate = h.deploy(101, now + 4, { artifact, sha: published.sha });
    const claim = (sha: string) =>
      h.attempt(
        {
          op: 'claim',
          id: duplicate.id,
          workerId: 'ci',
          runId: 101,
          proof: { liveSha: sha, ancestors: [], coveredByLive: true },
        },
        now + 5
      );

    expect(claim(liveSha)).toMatchObject({
      ok: false,
      code: 'CONFLICT',
      message: 'Recorded live SHA changed; refresh ancestry',
    });
    expect(h.call({ op: 'get', id: duplicate.id }, now + 5).status).toBe(
      'queued'
    );
    expect(claim(published.sha)).toEqual({
      ok: true,
      value: { decision: 'superseded', supersededBy: published.id },
    });
    expect(h.call({ op: 'get', id: duplicate.id }, now + 5)).toMatchObject({
      status: 'superseded',
      failureReason: 'ALREADY_COVERED_BY_LIVE',
      attempt: null,
    });
    expect(h.call({ op: 'ready' }, now + 5)).toEqual({
      currentSha: published.sha,
      queuedShas: [],
    });
  });

  it('stops fallback when the failing publisher cannot confirm restoration', () => {
    const h = ready();
    const older = h.deploy(100, now, { artifact });
    const newer = h.deploy(101, now + 1, { artifact });
    const selected = h.claim(newer.id, [older.sha]);
    expect(h.complete(newer.id, selected.grant, now + 3, 'failed').status).toBe(
      'unknown'
    );
    expect(h.claim(older.id).decision).toBe('stopped');
  });

  it('durably stops on an unknown attempt and bounds the queue', () => {
    const h = ready();
    expect(() => h.deploy(1, now)).toThrow('sealed artifact digest');
    for (let run = 1; run <= QUALIFIED_QUEUE_LIMIT; run++)
      h.deploy(run, now, { artifact });
    expect(() =>
      h.deploy(QUALIFIED_QUEUE_LIMIT + 1, now, { artifact })
    ).toThrow('queue is full');
    const queue = h.call({ op: 'ready' }, now).queuedShas as string[];
    const newest = h.call({ op: 'snapshot' }, now).lanes[0].deployments[0];
    const selected = h.claim(newest.id, queue);
    expect(selected.decision).toBe('granted');
    const later = now + LIMITS.leaseMs + LIMITS.graceMs + 3;
    expect(h.call({ op: 'snapshot' }, later).meta.stopped).toBe(true);
    expect(h.call({ op: 'get', id: newest.id }, later).status).toBe('unknown');
    expect(() => h.deploy(99, later, { artifact })).toThrow('STOPPED');
  });

  it.each([
    [
      'missing proof',
      undefined,
      'INVALID_STATE',
      'ancestry and sealed artifact',
    ],
    [
      'diverged candidate without liveSha in ancestry',
      { liveSha, ancestors: ['e'.repeat(40)], coveredByLive: false },
      'CONFLICT',
      'does not descend from live production',
    ],
  ])('rejects claim with %s', (_label, proof, code, message) => {
    const h = ready();
    const candidate = h.deploy(100, now, { artifact });
    const result = h.attempt(
      {
        op: 'claim',
        id: candidate.id,
        workerId: 'ci',
        runId: 100,
        ...(proof ? { proof } : {}),
      },
      now + 1
    );
    expect(result).toMatchObject({ ok: false, code });
    if (!result.ok) expect(result.message).toContain(message);
    expect(h.call({ op: 'get', id: candidate.id }, now + 2).status).toBe(
      'queued'
    );
  });

  it.each([
    ['skipped', 'cancelled', 'terminal'],
    ['expired', 'cancelled', 'terminal'],
    ['safe-failed', 'failed', 'terminal'],
    ['succeeded', 'succeeded', 'terminal'],
    ['superseded', 'superseded', 'superseded'],
  ] as const)(
    'never picks or blocks on a %s entry',
    (scenario, expectedStatus, expectedDecision) => {
      const h = ready();
      const first = h.deploy(100, now, { artifact });
      let checkNow = now + 10;
      let expectedLive = liveSha;

      if (scenario === 'skipped') {
        h.call(
          { op: 'skip', id: first.id, runId: 100, reason: 'SKIP' },
          now + 1
        );
      } else if (scenario === 'expired') {
        checkNow = now + LIMITS.queueTtlMs + 1;
      } else if (scenario === 'safe-failed') {
        const { grant } = h.claim(first.id);
        h.call(
          {
            op: 'complete',
            id: first.id,
            runId: 100,
            input: {
              grant,
              outcome: 'failed',
              url: null,
              artifact: null,
              failureReason: 'PRECHECK_FAILED',
              failureSafe: true,
            },
          },
          now + 3
        );
      } else if (scenario === 'succeeded') {
        const { grant } = h.claim(first.id);
        h.complete(first.id, grant, now + 3);
        expectedLive = first.sha;
      } else if (scenario === 'superseded') {
        const winner = h.deploy(101, now + 1, { artifact });
        const { grant } = h.claim(winner.id, [first.sha]);
        h.complete(winner.id, grant, now + 3);
        expectedLive = winner.sha;
      }

      const fresh = h.deploy(200, checkNow, { artifact });
      expect(h.call({ op: 'ready' }, checkNow)).toEqual({
        currentSha: expectedLive === liveSha ? null : expectedLive,
        queuedShas: [fresh.sha],
      });

      const terminalClaim = h.call(
        {
          op: 'claim',
          id: first.id,
          workerId: 'ci',
          runId: 100,
          proof: {
            liveSha: expectedLive,
            ancestors: [expectedLive],
            coveredByLive: false,
          },
        },
        checkNow
      );
      expect(terminalClaim.decision).toBe(expectedDecision);
      if (expectedDecision === 'terminal')
        expect(terminalClaim.status).toBe(expectedStatus);

      const granted = h.call(
        {
          op: 'claim',
          id: fresh.id,
          workerId: 'ci',
          runId: 200,
          proof: {
            liveSha: expectedLive,
            ancestors: [expectedLive],
            coveredByLive: false,
          },
        },
        checkNow + 1
      );
      expect(granted.decision).toBe('granted');
    }
  );

  it('orders ready SHAs and blockedBy deterministically by queue sequence regardless of runId', () => {
    const h = ready();
    const first = h.deploy(500, now, { artifact });
    const second = h.deploy(100, now + 1, { artifact });
    const third = h.deploy(300, now + 2, { artifact });
    const fourth = h.deploy(200, now + 3, { artifact });

    expect(h.call({ op: 'ready' }, now + 4)).toEqual({
      currentSha: null,
      queuedShas: [first.sha, second.sha, third.sha, fourth.sha],
    });

    // Covering only the third entry still blocks on the earliest uncovered seq (first).
    expect(h.claim(fourth.id, [third.sha])).toMatchObject({
      decision: 'wait',
      blockedBy: first.id,
    });
    // Covering first and third blocks deterministically on the next uncovered seq (second).
    expect(h.claim(fourth.id, [first.sha, third.sha])).toMatchObject({
      decision: 'wait',
      blockedBy: second.id,
    });
    // Covering all three grants fourth and supersedes them only upon success.
    const granted = h.claim(fourth.id, [first.sha, second.sha, third.sha]);
    expect(granted.decision).toBe('granted');
    h.complete(fourth.id, granted.grant, now + 5);
    expect(h.call({ op: 'ready' }, now + 6)).toEqual({
      currentSha: fourth.sha,
      queuedShas: [],
    });
  });

  it('excludes queued markers from ready SHAs and grants duplicate-SHA candidates cleanly', () => {
    const h = ready();
    const staging = harness(store, 'staging', 'upskii');
    const staged = staging.deploy(10, now);
    staging.complete(staged.id, staging.claim(staged.id, now).grant, now + 1);
    const source = staging.call({ op: 'get', id: staged.id }, now + 1);
    h.call({ op: 'promotion', source, actor: 'operator' }, now + 2);

    const sharedSha = 'd'.repeat(40);
    const first = h.deploy(100, now + 3, { artifact, sha: sharedSha });
    const duplicate = h.deploy(101, now + 4, { artifact, sha: sharedSha });

    expect(h.call({ op: 'ready' }, now + 5).queuedShas).toEqual([
      sharedSha,
      sharedSha,
    ]);
    const granted = h.claim(duplicate.id);
    expect(granted.decision).toBe('granted');
    h.complete(duplicate.id, granted.grant, now + 6);
    expect(h.call({ op: 'get', id: first.id }, now + 7)).toMatchObject({
      status: 'superseded',
      supersededBy: duplicate.id,
    });
  });

  it.each([
    ['calendar', 'production'],
    ['upskii', 'staging'],
    ['upskii', 'preview'],
  ] as const)(
    'does not apply qualified-queue rules to %s:%s',
    (project, environment) => {
      const h = harness(store, environment, project);
      const first = h.deploy(100, now);
      const second = h.deploy(101, now + 1);
      expect(h.call({ op: 'get', id: first.id }, now + 2).status).toBe(
        'superseded'
      );
      expect(h.claim(second.id, now + 2).decision).toBe('granted');
      expect(
        h.attempt({ op: 'attach', id: second.id, runId: 101 }, now + 3)
      ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    }
  );
});
