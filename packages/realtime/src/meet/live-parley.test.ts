import { describe, expect, it } from 'vitest';
import { applyLiveActivities } from './live-activities';
import {
  cohost,
  guest,
  host,
  now,
  other,
  room,
} from './live-activities.fixtures';
import { MEET_LIVE_PARLEY_ENABLED } from './live-parley';
import { meetRealtimeClientMessageSchema } from './messages';
import type { MeetRoomSnapshot } from './room';

const ON = { assessment: true, parley: true };
const OFF = { assessment: true, parley: false };

const scenario = {
  title: 'Supplier negotiation',
  category: 'Negotiation',
  briefing: 'Agree on a delivery date.',
  roles: [
    { name: 'Buyer', controller: 'human' },
    { name: 'Seller', controller: 'human' },
    { name: 'Supplier lead', controller: 'ai' },
  ],
};

function send(
  state: MeetRoomSnapshot,
  token: typeof host,
  command: unknown,
  features = ON
) {
  const message = meetRealtimeClientMessageSchema.parse({
    type: 'activity.command',
    command,
    requestId: 'req',
  });
  const result = applyLiveActivities(state, { message, token, now }, features);
  if (!result) throw new Error('Expected an activity outcome');
  return result;
}

const refusal = (result: ReturnType<typeof send>) =>
  result.reply?.find(
    (message): message is { type: 'error'; error: string } =>
      message.type === 'error'
  )?.error;

function presented() {
  const result = send(room(), host, { kind: 'parley.present', scenario });
  const scenarioId = result.state.liveActivities?.parley?.scenarioId;
  if (!scenarioId) throw new Error('Expected a scenario id');
  return { state: result.state, scenarioId, result };
}

