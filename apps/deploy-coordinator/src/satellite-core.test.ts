import { describe, expect, it } from 'vitest';
import { LIMITS } from './core';
import { harness, STORES } from './test-support';

const T0 = Date.UTC(2026, 10, 20, 12);

describe.each(STORES)('satellite recovery holds (%s store)', (_, store) => {
  it('keeps the lane stopped after an uncertain result', () => {
    const h = harness(store, 'production', 'chat');
    const deployment = h.deploy(100, T0);
    const grant = h.claim(deployment.id, T0 + 1).grant;
    expect(h.complete(deployment.id, grant, T0 + 2, 'failed')).toMatchObject({
      status: 'unknown',
      failureReason: 'PUBLISH_OUTCOME_UNKNOWN',
    });
    expect(h.call({ op: 'status' }, T0 + 3)).toMatchObject({ stopped: true });
    expect(h.complete(deployment.id, grant, T0 + 4, 'succeeded').status).toBe(
      'unknown'
    );
    expect(() => h.call({ op: 'resume' }, T0 + 4)).toThrow(
      /Resolve the unknown deployment/
    );
    h.call(
      {
        op: 'resolve',
        id: deployment.id,
        outcome: 'failed',
        actor: 'operator',
        url: 'https://example.com/provider-readback',
        proof: {
          providerDeploymentId: '10000000-0000-4000-8000-000000000000',
          versionId: '20000000-0000-4000-8000-000000000000',
        },
      },
      T0 + 5
    );
    expect(h.call({ op: 'resume' }, T0 + 6)).toMatchObject({ stopped: false });
  });

  it('keeps the lane stopped when the publishing lease expires', () => {
    const h = harness(store, 'production', 'chat');
    const deployment = h.deploy(100, T0);
    h.claim(deployment.id, T0 + 1);
    const now = T0 + LIMITS.leaseMs + LIMITS.graceMs + 2;
    expect(h.call({ op: 'status' }, now)).toMatchObject({ stopped: true });
  });
});

it('acknowledges the exact persisted satellite write once', () => {
  const h = harness(STORES[0][1], 'production', 'chat');
  const deployment = h.deploy(100, T0);
  const grant = h.claim(deployment.id, T0 + 1).grant;
  const intent = {
    operation: 'upload' as const,
    requestId: '30000000-0000-4000-8000-000000000000',
    baselineVersion: '20000000-0000-4000-8000-000000000000',
    expectedDeployment: '10000000-0000-4000-8000-000000000000',
  };
  const check = {
    op: 'check' as const,
    id: deployment.id,
    grant,
    runId: null,
    intent,
  };
  expect(h.call(check, T0 + 2)).toMatchObject({
    pendingWriteId: intent.requestId,
  });
  expect(h.call({ op: 'get', id: deployment.id }, T0 + 3)).toMatchObject({
    satelliteWrites: [intent],
  });
  expect(() => h.call(check, T0 + 4)).toThrow(/already reserved/);
});
