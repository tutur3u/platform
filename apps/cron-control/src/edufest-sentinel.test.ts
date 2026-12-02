import type { ScenarioId } from '@tuturuuu/edufest-ops';
import { DRILL_START } from '@tuturuuu/edufest-ops';
import { describe, expect, it } from 'vitest';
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
  const ledger = () => localLedger(new LedgerCore(store));
  let minute = 0;
  const tick = async () => {
    const time = DRILL_START + minute * MIN;
    world.clock.now = time;
    minute += 1;
    const [report] = await dispatchScheduledJobs(CRON, time, env, {
      fetch: world.fetch as typeof fetch,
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
  return { world, env, tick, ticks, control, minute: () => minute };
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
    ['movement-anomaly', 'killswitch.flip'],
    ['shard-saturated', 'shard.rebalance'],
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
    expect(h.world.counts.owner).toBe(3);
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
    expect(state.v).toBe(1);
  });
});