describe('Parley live activity', () => {
  it('is enabled by default', () => {
    expect(MEET_LIVE_PARLEY_ENABLED).toBe(true);
    const message = meetRealtimeClientMessageSchema.parse({
      type: 'activity.command',
      command: { kind: 'parley.present', scenario },
      requestId: 'req',
    });
    const result = applyLiveActivities(room(), { message, token: host, now });
    expect(refusal(result as ReturnType<typeof send>)).toBeUndefined();
    expect(result?.state.liveActivities?.parley?.scenario).toEqual(scenario);
    expect(result?.state.liveActivities?.parley?.scenarioId).toBeTypeOf(
      'string'
    );
  });

  it('refuses commands and hides stored state while switched off', () => {
    const { state } = presented();
    expect(
      refusal(send(state, host, { kind: 'parley.present', scenario }, OFF))
    ).toBe('activity_parley_disabled');
    const message = meetRealtimeClientMessageSchema.parse({
      type: 'activity.read',
      requestId: 'read',
    });
    const read = applyLiveActivities(
      state,
      { message, token: guest, now },
      OFF
    );
    const snapshot = read?.reply?.find(
      (reply) => reply.type === 'activity.snapshot'
    );
    expect(
      snapshot && 'snapshot' in snapshot && snapshot.snapshot
    ).not.toHaveProperty('parley');
  });

  it('lets a host or co-host present and broadcasts the public scenario', () => {
    const { result, scenarioId } = presented();
    expect(result.broadcast).toMatchObject([
      {
        type: 'activity.snapshot',
        snapshot: {
          parley: {
            scenario,
            scenarioId,
            phase: 'briefing',
            source: 'host',
            claims: [],
          },
        },
      },
    ]);
    const byCohost = send(room(), cohost, {
      kind: 'parley.present',
      scenario: { ...scenario, category: null, briefing: '' },
      source: 'session',
    });
    expect(refusal(byCohost)).toBeUndefined();
    expect(byCohost.state.liveActivities?.parley).toMatchObject({
      phase: 'briefing',
      source: 'session',
      scenario: { category: null, briefing: '' },
    });
  });

  it('refuses a participant presenting', () => {
    expect(
      refusal(send(room(), guest, { kind: 'parley.present', scenario }))
    ).toBe('permission_denied');
  });

  it('rejects private or oversized scenario fields at the schema', () => {
    expect(() =>
      meetRealtimeClientMessageSchema.parse({
        type: 'activity.command',
        command: {
          kind: 'parley.present',
          scenario: {
            ...scenario,
            roles: [
              { name: 'Buyer', controller: 'human' },
              { name: 'Buyer', controller: 'ai' },
            ],
          },
        },
      })
    ).toThrow();
    expect(() =>
      meetRealtimeClientMessageSchema.parse({
        type: 'activity.command',
        command: {
          kind: 'parley.present',
          scenario: { ...scenario, briefing: 'x'.repeat(12001) },
        },
      })
    ).toThrow();
  });

  it('lets participants claim one human role each', () => {
    const { state, scenarioId } = presented();
    const claimed = send(state, guest, {
      kind: 'parley.claim',
      scenarioId,
      role: 'Buyer',
    });
    expect(claimed.state.liveActivities?.parley?.claims).toEqual([
      { participantId: guest.userId, role: 'Buyer' },
    ]);
    expect(
      refusal(
        send(claimed.state, other, {
          kind: 'parley.claim',
          scenarioId,
          role: 'Buyer',
        })
      )
    ).toBe('activity_parley_role_taken');
    expect(
      refusal(
        send(claimed.state, other, {
          kind: 'parley.claim',
          scenarioId,
          role: 'Supplier lead',
        })
      )
    ).toBe('activity_parley_role_not_human');
    expect(
      refusal(
        send(claimed.state, other, {
          kind: 'parley.claim',
          scenarioId,
          role: 'Judge',
        })
      )
    ).toBe('activity_parley_role_not_found');
    // Switching roles gives up the one held before.
    const switched = send(claimed.state, guest, {
      kind: 'parley.claim',
      scenarioId,
      role: 'Seller',
    });
    expect(switched.state.liveActivities?.parley?.claims).toEqual([
      { participantId: guest.userId, role: 'Seller' },
    ]);
    const released = send(switched.state, guest, {
      kind: 'parley.claim',
      scenarioId,
      role: null,
    });
    expect(released.state.liveActivities?.parley?.claims).toEqual([]);
  });

  it('treats identical re-present as idempotent and resets claims when scenario or role order changes', () => {
    const { state, scenarioId } = presented();
    const claimed = send(state, guest, {
      kind: 'parley.claim',
      scenarioId,
      role: 'Buyer',
    }).state;
    const inLive = send(claimed, host, {
      kind: 'parley.phase',
      scenarioId,
      phase: 'live',
    }).state;
    const idempotent = send(inLive, host, { kind: 'parley.present', scenario });
    expect(idempotent.state.liveActivities?.parley).toMatchObject({
      scenarioId,
      phase: 'live',
      source: 'host',
      claims: [{ participantId: guest.userId, role: 'Buyer' }],
    });
    const reorderedRoles = {
      ...scenario,
      roles: [...scenario.roles].reverse(),
    };
    const again = send(inLive, host, {
      kind: 'parley.present',
      scenario: reorderedRoles,
    });
    const next = again.state.liveActivities?.parley;
    expect(next?.scenarioId).not.toBe(scenarioId);
    expect(next?.phase).toBe('briefing');
    expect(next?.claims).toEqual([]);
    expect(
      refusal(
        send(again.state, guest, {
          kind: 'parley.claim',
          scenarioId,
          role: 'Buyer',
        })
      )
    ).toBe('activity_parley_scenario_changed');
  });

  it('enforces manager-only parley.phase transitions fenced by scenarioId', () => {
    expect(
      refusal(
        send(room(), host, {
          kind: 'parley.phase',
          scenarioId: crypto.randomUUID(),
          phase: 'live',
        })
      )
    ).toBe('activity_parley_unavailable');
    const { state, scenarioId } = presented();
    const claimed = send(state, guest, {
      kind: 'parley.claim',
      scenarioId,
      role: 'Buyer',
    }).state;
    expect(
      refusal(
        send(claimed, guest, {
          kind: 'parley.phase',
          scenarioId,
          phase: 'live',
        })
      )
    ).toBe('permission_denied');
    expect(
      refusal(
        send(claimed, host, {
          kind: 'parley.phase',
          scenarioId: crypto.randomUUID(),
          phase: 'live',
        })
      )
    ).toBe('activity_parley_scenario_changed');
    const live = send(claimed, cohost, {
      kind: 'parley.phase',
      scenarioId,
      phase: 'live',
    });
    expect(live.state.liveActivities?.parley).toMatchObject({
      scenarioId,
      phase: 'live',
      claims: [{ participantId: guest.userId, role: 'Buyer' }],
    });
    const debrief = send(live.state, host, {
      kind: 'parley.phase',
      scenarioId,
      phase: 'debrief',
    });
    expect(debrief.state.liveActivities?.parley?.phase).toBe('debrief');
    const samePhase = send(debrief.state, host, {
      kind: 'parley.phase',
      scenarioId,
      phase: 'debrief',
    });
    expect(samePhase.broadcast).toEqual([]);
  });

  it('fences parley.present(null) clear against stale scenarioId and refuses revoked managers', () => {
    const { state, scenarioId } = presented();
    const staleClear = send(state, host, {
      kind: 'parley.present',
      scenario: null,
      scenarioId: crypto.randomUUID(),
    });
    expect(refusal(staleClear)).toBe('activity_parley_scenario_changed');
    expect(staleClear.state.liveActivities?.parley?.scenarioId).toBe(
      scenarioId
    );
    const matchingClear = send(state, host, {
      kind: 'parley.present',
      scenario: null,
      scenarioId,
    });
    expect(matchingClear.state.liveActivities?.parley).toEqual({
      scenario: null,
      scenarioId: null,
      claims: [],
    });
    const revokedCohost = {
      ...cohost,
      scopes: cohost.scopes.filter((scope) => scope !== 'class:cohost'),
    };
    expect(
      refusal(
        send(state, revokedCohost, {
          kind: 'parley.phase',
          scenarioId,
          phase: 'live',
        })
      )
    ).toBe('permission_denied');
  });

  it('enforces per-account activity rate limits on parley commands', () => {
    let state = presented().state;
    const scenarioId = state.liveActivities?.parley?.scenarioId;
    expect(scenarioId).toBeDefined();
    if (!scenarioId) throw new Error('Expected scenarioId');
    for (let i = 0; i < 20; i++) {
      const next = send(state, guest, {
        kind: 'parley.claim',
        scenarioId,
        role: i % 2 === 0 ? 'Buyer' : 'Seller',
      });
      expect(refusal(next)).toBeUndefined();
      state = next.state;
    }
    expect(
      refusal(
        send(state, guest, {
          kind: 'parley.claim',
          scenarioId,
          role: 'Buyer',
        })
      )
    ).toBe('activity_rate_limited');
  });

  it('refuses a claim with no scenario and clears on end', () => {
    expect(
      refusal(
        send(room(), guest, {
          kind: 'parley.claim',
          scenarioId: crypto.randomUUID(),
          role: 'Buyer',
        })
      )
    ).toBe('activity_parley_unavailable');
    const { state } = presented();
    const ended = send(state, host, { kind: 'parley.present', scenario: null });
    expect(ended.state.liveActivities?.parley).toEqual({
      scenario: null,
      scenarioId: null,
      claims: [],
    });
  });
});
