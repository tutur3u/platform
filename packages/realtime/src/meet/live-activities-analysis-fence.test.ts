import { describe, expect, it } from 'vitest';
import {
  activityReply,
  assessmentAnalysisInput,
} from './live-activities-analysis';
import {
  ASSESSMENT_ANALYSIS_ADMISSION,
  ASSESSMENT_ANALYSIS_BUSY,
} from './live-activities-analysis-fence';
import {
  action as dispatch,
  cohost,
  guest,
  host,
  other,
  room,
  time,
} from './live-activities.fixtures';
import { endMeetRoom } from './room-ending';
import { MIRA_ROOM_NOTICE_VERSION } from './room-mira-acceptance';
import { applyMiraRoomConsent, isCurrentMiraRoomOn } from './room-mira-consent';
import { type RoomServiceState, roomService } from './room-service';

const meetingId = host.meetingId;
const { ttlMs, cooldownMs } = ASSESSMENT_ANALYSIS_ADMISSION;

// The room service answers only server calls made for a signed-in person.
const server = <T extends typeof host>(token: T) => ({
  ...token,
  accountId: token.userId,
  scopes: [...token.scopes, 'meet:server'],
});

const action: typeof dispatch = (state, token, command, offset) => {
  const assessment = state.liveActivities?.assessment;
  return dispatch(
    state,
    token,
    {
      attemptId: assessment?.attempt ?? null,
      from: assessment?.status ?? 'draft',
      ...(command as object),
    },
    offset
  );
};

type Choice = { version?: string; recordedAt?: number; revision?: number };

/** Room Mira accepted, with each listed account's current choice on. */
const miraOn = (
  choices: Record<string, Choice>
): RoomServiceState['miraRoom'] => ({
  acceptance: {
    noticeVersion: MIRA_ROOM_NOTICE_VERSION,
    revision: 1,
    acceptorAccountId: host.userId,
    acceptorName: 'Host',
    capabilities: ['chat'],
    acceptedAt: 1,
  },
  choices: Object.fromEntries(
    Object.entries(choices).map(([id, choice]) => [
      id,
      {
        choice: 'on' as const,
        version: choice.version ?? MIRA_ROOM_NOTICE_VERSION,
        acceptanceRevision: 1,
        meetingId,
        accountId: id,
        recordedAt: choice.recordedAt ?? 1,
        revision: choice.revision ?? 1,
      },
    ])
  ),
});

/**
 * Room Mira on for the listed accounts, then guest and other each answer a
 * long question, a second apart.
 */
function answered(choices: Record<string, Choice>): RoomServiceState {
  let state: RoomServiceState = action(room(), host, {
    kind: 'assessment.set',
    items: [{ prompt: 'Explain why', kind: 'long' }],
  }).state;
  state = action(state, host, {
    kind: 'assessment.status',
    status: 'open',
  }).state;
  const [item] = state.liveActivities?.assessment.items ?? [];
  if (!item) throw new Error('Missing item');
  state = { ...state, miraRoom: miraOn(choices) };
  for (const [offset, token, text] of [
    [1000, guest, 'guest reasoning'],
    [2000, other, 'other reasoning'],
  ] as const)
    state = action(
      state,
      token,
      { kind: 'assessment.submit', itemId: item.id, answer: text },
      offset
    ).state;
  return state;
}

const reserve = (state: RoomServiceState, now: number, token = host) =>
  activityReply(
    { action: 'activities.assessment.analysis' },
    state,
    server(token),
    true,
    now
  );

const prepare = (state: RoomServiceState, requestId: string, now: number) =>
  activityReply(
    { action: 'activities.assessment.analysis.prepare', requestId },
    state,
    server(host),
    true,
    now
  );

const fence = (
  state: RoomServiceState,
  kind: 'dispatch' | 'release' | 'finish',
  requestId: string,
  now: number,
  leaseId = '00000000-0000-4000-8000-00000000000a',
  token = host
) =>
  activityReply(
    {
      action: `activities.assessment.analysis.${kind}`,
      requestId,
      ...(kind === 'finish' ? {} : { leaseId }),
    },
    state,
    server(token),
    true,
    now
  );

const turnOff = (state: RoomServiceState, token: typeof host, now: number) =>
  applyMiraRoomConsent(
    state,
    server(token),
    {
      action: 'mira.room.choice',
      choice: 'off',
      version: MIRA_ROOM_NOTICE_VERSION,
      acceptanceRevision: 1,
    },
    now
  )!.state;

const t0 = time + 10_000;

function reserved(choices: Record<string, Choice> = { [guest.userId]: {} }) {
  const result = reserve(answered(choices), t0);
  const body = result.body as { requestId?: string };
  if (!body.requestId) throw new Error('Expected a reservation');
  const prepared = prepare(result.state, body.requestId, t0);
  return {
    state: prepared.state,
    requestId: body.requestId,
    body: prepared.body,
  };
}

