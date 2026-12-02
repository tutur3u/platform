import { describe, expect, it } from 'vitest';
import {
  type AlertMessage,
  DEFAULT_ROUTER_POLICY,
  EMPTY_ROUTER,
  type RouterState,
  recordDelivery,
  route,
} from './alerts';
import { type Incident, updateIncidents } from './incidents';
import type { Finding } from './detector';

const NOW = 1_800_000_000_000;

function message(
  id: string,
  level: AlertMessage['level'],
  kind: AlertMessage['kind'] = 'fire'
): AlertMessage {
  return { id, kind, level, title: id, body: '', at: NOW };
}

function settleAll(
  state: RouterState,
  deliveries: ReturnType<typeof route>['deliveries'],
  ok = true
) {
  return deliveries.reduce((s, d) => recordDelivery(s, d, ok, NOW), state);
}

describe('route', () => {
  it('sends warn only to Mira and critical to every sink', () => {
    const { deliveries } = route(
      EMPTY_ROUTER,
      [message('w', 'warn'), message('c', 'critical')],
      NOW
    );
    expect(deliveries.map((d) => `${d.sink}:${d.message.id}`).sort()).toEqual([
      'mira:c',
      'mira:w',
      'owner:c',
      'whatsapp:c',
    ]);
  });

  it('never sends the same id twice to a sink', () => {
    const first = route(EMPTY_ROUTER, [message('c', 'critical')], NOW);
    const state = settleAll(first.state, first.deliveries);
    expect(
      route(state, [message('c', 'critical')], NOW + 1000).deliveries
    ).toEqual([]);
  });

  it('caps WhatsApp per hour and keeps criticals waiting instead of dropping them', () => {
    let state = EMPTY_ROUTER;
    const sent: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      const result = route(
        state,
        [message(`c${i}`, 'critical')],
        NOW + i * 60_000
      );
      sent.push(
        ...result.deliveries
          .filter((d) => d.sink === 'whatsapp')
          .map((d) => d.message.id)
      );
      state = settleAll(result.state, result.deliveries);
    }
    expect(sent).toHaveLength(DEFAULT_ROUTER_POLICY.sinks.whatsapp.max);
    expect(state.outbox.filter((o) => o.sink === 'whatsapp')).toHaveLength(3);
    const later = route(state, [], NOW + 65 * 60_000);
    expect(
      later.deliveries
        .filter((d) => d.sink === 'whatsapp')
        .map((d) => d.message.id)
    ).toEqual(['c5', 'c6', 'c7']);
  });

  it('folds non-critical overflow into one digest when capacity returns', () => {
    const policy = {
      ...DEFAULT_ROUTER_POLICY,
      sinks: {
        ...DEFAULT_ROUTER_POLICY.sinks,
        mira: { minLevel: 'info' as const, max: 2, windowMs: 60_000 },
      },
    };
    const flood = Array.from({ length: 5 }, (_, i) =>
      message(`w${i}`, 'warn', 'action')
    );
    const first = route(EMPTY_ROUTER, flood, NOW, policy);
    expect(first.deliveries.filter((d) => d.sink === 'mira')).toHaveLength(2);
    expect(first.state.suppressed.mira).toBe(3);
    const state = settleAll(first.state, first.deliveries);
    const next = route(state, [], NOW + 61_000, policy);
    expect(next.deliveries.map((d) => d.message.kind)).toEqual(['digest']);
    expect(next.deliveries[0]?.message.title).toContain('3 alerts');
  });

  it('collapses an alert storm into one message', () => {
    const fires = Array.from({ length: 6 }, (_, i) =>
      message(`f${i}`, i === 0 ? 'critical' : 'warn')
    );
    const { deliveries } = route(EMPTY_ROUTER, fires, NOW);
    expect(
      deliveries.filter((d) => d.sink === 'mira').map((d) => d.message.kind)
    ).toEqual(['storm']);
    expect(deliveries.filter((d) => d.sink === 'owner')).toHaveLength(1);
  });

  it('retries failed deliveries up to the attempt cap and counts failures', () => {
    let result = route(EMPTY_ROUTER, [message('c', 'critical')], NOW);
    let state = result.state;
    for (let i = 0; i < 3; i += 1) {
      const owner = result.deliveries.filter((d) => d.sink === 'owner');
      expect(owner).toHaveLength(1);
      state = settleAll(result.state, owner, false);
      result = route(state, [], NOW + (i + 1) * 1000);
    }
    expect(state.failures.owner).toBe(3);
    expect(result.deliveries.filter((d) => d.sink === 'owner')).toEqual([]);
  });
});

describe('updateIncidents', () => {
  const finding = (severity: Finding['severity']): Finding => ({
    scenario: 'flood',
    subject: 'global',
    severity,
    value: 1,
    threshold: 1,
  });
  const observed = new Set(['ingress'] as const);

  it('fires warn after two reads and critical at once, then escalates once', () => {
    let incidents: Record<string, Incident> = {};
    const step = (findings: Finding[], set = observed) => {
      const result = updateIncidents(incidents, findings, set, NOW);
      incidents = result.incidents;
      return result.events.map((e) => e.kind);
    };
    expect(step([finding('warn')])).toEqual([]);
    expect(step([finding('warn')])).toEqual(['fire']);
    expect(step([finding('critical')])).toEqual(['escalate']);
    expect(step([finding('critical')])).toEqual([]);
    expect(step([])).toEqual([]);
    expect(step([finding('warn')])).toEqual([]);
    expect(step([])).toEqual([]);
    expect(step([], new Set())).toEqual([]);
    expect(step([])).toEqual([]);
    expect(step([])).toEqual([]);
    expect(step([])).toEqual(['resolve']);
    expect(incidents).toEqual({});
  });

  it('drops a pending incident on a clean read', () => {
    const first = updateIncidents({}, [finding('warn')], observed, NOW);
    expect(
      updateIncidents(first.incidents, [], observed, NOW).incidents
    ).toEqual({});
  });
});
