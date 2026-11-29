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
});