describe('assessment analysis consent coverage', () => {
  it('leaves out answers whose author chose under an older notice', () => {
    const input = assessmentAnalysisInput(
      answered({
        [guest.userId]: { version: '2026-11-24-room-v2' },
        [other.userId]: {},
      }),
      meetingId,
      true
    );
    if (input.empty) throw new Error('Expected answers');
    expect(input.items[0]).toMatchObject({
      answers: ['other reasoning'],
      responseCount: 1,
    });
    expect(input.withheld).toBe('<5');
  });

  it('leaves out answers stored without a consent binding', () => {
    const state = answered({ [guest.userId]: {}, [other.userId]: {} });
    const assessment = state.liveActivities!.assessment;
    const input = assessmentAnalysisInput(
      {
        ...state,
        liveActivities: {
          ...state.liveActivities!,
          assessment: {
            ...assessment,
            responses: assessment.responses.map(
              ({ mira: _, ...response }) => response
            ),
          },
        },
      },
      meetingId,
      true
    );
    expect(input).toEqual({ empty: true, withheld: '<5' });
  });
});

describe('activities.assessment.analysis reservation', () => {
  it('reserves for a manager and binds each included author to a revision', () => {
    const { state, body } = reserved({
      [guest.userId]: { revision: 3 },
    });
    expect(body).toMatchObject({
      empty: false,
      items: [{ answers: ['guest reasoning'], responseCount: 1 }],
      withheld: '<5',
    });
    expect(state.assessmentAnalysis).toMatchObject({
      requesterId: host.userId,
      acceptance: 1,
      sources: { [guest.userId]: 3 },
      startedAt: t0,
    });
    expect(JSON.stringify(body)).not.toContain(guest.userId);
  });

  it('refuses a participant, a caller outside the room and an ended meeting', () => {
    const state = answered({ [guest.userId]: {} });
    expect(
      roomService(state, server(guest), {
        action: 'activities.assessment.analysis',
      }).status
    ).toBe(403);
    expect(
      activityReply(
        { action: 'activities.assessment.analysis' },
        state,
        server(host),
        false,
        t0
      ).status
    ).toBe(403);
    const ended = roomService({ ...state, ended: true }, server(host), {
      action: 'activities.assessment.analysis',
    });
    expect(ended.status).toBe(409);
    expect(ended.state.assessmentAnalysis).toBeUndefined();
  });

  it('answers 429 while a run is in flight, for every manager', () => {
    const { state } = reserved();
    for (const token of [
      host,
      { ...cohost, scopes: [...cohost.scopes, 'participants:manage'] },
    ]) {
      const busy = reserve(state, t0 + 1000, token);
      expect(busy.status).toBe(429);
      expect(busy.body).toMatchObject({ code: ASSESSMENT_ANALYSIS_BUSY });
      expect(busy.retryAfterSeconds).toBeGreaterThan(0);
      expect(busy.state).toBe(state);
    }
  });

  it('answers 429 during the cooldown after a finish, then admits', () => {
    const { state, requestId } = reserved();
    const done = fence(state, 'finish', requestId, t0 + 5000);
    expect(done.body).toEqual({ current: true });
    const cooling = reserve(done.state, t0 + 5000 + cooldownMs - 1);
    expect(cooling.status).toBe(429);
    expect(cooling.retryAfterSeconds).toBe(1);
    expect(reserve(done.state, t0 + 5000 + cooldownMs).status).toBeUndefined();
  });

  it('frees the room after the TTL when a run never finishes', () => {
    const { state, requestId } = reserved();
    expect(reserve(state, t0 + ttlMs).status).toBe(429);
    expect(fence(state, 'dispatch', requestId, t0 + ttlMs).status).toBe(409);
    expect(reserve(state, t0 + ttlMs + cooldownMs).status).toBeUndefined();
  });

  it('reserves nothing when there is nothing to read', () => {
    const empty = room();
    const result = reserve(empty, t0);
    expect(result.body).toEqual({ empty: true });
    expect(result.state.assessmentAnalysis).toBeUndefined();
  });

  it('excludes a withdrawal between the reservation and prompt preparation', () => {
    const held = reserve(
      answered({ [guest.userId]: {}, [other.userId]: {} }),
      t0
    );
    const { requestId } = held.body as { requestId: string };
    expect(held.body).toEqual({ requestId });
    expect(fence(held.state, 'dispatch', requestId, t0 + 1).status).toBe(409);
    const prepared = prepare(
      turnOff(held.state, guest, t0 + 2),
      requestId,
      t0 + 3
    );
    expect(prepared.body).toMatchObject({
      empty: false,
      items: [{ answers: ['other reasoning'] }],
    });
    expect(prepared.state.assessmentAnalysis?.sources).toEqual({
      [other.userId]: 1,
    });
    expect(
      fence(prepared.state, 'dispatch', requestId, t0 + 4).status
    ).toBeUndefined();
  });
});

