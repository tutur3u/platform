import { describe, expect, it } from 'vitest';
import type { Incident } from './incidents';
import {
  beginAction,
  DEFAULT_RECOVERY_POLICY,
  EMPTY_RECOVERY,
  planRecovery,
  type RecoveryPolicy,
  type RecoveryState,
  recordActionResults,
  resetBreaker,
} from './recovery';
import type { ScenarioId } from './scenarios';

const NOW = 1_800_000_000_000;
const MIN = 60_000;

const ACT: RecoveryPolicy = {
  ...DEFAULT_RECOVERY_POLICY,
  mode: 'act',
  enabled: [
    'shard.restart',
    'ratelimit.tighten',
    'killswitch.flip',
    'worker.rollback',
  ],
  rollbackVersionId: 'v-good',
};

function incident(
  scenario: ScenarioId,
  overrides: Partial<Incident> = {}
): Record<string, Incident> {
  const subject = overrides.subject ?? 'global';
  const key = `${scenario}:${subject}`;
  return {
    [key]: {
      key,
      scenario,
      subject,
      state: 'firing',
      severity: 'critical',
      announced: 'critical',
      openedAt: NOW,
      firedAt: NOW,
      breachTicks: 3,
      cleanTicks: 0,
      value: 1,
      threshold: 1,
      ...overrides,
    },
  };
}

function confirm(plan: ReturnType<typeof planRecovery>, now = NOW) {
  return recordActionResults(
    plan.requests.reduce(beginAction, plan.state),
    plan.requests.map((request) => ({ request, ok: true })),
    now,
    ACT
  );
}

