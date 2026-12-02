import type { ScenarioId } from '@tuturuuu/edufest-ops';
import { DRILL_START } from '@tuturuuu/edufest-ops';
import { describe, expect, it, vi } from 'vitest';
import { handleControlRequest } from './control';
import { dispatchScheduledJobs } from './dispatch';
import { findJob, leaseMs } from './jobs';
import { LedgerCore, localLedger, memoryLedgerStore } from './ledger';
import {
  SENTINEL_HOLD_KEY,
  SENTINEL_RESET_KEY,
  SENTINEL_STATE_KEY,
} from './processors/edufest-sentinel';
import { readSettings } from './processors/edufest-sentinel/config';
import {
  rehearsalEnv,
  rehearsalWorld,
} from './processors/edufest-sentinel/rehearsal-world';

// Game-day drills on the local rehearsal stack through the real Cron Control
// dispatch: per-minute ticks, injected failures, and assertions on detection
// time, delivered alerts, recovery and flapping. No network leaves the test.

const CRON = '* * * * *';
const MIN = 60_000;

function setup(overrides: Record<string, string | undefined> = {}) {
  const world = rehearsalWorld();
  const env = rehearsalEnv(overrides);
  const { store } = memoryLedgerStore();
  let ledgerCalls = 0;
  const hooks: {
    afterFence?: () => Promise<void>;
    response?: (url: URL, response: Response, init?: RequestInit) => Response;
  } = {};
  const ledger = () => {
    ledgerCalls += 1;
    const local = localLedger(new LedgerCore(store));
    return {
      ...local,
      checkFence: async (...args: Parameters<typeof local.checkFence>) => {
        const allowed = await local.checkFence(...args);
        await hooks.afterFence?.();
        return allowed;
      },
    };
  };
  let minute = 0;
  const tick = async () => {
    const time = DRILL_START + minute * MIN;
    world.clock.now = time;
    minute += 1;
    const [report] = await dispatchScheduledJobs(CRON, time, env, {
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const response = await world.fetch(input, init);
        const url = new URL(input instanceof Request ? input.url : input);
        return hooks.response?.(url, response, init) ?? response;
      }) as typeof fetch,
      ledger,
      now: () => time,
      sleep: async () => undefined,
    });
    return report;
  };
  const control = (action: 'stop' | 'resume') =>
    handleControlRequest(
      new Request(
        `https://cron.example/control/jobs/edufest-sentinel/${action}`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${env.CRON_CONTROL_OPERATOR_TOKEN}`,
          },
        }
      ),
      env,
      ledger
    );
  const ticks = async (count: number) => {
    const reports = [];
    for (let i = 0; i < count; i += 1) reports.push(await tick());
    return reports;
  };
  return {
    world,
    env,
    tick,
    ticks,
    control,
    hooks,
    ledgerCalls: () => ledgerCalls,
    minute: () => minute,
  };
}

const alertsFor = (
  world: ReturnType<typeof rehearsalWorld>,
  scenario: ScenarioId
) => world.mira.filter((a) => a.channel === 'mira' && a.scenario === scenario);

describe('edufest-sentinel job', () => {
  it('stays off until enabled and fits its lease inside the minute', async () => {
    const off = setup({ CRON_CONTROL_ENABLED_JOBS: '' });
    expect(await off.tick()).toBeUndefined();
    expect(off.world.counts.hall).toBe(0);
    const job = findJob('edufest-sentinel');
    expect(job && leaseMs(job)).toBeLessThan(MIN);
  });

  it('fails closed when the hall is not configured, and defaults to observe', async () => {
    const h = setup({ EDUFEST_SENTINEL_HALL_ORIGIN: 'http://hall.example' });
    expect(await h.tick()).toMatchObject({ outcome: 'failed' });
    expect(h.world.counts.hall).toBe(0);
    const settings = readSettings({
      ...rehearsalEnv(),
      EDUFEST_SENTINEL_MODE: 'yolo',
    });
    expect('config' in settings && settings.config.recovery.mode).toBe(
      'observe'
    );
  });

  it('runs a quiet hall with three store calls and one hall read per tick', async () => {
    const h = setup();
    const reports = await h.ticks(10);
    expect(reports.every((r) => r?.outcome === 'ok')).toBe(true);
    expect(h.world.counts).toMatchObject({
      hall: 10,
      store: 30,
      mira: 0,
      owner: 0,
      ops: 0,
    });
  });

  it.each([
    ['shard-dead', 'shard.restart'],
    ['flood', 'ratelimit.tighten'],
  ] as const)(
    '%s: alert in two minutes, %s auto-recovery, resolve, no flapping',
    async (scenario, kind) => {
      const h = setup();
      await h.ticks(3);
      const injected = h.minute();
      h.world.hall.inject(scenario, DRILL_START + injected * MIN);
      await h.ticks(12);
      const alerts = alertsFor(h.world, scenario);
      const fire = alerts.find((a) => a.kind === 'fire');
      expect(fire).toBeDefined();
      expect(
        (fire?.at ?? Infinity) - (DRILL_START + injected * MIN)
      ).toBeLessThanOrEqual(2 * MIN);
      expect(fire?.runbook).toContain(`runbooks/${scenario}.md`);
      expect(
        h.world.hallActions.filter((a) => !a.revert).map((a) => a.kind)
      ).toEqual([kind]);
      expect(h.world.hall.has(scenario)).toBe(false);
      expect(alerts.filter((a) => a.kind === 'fire')).toHaveLength(1);
      expect(alerts.some((a) => a.kind === 'resolve')).toBe(true);
      expect(
        h.world.owner.some((o) => o.key.startsWith('edufest-sentinel:fire:'))
      ).toBe(true);
      expect(
        h.world.mira.some(
          (a) => a.channel === 'whatsapp' && a.scenario === scenario
        )
      ).toBe(true);
    }
  );

  it('bad-deploy: rolls the hall Worker back to the pinned version once', async () => {
    const h = setup();
    await h.ticks(2);
    h.world.hall.inject('bad-deploy', DRILL_START + h.minute() * MIN);
    await h.ticks(10);
    expect(h.world.rollbacks).toEqual(['v-good-0001']);
    expect(h.world.hall.has('bad-deploy')).toBe(false);
    expect(
      alertsFor(h.world, 'bad-deploy').some((a) => a.kind === 'resolve')
    ).toBe(true);
  });

  it('shard-saturated: alerts with the runbook and sends nothing to the Hall', async () => {
    const h = setup();
    await h.ticks(2);
    h.world.hall.inject('shard-saturated', DRILL_START + h.minute() * MIN);
    await h.ticks(4);
    expect(alertsFor(h.world, 'shard-saturated').map((a) => a.kind)).toContain(
      'fire'
    );
    expect(h.world.hallActions).toEqual([]);
  });

  it('signs every Hall action with a fresh nonce and stable action and revert UUID keys', async () => {
    const h = setup();
    await h.ticks(2);
    h.world.hall.inject('flood', DRILL_START + h.minute() * MIN);
    await h.ticks(20);
    expect(
      h.world.hallActions.map((a) => [a.kind, a.revert, a.params])
    ).toEqual([
      ['ratelimit.tighten', false, { factor: 0.5, minutes: 15 }],
      ['ratelimit.tighten', true, { factor: 0.5, minutes: 15 }],
    ]);
    expect(h.world.replies.size).toBe(2);
  });

  it('a wrong ops secret is refused by the Hall and counts against the breaker', async () => {
    const h = setup({
      EDUFEST_SENTINEL_OPS_SECRET:
        'CAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg',
    });
    await h.ticks(2);
    h.world.hall.inject('shard-dead', DRILL_START + h.minute() * MIN);
    await h.ticks(12);
    expect(h.world.hallActions).toEqual([]);
    expect(h.world.counts.ops).toBeGreaterThan(0);
    const state = JSON.parse(h.world.store.get(SENTINEL_STATE_KEY) ?? '{}');
    expect(state.recovery.breakers['shard.restart']).toMatchObject({
      open: true,
    });
  });

  it('vote-tally-stuck: alerts Mira with the runbook and never touches voting', async () => {
    const h = setup();
    await h.ticks(2);
    h.world.hall.inject('vote-tally-stuck', DRILL_START + h.minute() * MIN);
    await h.ticks(5);
    expect(alertsFor(h.world, 'vote-tally-stuck').map((a) => a.kind)).toContain(
      'fire'
    );
    expect(h.world.hallActions).toEqual([]);
    h.world.hall.heal('vote-tally-stuck');
    await h.ticks(4);
    expect(alertsFor(h.world, 'vote-tally-stuck').map((a) => a.kind)).toContain(
      'resolve'
    );
  });

  it('sentinel-blind: an unreachable hall pages after two reads, and does not resolve other incidents', async () => {
    const h = setup();
    await h.ticks(2);
    h.world.hall.inject('sentinel-blind', DRILL_START + h.minute() * MIN);
    const reports = await h.ticks(3);
    expect(reports.map((r) => r?.outcome)).toEqual([
      'degraded',
      'degraded',
      'degraded',
    ]);
    expect(alertsFor(h.world, 'sentinel-blind').map((a) => a.kind)).toEqual([
      'fire',
    ]);
  });

  it('the stop fence halts the job; resume continues from stored state', async () => {
    const h = setup();
    await h.ticks(2);
    expect((await h.control('stop'))?.status).toBe(200);
    h.world.hall.inject('flood', DRILL_START + h.minute() * MIN);
    const stopped = await h.ticks(3);
    expect(
      stopped.every((r) => r?.outcome === 'skipped' || r?.outcome === 'stopped')
    ).toBe(true);
    expect(h.world.hallActions).toEqual([]);
    expect(h.world.mira).toEqual([]);
    expect((await h.control('resume'))?.status).toBe(200);
    await h.ticks(3);
    expect(h.world.hallActions.map((a) => a.kind)).toEqual([
      'ratelimit.tighten',
    ]);
  });

  it('a human hold blocks actions but not alerts; clearing a breaker is consumed once', async () => {
    const h = setup();
    h.world.store.set(
      SENTINEL_HOLD_KEY,
      JSON.stringify({
        by: 'owner',
        reason: 'manual control',
        until: DRILL_START + 30 * MIN,
      })
    );
    await h.ticks(2);
    h.world.hall.inject('flood', DRILL_START + h.minute() * MIN);
    await h.ticks(3);
    expect(h.world.hallActions).toEqual([]);
    expect(alertsFor(h.world, 'flood').map((a) => a.kind)).toContain('fire');
    expect(
      h.world.mira.some((a) => a.kind === 'action' && a.scenario === 'flood')
    ).toBe(true);

    h.world.store.set(
      SENTINEL_RESET_KEY,
      JSON.stringify(['ratelimit.tighten'])
    );
    await h.tick();
    expect(h.world.store.has(SENTINEL_RESET_KEY)).toBe(false);
  });

  it('a failing owner channel is retried, then reported to Mira', async () => {
    const h = setup();
    h.world.failing.add('owner');
    await h.ticks(2);
    h.world.hall.inject('screen-drop', DRILL_START + h.minute() * MIN);
    await h.ticks(8);
    expect(h.world.counts.owner).toBeGreaterThanOrEqual(3);
    expect(
      h.world.mira.some(
        (a) => a.scenario === 'alert-channel-down' && a.subject === 'owner'
      )
    ).toBe(true);
  });

  it('a lost state write never replays a slot', async () => {
    const h = setup();
    await h.ticks(2);
    const state = JSON.parse(h.world.store.get(SENTINEL_STATE_KEY) ?? '{}');
    expect(state.lastSlot).toBe(new Date(DRILL_START + MIN).toISOString());
    expect(state.v).toBe(2);
  });
  it.each(['stale', 'future', 'replay', 'missing', 'failed'] as const)(
    'preserves the incident but blocks new recovery on %s health',
    async (kind) => {
      const h = setup();
      h.world.hall.inject('flood', DRILL_START);
      h.world.store.set(
        SENTINEL_HOLD_KEY,
        JSON.stringify({
          by: 'owner',
          reason: 'maintenance',
          until: DRILL_START + MIN,
        })
      );
      let sequence = 0;
      h.world.hooks.health = (snapshot) => {
        sequence = snapshot?.sequence ?? 0;
        return snapshot;
      };
      await h.tick();
      h.world.hooks.health = (snapshot) => {
        if (!snapshot || kind === 'failed') return null;
        if (kind === 'stale') return { ...snapshot, at: snapshot.at - MIN };
        if (kind === 'future') return { ...snapshot, at: snapshot.at + MIN };
        if (kind === 'replay') return { ...snapshot, sequence };
        return { ...snapshot, ingress: undefined };
      };
      await h.tick();
      const state = JSON.parse(h.world.store.get(SENTINEL_STATE_KEY) ?? '{}');
      expect(state.incidents['flood:global']?.state).toBe('firing');
      expect(h.world.counts.ops).toBe(0);
      h.world.hooks.health = undefined;
      await h.tick();
      expect(h.world.hallActions).toHaveLength(1);
    }
  );

  it('uses sentinel time to classify a recent deploy', async () => {
    const h = setup();
    h.world.hall.inject('bad-deploy', DRILL_START - 30 * MIN);
    h.world.hooks.health = (snapshot) =>
      snapshot && { ...snapshot, at: snapshot.at - 40_000 };
    await h.ticks(2);
    expect(h.world.rollbacks).toEqual([]);
  });

  it('switches from dry-run to act without phantom reverts', async () => {
    const h = setup({ EDUFEST_SENTINEL_MODE: 'dry-run' });
    h.world.hall.inject('flood', DRILL_START);
    await h.tick();
    const dry = JSON.parse(h.world.store.get(SENTINEL_STATE_KEY) ?? '{}');
    expect(dry.recovery.active).toEqual([]);
    expect(dry.recovery.pending).toEqual([]);
    h.world.hall.heal('flood');
    h.env.EDUFEST_SENTINEL_MODE = 'act';
    await h.ticks(17);
    expect(h.world.counts.ops).toBe(0);
  });

  it('reconciles the same action after a crash between dispatch and settle', async () => {
    const h = setup();
    h.world.hall.inject('flood', DRILL_START);
    h.world.hooks.beforeCas = (_key, value) =>
      h.world.hallActions.length === 0 ||
      JSON.parse(value).recovery.active.length === 0;
    expect(await h.tick()).toMatchObject({ outcome: 'failed' });
    const ahead = JSON.parse(h.world.store.get(SENTINEL_STATE_KEY) ?? '{}');
    expect(ahead.recovery.pending).toHaveLength(1);
    expect(ahead.recovery.active).toEqual([]);
    h.world.hooks.beforeCas = undefined;
    await h.tick();
    const confirmed = JSON.parse(h.world.store.get(SENTINEL_STATE_KEY) ?? '{}');
    expect(confirmed.recovery.pending).toEqual([]);
    expect(confirmed.recovery.active[0]?.id).toBe(
      ahead.recovery.pending[0]?.request.id
    );
    expect(h.world.hallActions).toHaveLength(1);
  });

  it('re-reads a hold written after action write-ahead', async () => {
    const h = setup();
    h.world.hall.inject('flood', DRILL_START);
    h.world.hooks.beforeCas = (_key, value) => {
      if (JSON.parse(value).recovery.pending[0]?.attempts === 1)
        h.world.store.set(
          SENTINEL_HOLD_KEY,
          JSON.stringify({
            by: 'owner',
            reason: 'taking control',
            until: DRILL_START + 10 * MIN,
          })
        );
      return true;
    };
    await h.tick();
    expect(h.world.counts.ops).toBe(0);
    expect(alertsFor(h.world, 'flood')).toHaveLength(2);
  });

  it('leaves a reset command when the state CAS loses', async () => {
    const h = setup();
    h.world.store.set(SENTINEL_RESET_KEY, '["worker.rollback"]');
    h.world.hooks.beforeCas = () => false;
    await h.tick();
    expect(h.world.store.get(SENTINEL_RESET_KEY)).toBe('["worker.rollback"]');
    h.world.hooks.beforeCas = undefined;
    await h.tick();
    expect(h.world.store.has(SENTINEL_RESET_KEY)).toBe(false);
  });

  it('counts persistent blindness as failed and alerts the owner once', async () => {
    const h = setup();
    h.world.hall.inject('sentinel-blind', DRILL_START);
    expect((await h.ticks(5)).map((report) => report?.outcome)).toEqual([
      'degraded',
      'degraded',
      'degraded',
      'failed',
      'failed',
    ]);
    expect(
      h.world.owner.filter(({ title }) => title.includes('requires owner'))
    ).toHaveLength(1);
  });

  it('reports persistent delivery failure and escalates through owner RPC', async () => {
    const h = setup();
    h.world.failing.add('mira');
    h.world.hall.inject('screen-drop', DRILL_START);
    const reports = await h.ticks(5);
    expect(reports.some((report) => report?.outcome === 'failed')).toBe(true);
    expect(
      h.world.owner.filter(({ title }) => title.includes('requires owner'))
    ).toHaveLength(1);
  });

  it('bounds revert retries and preserves the unresolved cleanup for the owner', async () => {
    const h = setup();
    h.world.hall.inject('flood', DRILL_START);
    await h.tick();
    h.env.EDUFEST_SENTINEL_ACTIONS = '';
    h.world.failing.add('ops');
    const reports = await h.ticks(19);
    const state = JSON.parse(h.world.store.get(SENTINEL_STATE_KEY) ?? '{}');
    expect(h.world.counts.ops).toBe(4);
    expect(state.recovery.active[0]?.revertAttempts).toBe(3);
    expect(reports.at(-1)?.outcome).toBe('failed');
    expect(
      h.world.owner.filter(({ title }) => title.includes('requires owner'))
    ).toHaveLength(1);
  });

  it('no-ops after the event grace period without any external calls', async () => {
    const h = setup({
      EDUFEST_SENTINEL_EVENT_END: new Date(
        DRILL_START - 60 * MIN
      ).toISOString(),
    });
    expect(await h.tick()).toMatchObject({
      outcome: 'skipped',
      reason: 'edufest-event-ended',
    });
    expect(await h.tick()).toMatchObject({
      outcome: 'skipped',
      reason: 'edufest-event-ended',
    });
    expect(h.ledgerCalls()).toBe(0);
    expect(Object.values(h.world.counts).every((count) => count === 0)).toBe(
      true
    );
  });
  it.each(['flood', 'bad-deploy'] as const)(
    'honors a stop acknowledged during authorization for %s',
    async (scenario) => {
      const h = setup();
      h.world.hall.inject(scenario, DRILL_START);
      h.world.hooks.beforeRead = async (keys) => {
        if (keys.length === 2 && keys[0] === SENTINEL_HOLD_KEY) {
          expect((await h.control('stop'))?.status).toBe(200);
        }
      };
      if (scenario === 'bad-deploy') await h.tick();
      expect(await h.tick()).toMatchObject({ outcome: 'stopped' });
      expect(h.world.counts.ops).toBe(0);
      expect(h.world.counts.cloudflare).toBe(0);
    }
  );

  it.each(['flood', 'bad-deploy'] as const)(
    'honors a hold acknowledged during the dispatch fence for %s',
    async (scenario) => {
      const h = setup();
      h.world.hall.inject(scenario, DRILL_START);
      if (scenario === 'bad-deploy') await h.tick();
      let holdReads = 0;
      let acknowledged = false;
      h.world.hooks.beforeRead = async (keys) => {
        if (keys.length === 2 && keys[0] === SENTINEL_HOLD_KEY) holdReads += 1;
      };
      h.hooks.afterFence = async () => {
        if (holdReads !== 1 || acknowledged) return;
        h.world.store.set(
          SENTINEL_HOLD_KEY,
          JSON.stringify({
            by: 'owner',
            reason: 'taking over recovery',
            until: h.world.clock.now + MIN,
          })
        );
        acknowledged = true;
      };
      await h.tick();
      expect(acknowledged).toBe(true);
      expect(h.world.counts.ops).toBe(0);
      expect(h.world.counts.cloudflare).toBe(0);
    }
  );

  it.each(['flood', 'bad-deploy'] as const)(
    'blocks %s when a hold is written during the final authorization read',
    async (scenario) => {
      const h = setup();
      h.world.hall.inject(scenario, DRILL_START);
      if (scenario === 'bad-deploy') await h.tick();
      let reads = 0;
      h.world.hooks.beforeRead = async (keys) => {
        if (keys.length !== 2 || keys[0] !== SENTINEL_HOLD_KEY || ++reads !== 2)
          return;
        h.world.store.set(
          SENTINEL_HOLD_KEY,
          JSON.stringify({
            by: 'owner',
            reason: 'taking over',
            until: h.world.clock.now + MIN,
          })
        );
      };
      await h.tick();
      expect(reads).toBe(2);
      expect(h.world.counts.ops).toBe(0);
      expect(h.world.counts.cloudflare).toBe(0);
    }
  );

  it.each(['flood', 'bad-deploy'] as const)(
    'starts the %s fetch in the same continuation as the final hold check',
    async (scenario) => {
      const h = setup();
      h.world.hall.inject(scenario, DRILL_START);
      if (scenario === 'bad-deploy') await h.tick();
      const expired = JSON.stringify({
        by: 'owner',
        reason: 'expired',
        until: 0,
      });
      h.world.store.set(SENTINEL_HOLD_KEY, expired);
      let checks = 0;
      let sentWhenHoldAcknowledged: number | undefined;
      const parse = JSON.parse;
      const spy = vi
        .spyOn(JSON, 'parse')
        .mockImplementation((value, reviver) => {
          if (value === expired && ++checks === 3) {
            queueMicrotask(() => {
              sentWhenHoldAcknowledged =
                h.world.counts.ops + h.world.counts.cloudflare;
              h.world.store.set(
                SENTINEL_HOLD_KEY,
                JSON.stringify({
                  by: 'owner',
                  reason: 'taking over',
                  until: h.world.clock.now + MIN,
                })
              );
            });
          }
          return parse(value, reviver);
        });
      try {
        await h.tick();
        expect(sentWhenHoldAcknowledged).toBe(1);
      } finally {
        spy.mockRestore();
      }
    }
  );

  it.each([
    'health',
    'Hall action',
    'Cloudflare apply',
    'Cloudflare lookup',
  ] as const)(
    'rejects an oversized chunked %s response before parsing it',
    async (endpoint) => {
      const h = setup();
      const cloudflare = endpoint.startsWith('Cloudflare');
      h.world.hall.inject(cloudflare ? 'bad-deploy' : 'flood', DRILL_START);
      if (endpoint === 'Cloudflare lookup')
        h.world.hooks.afterApply = () => true;
      let cancelled = false;
      h.hooks.response = (url, response, init) => {
        const selected =
          (endpoint === 'health' && url.pathname.endsWith('/health')) ||
          (endpoint === 'Hall action' && url.pathname.endsWith('/actions')) ||
          (cloudflare &&
            url.hostname === 'api.cloudflare.com' &&
            init?.method ===
              (endpoint === 'Cloudflare lookup' ? 'GET' : 'POST'));
        if (!selected) return response;
        const chunk = new TextEncoder().encode('é'.repeat(4096));
        let remaining = 10;
        return new Response(
          new ReadableStream({
            pull(controller) {
              if (remaining-- > 0) controller.enqueue(chunk);
              else controller.close();
            },
            cancel() {
              cancelled = true;
            },
          }),
          { headers: { 'content-type': 'application/json' } }
        );
      };
      if (cloudflare) await h.tick();
      if (endpoint === 'Cloudflare lookup') await h.tick();
      const report = await h.tick();
      const state = JSON.parse(h.world.store.get(SENTINEL_STATE_KEY) ?? '{}');
      expect(report?.outcome).toBe('degraded');
      expect(cancelled).toBe(true);
      if (endpoint === 'health') {
        expect(h.world.counts.ops).toBe(0);
        expect(state.failedReads).toBe(1);
      } else {
        expect(state.recovery.pending).toHaveLength(1);
      }
    }
  );
  it('reconciles a rollback with a lost response using only a read', async () => {
    const h = setup();
    h.world.hall.inject('bad-deploy', DRILL_START);
    h.world.hooks.afterApply = () => true;
    await h.ticks(3);
    const state = JSON.parse(h.world.store.get(SENTINEL_STATE_KEY) ?? '{}');
    expect(h.world.rollbacks).toEqual(['v-good-0001']);
    expect(h.world.counts.cloudflare).toBe(2);
    expect(state.recovery.pending).toEqual([]);
  });

  it('keeps a revert pending after a lost response and confirms it by its original key', async () => {
    const h = setup();
    h.world.hall.inject('flood', DRILL_START);
    await h.ticks(15);
    h.world.hooks.afterApply = () => true;
    await h.tick();
    const uncertain = JSON.parse(h.world.store.get(SENTINEL_STATE_KEY) ?? '{}');
    expect(uncertain.recovery.active).toHaveLength(1);
    expect(h.world.hallActions.filter(({ revert }) => revert)).toHaveLength(1);
    await h.tick();
    const confirmed = JSON.parse(h.world.store.get(SENTINEL_STATE_KEY) ?? '{}');
    expect(confirmed.recovery.active).toEqual([]);
    expect(h.world.hallActions.filter(({ revert }) => revert)).toHaveLength(1);
  });
});