describe('assessment analysis dispatch fence', () => {
  it('admits a lease for the requester while every source holds', () => {
    const { state, requestId } = reserved();
    const admitted = fence(state, 'dispatch', requestId, t0 + 1);
    expect(admitted.body).toMatchObject({ ok: true, expiresInMs: 120_000 });
    const released = fence(admitted.state, 'release', requestId, t0 + 2);
    expect(released.body).toEqual({ current: true });
    // Another manager cannot use this run.
    expect(
      fence(state, 'dispatch', requestId, t0 + 1, undefined, cohost).status
    ).toBe(409);
  });

  it('refuses dispatch once an included author opts out', () => {
    const { state, requestId } = reserved();
    const off = turnOff(state, guest, t0 + 1);
    expect(isCurrentMiraRoomOn(off, meetingId, guest.userId)).toBe(false);
    expect(fence(off, 'dispatch', requestId, t0 + 2).status).toBe(409);
  });

  it('keeps an opt-out pending until the lease releases, which reports it', () => {
    const { state, requestId } = reserved();
    const leased = fence(state, 'dispatch', requestId, t0 + 1).state;
    const pausing = turnOff(leased, guest, t0 + 2);
    expect(pausing.miraRoom?.pending?.[guest.userId]).toBeDefined();
    expect(pausing.miraRoom?.choices[guest.userId]?.choice).toBe('on');
    expect(isCurrentMiraRoomOn(pausing, meetingId, guest.userId)).toBe(false);
    const released = fence(pausing, 'release', requestId, t0 + 3);
    expect(released.body).toEqual({ current: false });
    expect(released.state.miraRoom?.pending?.[guest.userId]).toBeUndefined();
    expect(released.state.miraRoom?.choices[guest.userId]?.choice).toBe('off');
  });

  it('rechecks consent at finish and ends the run either way', () => {
    const { state, requestId } = reserved();
    const off = turnOff(state, guest, t0 + 1);
    const finished = fence(off, 'finish', requestId, t0 + 2);
    expect(finished.body).toEqual({ current: false, reason: 'consent' });
    expect(finished.state.assessmentAnalysis?.finishedAt).toBe(t0 + 2);
    expect(fence(finished.state, 'finish', requestId, t0 + 3).body).toEqual({
      current: false,
      reason: 'stale',
    });
    expect(fence(finished.state, 'dispatch', requestId, t0 + 3).status).toBe(
      409
    );
  });

  it('names a consent change before an ended meeting', () => {
    const { state, requestId } = reserved();
    const off = turnOff(state, guest, t0 + 1);
    expect(
      fence({ ...off, ended: true }, 'finish', requestId, t0 + 2).body
    ).toEqual({ current: false, reason: 'consent' });
    expect(
      fence({ ...state, ended: true }, 'finish', requestId, t0 + 2).body
    ).toEqual({ current: false, reason: 'expired' });
  });

  it('reports expiry when ending the meeting clears the run', () => {
    const { state, requestId } = reserved();
    const ended = endMeetRoom(state, new Date(t0 + 1).toISOString());
    expect(ended.assessmentAnalysis).toBeUndefined();
    expect(ended).not.toHaveProperty('miraRoom');
    expect(fence(ended, 'finish', requestId, t0 + 2).body).toEqual({
      current: false,
      reason: 'expired',
    });
  });

  it('refuses to finish or cache a report after an attempt is superseded', () => {
    const { state, requestId } = reserved();
    const closed = action(state, host, {
      kind: 'assessment.status',
      status: 'closed',
    }).state;
    const restarted = action(closed, host, {
      kind: 'assessment.restart',
    }).state;
    expect(restarted.liveActivities?.assessment.attempt).not.toBe(
      state.liveActivities?.assessment.attempt
    );
    const finished = activityReply(
      {
        action: 'activities.assessment.analysis.finish',
        requestId,
        report: { summary: 'superseded' },
      },
      restarted,
      server(host),
      true,
      t0 + 2
    );
    expect(finished.body).toEqual({ current: false, reason: 'stale' });
    expect(finished.state.assessmentAnalysisRelease).toBeUndefined();
  });

  it('settles a run after its requester left or the meeting ended', () => {
    const { state, requestId } = reserved();
    const leased = fence(state, 'dispatch', requestId, t0 + 1).state;
    const ended = { ...leased, ended: true };
    const released = activityReply(
      {
        action: 'activities.assessment.analysis.release',
        requestId,
        leaseId: '00000000-0000-4000-8000-00000000000a',
      },
      ended,
      server(host),
      false,
      t0 + 2
    );
    expect(released.status).toBeUndefined();
    expect(released.state.assessmentAnalysis?.leases).toEqual({});
    const finished = activityReply(
      { action: 'activities.assessment.analysis.finish', requestId },
      released.state,
      server(host),
      false,
      t0 + 3
    );
    expect(finished.state.assessmentAnalysis?.finishedAt).toBe(t0 + 3);
  });

  it('bounds the provider requests one run may send', () => {
    let { state, requestId } = reserved();
    const { dispatches } = ASSESSMENT_ANALYSIS_ADMISSION;
    for (let index = 0; index < dispatches; index++) {
      const leaseId = `00000000-0000-4000-8000-00000000010${index}`;
      state = fence(state, 'dispatch', requestId, t0 + index, leaseId).state;
      state = fence(state, 'release', requestId, t0 + index, leaseId).state;
    }
    expect(fence(state, 'dispatch', requestId, t0 + 10).status).toBe(409);
  });
});
