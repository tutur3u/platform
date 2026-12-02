import { describe, expect, it } from 'vitest';
import { DEFAULT_RECOVERY_POLICY } from './recovery';
import { SCENARIO_IDS, SCENARIOS, type ScenarioId } from './scenarios';
import {
  DEFAULT_SENTINEL_CONFIG,
  INITIAL_SENTINEL_STATE,
  type SentinelConfig,
  tick,
} from './sentinel';
import { DRILL_START, runDrill, SimulatedHall } from './drill';

/**
 * Game-day drills on the simulated rehearsal hall, one virtual minute per
 * sentinel tick. Targets: detection within X = 2 minutes of injection (one
 * extra minute for warn-level signals), Mira alerted in the same tick,
 * recovery within Y = 10 minutes, and exactly one fire per incident.
 */
const MIN = 60_000;
const DETECT_MS = 2 * MIN;
const RECOVER_MS = 10 * MIN;

const ACT: SentinelConfig = {
  ...DEFAULT_SENTINEL_CONFIG,
  recovery: {
    ...DEFAULT_RECOVERY_POLICY,
    mode: 'act',
    enabled: [
      'shard.restart',
      'shard.rebalance',
      'ratelimit.tighten',
      'killswitch.flip',
      'worker.rollback',
    ],
    rollbackVersionId: 'v-good',
  },
};

const AUTO = SCENARIO_IDS.filter((id) => SCENARIOS[id].action !== null);
const MANUAL = SCENARIO_IDS.filter(
  (id) => SCENARIOS[id].action === null && id !== 'alert-channel-down'
);

describe('game-day drills', () => {
  it('stays quiet on a healthy hall for an hour', () => {
    const hall = new SimulatedHall();
    let state = INITIAL_SENTINEL_STATE;
    let deliveries = 0;
    for (let i = 0; i < 60; i += 1) {
      const now = DRILL_START + i * MIN;
      const result = tick(
        state,
        hall.snapshot(now),
        now,
        `q${i}`,
        { hold: null },
        ACT
      );
      deliveries += result.deliveries.length;
      state = result.state;
    }
    expect(deliveries).toBe(0);
  });

  it.each(AUTO)(
    '%s: detected, alerted and auto-recovered without flapping',
    (scenario: ScenarioId) => {
      const report = runDrill({ scenario, config: ACT });
      expect(report.detectedAfterMs).not.toBeNull();
      expect(report.detectedAfterMs).toBeLessThanOrEqual(DETECT_MS);
      expect(report.alertedAfterMs).toBe(report.detectedAfterMs);
      expect(
        report.actions.filter((a) => !a.revert).map((a) => a.kind)
      ).toEqual([SCENARIOS[scenario].action]);
      expect(report.recoveredAfterMs).toBeLessThanOrEqual(RECOVER_MS);
      if (scenario === 'transcribe-quota') {
        // The burn stops; the spent quota stays near the cap, so the incident
        // stays open at warn until Mira raises the quota (runbook step).
        const open = Object.values(report.state.incidents).find(
          (x) => x.scenario === scenario
        );
        expect(open?.severity).toBe('warn');
      } else {
        expect(report.resolvedAfterMs).not.toBeNull();
      }
      expect(report.fires).toBe(1);
      expect(
        report.state.recovery.audit.some((a) => a.decision === 'executed')
      ).toBe(true);
      // The owner hears about the critical incident too.
      expect(
        report.deliveries.some(
          (d) => d.sink === 'owner' && d.message.scenario === scenario
        )
      ).toBe(true);
    }
  );

  it.each(MANUAL)(
    '%s: detected, alerted with a runbook and fixed by Mira',
    (scenario: ScenarioId) => {
      const report = runDrill({
        scenario,
        config: ACT,
        manualFixAfterTicks: 3,
      });
      expect(report.detectedAfterMs).not.toBeNull();
      expect(report.detectedAfterMs).toBeLessThanOrEqual(DETECT_MS + MIN);
      expect(report.alertedAfterMs).toBe(report.detectedAfterMs);
      const alert = report.deliveries.find(
        (d) => d.sink === 'mira' && d.message.scenario === scenario
      );
      expect(alert?.message.runbook).toBe(
        `plugins/tuturuuu/skills/tuturuuu-edufest-oncall/runbooks/${scenario}.md`
      );
      expect(report.actions).toEqual([]);
      expect(report.recoveredAfterMs).toBeLessThanOrEqual(RECOVER_MS);
      expect(report.resolvedAfterMs).not.toBeNull();
      expect(report.fires).toBe(1);
    }
  );

  it('alert-channel-down: a failing owner channel reaches Mira', () => {
    const report = runDrill({
      scenario: 'alert-channel-down',
      config: ACT,
      failingSinks: ['owner'],
    });
    expect(report.detectedAfterMs).toBeLessThanOrEqual(4 * MIN);
    const notice = report.deliveries.find(
      (d) => d.sink === 'mira' && d.message.scenario === 'alert-channel-down'
    );
    expect(notice?.message.subject).toBe('owner');
  });

  it('a stubborn fault opens the breaker and hands over to Mira', () => {
    const report = runDrill({
      scenario: 'shard-dead',
      config: ACT,
      stubborn: true,
      ticks: 30,
    });
    expect(report.actions.filter((a) => !a.revert)).toHaveLength(2);
    expect(report.state.recovery.breakers['shard.restart']?.open).toBe(true);
    expect(
      report.deliveries.some(
        (d) => d.sink === 'mira' && d.message.kind === 'breaker'
      )
    ).toBe(true);
    expect(report.fires).toBe(1);
  });

  it('observe mode alerts but never acts', () => {
    const report = runDrill({
      scenario: 'flood',
      config: DEFAULT_SENTINEL_CONFIG,
      manualFixAfterTicks: 2,
    });
    expect(report.actions).toEqual([]);
    expect(report.alertedAfterMs).toBeLessThanOrEqual(DETECT_MS);
    expect(report.state.recovery.audit.map((a) => a.reason)).toEqual([
      'observe-mode',
    ]);
  });

  it('a human hold blocks automatic actions', () => {
    const hold = {
      by: 'owner',
      reason: 'drill',
      until: DRILL_START + 120 * MIN,
    };
    const report = runDrill({
      scenario: 'flood',
      config: ACT,
      controls: { hold },
      manualFixAfterTicks: 2,
    });
    expect(report.actions).toEqual([]);
    expect(report.state.recovery.audit.map((a) => a.reason)).toContain(
      'human-hold'
    );
  });

  it('a temporary kill switch reverts after its TTL', () => {
    const report = runDrill({
      scenario: 'movement-anomaly',
      config: ACT,
      ticks: 25,
    });
    const reverts = report.actions.filter((a) => a.revert);
    expect(reverts.map((a) => a.params.switch)).toEqual(['teleport']);
  });

  it('a replayed slot is a no-op', () => {
    const hall = new SimulatedHall();
    const first = tick(
      INITIAL_SENTINEL_STATE,
      hall.snapshot(DRILL_START),
      DRILL_START,
      'same',
      { hold: null },
      ACT
    );
    const replay = tick(
      first.state,
      hall.snapshot(DRILL_START),
      DRILL_START,
      'same',
      { hold: null },
      ACT
    );
    expect(replay.applied).toBe(false);
    expect(replay.state).toBe(first.state);
  });
});