describe('planRecovery', () => {
  it('does nothing in observe mode but audits the skip once', () => {
    const first = planRecovery(EMPTY_RECOVERY, incident('flood'), null, NOW);
    expect(first.requests).toEqual([]);
    expect(first.state.audit.map((a) => a.reason)).toEqual(['observe-mode']);
    const again = planRecovery(first.state, incident('flood'), null, NOW + MIN);
    expect(again.state.audit).toHaveLength(1);
  });

  it('plans without executing in dry-run mode', () => {
    const result = planRecovery(EMPTY_RECOVERY, incident('flood'), null, NOW, {
      ...ACT,
      mode: 'dry-run',
    });
    expect(result.requests).toEqual([]);
    expect(result.state.audit.map((a) => a.decision)).toEqual(['dry-run']);
    expect(result.notices[0]?.title).toMatch(/^Would run/);
  });

  it('runs the mapped action with parameters', () => {
    const shard = planRecovery(
      EMPTY_RECOVERY,
      incident('shard-dead', { subject: 's2' }),
      null,
      NOW,
      ACT
    );
    expect(shard.requests.map((r) => [r.kind, r.params])).toEqual([
      ['shard.restart', { shard: 's2' }],
    ]);
    const ks = planRecovery(
      EMPTY_RECOVERY,
      incident('movement-anomaly'),
      null,
      NOW,
      ACT
    );
    expect(ks.requests).toEqual([]);
    const limit = planRecovery(
      EMPTY_RECOVERY,
      incident('flood'),
      null,
      NOW,
      ACT
    );
    expect(limit.requests[0]?.params).toEqual({ factor: 0.5, minutes: 15 });
  });

  it('never acts on warn, pending or runbook-only incidents', () => {
    for (const incidents of [
      incident('flood', { severity: 'warn' }),
      incident('flood', { state: 'pending' }),
      incident('vote-tally-stuck'),
      incident('mass-disconnect'),
    ])
      expect(
        planRecovery(EMPTY_RECOVERY, incidents, null, NOW, ACT).requests
      ).toEqual([]);
  });

  it('respects the human hold and the enable list', () => {
    const hold = {
      by: 'owner',
      reason: 'manual control',
      until: NOW + 10 * MIN,
    };
    const held = planRecovery(
      EMPTY_RECOVERY,
      incident('flood'),
      hold,
      NOW,
      ACT
    );
    expect(held.requests).toEqual([]);
    expect(held.state.audit[0]?.reason).toBe('human-hold');
    const expired = planRecovery(
      EMPTY_RECOVERY,
      incident('flood'),
      { ...hold, until: NOW - 1 },
      NOW,
      ACT
    );
    expect(expired.requests).toHaveLength(1);
    const disabled = planRecovery(
      EMPTY_RECOVERY,
      incident('flood'),
      null,
      NOW,
      { ...ACT, enabled: [] }
    );
    expect(disabled.state.audit[0]?.reason).toBe('disabled');
  });

  it('limits actions per window and waits out the cooldown', () => {
    let state: RecoveryState = EMPTY_RECOVERY;
    const kinds: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const subject = `s${i}`;
      const result = planRecovery(
        state,
        incident('shard-dead', { subject }),
        null,
        NOW + i * MIN,
        ACT
      );
      kinds.push(...result.requests.map((r) => r.subject));
      state = confirm(result, NOW + i * MIN);
    }
    expect(kinds).toEqual(['s0', 's1', 's2']);
    expect(state.audit.filter((a) => a.reason === 'limit')).toHaveLength(3);
  });

  it('rolls back only with a target and a sustained breach', () => {
    const noTarget = planRecovery(
      EMPTY_RECOVERY,
      incident('bad-deploy'),
      null,
      NOW,
      { ...ACT, rollbackVersionId: null }
    );
    expect(noTarget.state.audit[0]?.reason).toBe('no-rollback-target');
    const early = planRecovery(
      EMPTY_RECOVERY,
      incident('bad-deploy', { breachTicks: 1 }),
      null,
      NOW,
      ACT
    );
    expect(early.requests).toEqual([]);
    const ok = planRecovery(
      EMPTY_RECOVERY,
      incident('bad-deploy'),
      null,
      NOW,
      ACT
    );
    expect(ok.requests[0]?.params).toEqual({ versionId: 'v-good' });
    const second = planRecovery(
      confirm(ok),
      incident('bad-deploy', { subject: 'other' }),
      null,
      NOW + 10 * MIN,
      ACT
    );
    expect(second.requests).toEqual([]);
  });

  it('opens the breaker after ineffective actions and resets on demand', () => {
    let state: RecoveryState = EMPTY_RECOVERY;
    let notices: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      const result = planRecovery(
        state,
        incident('shard-dead', { subject: 's1' }),
        null,
        NOW + i * MIN,
        ACT
      );
      state = confirm(result, NOW + i * MIN);
      notices = notices.concat(result.notices.map((n) => n.kind));
    }
    expect(state.breakers['shard.restart']).toEqual({
      failures: 2,
      open: true,
    });
    expect(notices.filter((k) => k === 'breaker')).toHaveLength(1);
    expect(state.audit.some((a) => a.reason === 'breaker-open')).toBe(true);
    expect(
      resetBreaker(state, 'shard.restart').breakers['shard.restart']
    ).toEqual({ failures: 0, open: false });
  });

  it('counts a failed execution against the breaker', () => {
    const planned = planRecovery(
      EMPTY_RECOVERY,
      incident('flood'),
      null,
      NOW,
      ACT
    );
    const request = planned.requests[0];
    if (!request) throw new Error('expected a request');
    const state = recordActionResults(
      planned.state,
      [{ request, ok: false }],
      NOW,
      ACT
    );
    expect(state.breakers['ratelimit.tighten']?.failures).toBe(1);
    expect(state.active).toEqual([]);
    expect(state.audit.at(-1)?.decision).toBe('failed');
  });

  it('reverts a temporary action after its TTL once resolved, and at the hard limit otherwise', () => {
    const planned = planRecovery(
      EMPTY_RECOVERY,
      incident('flood'),
      null,
      NOW,
      ACT
    );
    const afterTtl = planRecovery(
      confirm(planned),
      {},
      null,
      NOW + ACT.ttlMs,
      ACT
    );
    expect(afterTtl.requests.map((r) => r.revert)).toEqual([true]);

    let state = confirm(planned);
    const reverts: number[] = [];
    for (let t = MIN; t <= ACT.maxHoldMs + MIN; t += MIN) {
      const result = planRecovery(
        state,
        incident('flood', { severity: 'warn' }),
        null,
        NOW + t,
        ACT
      );
      state = confirm(result, NOW + t);
      if (result.requests.some((r) => r.revert)) reverts.push(t);
    }
    expect(reverts).toEqual([ACT.maxHoldMs]);
  });

  it('holds reverts while a human hold is active', () => {
    const planned = planRecovery(
      EMPTY_RECOVERY,
      incident('flood'),
      null,
      NOW,
      ACT
    );
    const hold = { by: 'mira', reason: 'investigating', until: NOW + 60 * MIN };
    const held = planRecovery(confirm(planned), {}, hold, NOW + ACT.ttlMs, ACT);
    expect(held.requests).toEqual([]);
    expect(held.state.active).toHaveLength(1);
  });
  it('does not count an action cut by the stop fence against the breaker', () => {
    const planned = planRecovery(
      EMPTY_RECOVERY,
      incident('flood'),
      null,
      NOW,
      ACT
    );
    const request = planned.requests[0];
    if (!request) throw new Error('expected a request');
    const state = recordActionResults(
      planned.state,
      [{ request, ok: false, skipped: true }],
      NOW,
      ACT
    );
    expect(state.breakers['ratelimit.tighten']).toBeUndefined();
    expect(state.active).toEqual([]);
    expect(state.audit.at(-1)).toMatchObject({
      decision: 'planned',
    });
  });

  it('retries a failed revert on the next tick', () => {
    const planned = planRecovery(
      EMPTY_RECOVERY,
      incident('flood'),
      null,
      NOW,
      ACT
    );
    const revert = planRecovery(
      confirm(planned),
      {},
      null,
      NOW + ACT.ttlMs,
      ACT
    );
    const request = revert.requests[0];
    if (!request?.revert) throw new Error('expected a revert');
    const failed = recordActionResults(
      beginAction(revert.state, request),
      [{ request, ok: false }],
      NOW + ACT.ttlMs,
      ACT
    );
    const retry = planRecovery(failed, {}, null, NOW + ACT.ttlMs + MIN, ACT);
    expect(retry.requests[0]?.id).toBe(request.id);
    expect(retry.state.active).toHaveLength(1);
    expect(retry.requests.map((r) => [r.kind, r.revert])).toEqual([
      ['ratelimit.tighten', true],
    ]);
  });
});
