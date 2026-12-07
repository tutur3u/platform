import { describe, expect, it } from 'vitest';
import {
  ASSESSMENT_ANALYSIS_LIMITS,
  assessmentAnalysisInput,
} from './live-activities-analysis';
import {
  action as dispatch,
  cohost,
  guest,
  host,
  other,
  room,
} from './live-activities.fixtures';
import { MIRA_ROOM_NOTICE_VERSION } from './room-mira-acceptance';
import { type RoomServiceState, roomService } from './room-service';

const meetingId = host.meetingId;

// Manager commands name the attempt and status on the sender's screen.
const action: typeof dispatch = (state, token, command) => {
  const assessment = state.liveActivities?.assessment;
  return dispatch(state, token, {
    attemptId: assessment?.attempt ?? null,
    from: assessment?.status ?? 'draft',
    ...(command as object),
  });
};

/** Room Mira accepted, with each listed account's current choice on. */
const miraOn = (ids: readonly string[]): RoomServiceState['miraRoom'] => ({
  acceptance: {
    noticeVersion: MIRA_ROOM_NOTICE_VERSION,
    revision: 1,
    acceptorAccountId: host.userId,
    acceptorName: 'Host',
    capabilities: ['chat'],
    acceptedAt: 1,
  },
  choices: Object.fromEntries(
    ids.map((id) => [
      id,
      {
        choice: 'on',
        version: MIRA_ROOM_NOTICE_VERSION,
        acceptanceRevision: 1,
        meetingId,
        accountId: id,
        recordedAt: 1,
        revision: 1,
      },
    ])
  ),
});

const items = [
  { prompt: 'Pick B', kind: 'choice', options: ['A', 'B', 'C'], answer: 1 },
  { prompt: 'Explain why', kind: 'long' },
];

function configured() {
  const set = action(room(), host, { kind: 'assessment.set', items }).state;
  const [choice, written] = set.liveActivities?.assessment.items ?? [];
  if (!choice || !written) throw new Error('Missing configured items');
  const open = action(set, host, {
    kind: 'assessment.status',
    status: 'open',
  }).state;
  return { set, open, choice, written };
}

/** Room Mira on for `miraIds` before guest and other answer both items. */
function answered(miraIds: readonly string[]): RoomServiceState {
  const { open, choice, written } = configured();
  let state: RoomServiceState = { ...open, miraRoom: miraOn(miraIds) };
  for (const [token, pick, text] of [
    [guest, 1, 'guest private reasoning'],
    [other, 0, 'other private reasoning'],
  ] as const) {
    state = action(state, token, {
      kind: 'assessment.submit',
      itemId: choice.id,
      choice: pick,
    }).state;
    state = action(state, token, {
      kind: 'assessment.submit',
      itemId: written.id,
      answer: text,
    }).state;
  }
  return state;
}

describe('assessmentAnalysisInput', () => {
  it('is empty for a draft or an assessment nobody answered', () => {
    const { set, open } = configured();
    expect(assessmentAnalysisInput(set, meetingId, true)).toEqual({
      empty: true,
    });
    expect(assessmentAnalysisInput(open, meetingId, true)).toEqual({
      empty: true,
    });
    expect(assessmentAnalysisInput(answered([]), meetingId, false)).toEqual({
      empty: true,
    });
  });

  it('distinguishes no excluded answers from a small exclusion band', () => {
    const input = assessmentAnalysisInput(
      answered([guest.userId, other.userId]),
      meetingId,
      true
    );
    expect(input).toMatchObject({ empty: false, withheld: 'none' });
  });

  it('withholds votes and written answers with Mira off, and a breakdown of too few voters', () => {
    const input = assessmentAnalysisInput(
      answered([guest.userId]),
      meetingId,
      true
    );
    if (input.empty) throw new Error('Expected answers');
    const [choice, written] = input.items;
    expect(choice).toMatchObject({
      kind: 'choice',
      options: ['A', 'B', 'C'],
      correct: 1,
      responseCount: 1,
      breakdown: 'insufficient',
    });
    expect(input.withheld).toBe('<5');
    expect(choice?.counts).toBeUndefined();
    expect(choice?.answers).toBeUndefined();
    // The written count covers only the answers Mira may read.
    expect(written).toMatchObject({
      kind: 'long',
      responseCount: 1,
      answers: ['guest private reasoning'],
    });
    expect(JSON.stringify(input)).not.toMatch(/"withheld":\d/);
    const text = JSON.stringify(input);
    for (const token of [guest, other, host]) {
      expect(text).not.toContain(token.userId);
    }
    expect(text).not.toContain('other private reasoning');
  });

  it('reads nothing without room Mira or a meeting id', () => {
    const state = answered([guest.userId, other.userId]);
    for (const input of [
      assessmentAnalysisInput(
        { ...state, miraRoom: undefined },
        meetingId,
        true
      ),
      assessmentAnalysisInput(state, undefined, true),
    ])
      expect(input).toEqual({ empty: true, withheld: '<5' });
  });

  it('bounds each written answer', () => {
    const { open, written } = configured();
    const long = 'x'.repeat(ASSESSMENT_ANALYSIS_LIMITS.answerChars + 50);
    const ready: RoomServiceState = {
      ...open,
      miraRoom: miraOn([guest.userId]),
    };
    const state = action(ready, guest, {
      kind: 'assessment.submit',
      itemId: written.id,
      answer: long,
    }).state;
    const input = assessmentAnalysisInput(state, meetingId, true);
    if (input.empty) throw new Error('Expected answers');
    expect(input.items[1]?.answers?.[0]).toHaveLength(
      ASSESSMENT_ANALYSIS_LIMITS.answerChars
    );
  });
});

describe('roomService activities.assessment.analysis', () => {
  // The room service answers only server calls made for a signed-in person.
  const server = <T extends typeof host>(token: T) => ({
    ...token,
    accountId: token.userId,
    scopes: [...token.scopes, 'meet:server'],
  });

  it('refuses a participant who cannot run activities', () => {
    const res = roomService(answered([guest.userId]), server(guest), {
      action: 'activities.assessment.analysis',
    });
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain('private reasoning');
  });

  it('refuses once the meeting has ended', () => {
    const res = roomService(
      { ...answered([guest.userId]), ended: true },
      server(host),
      { action: 'activities.assessment.analysis' }
    );
    expect(res.status).toBe(409);
  });

  it('answers a present co-host like the host', () => {
    const state = answered([guest.userId]);
    for (const action of [
      'activities.assessment.analysis.authorize',
      'activities.assessment.analysis',
    ]) {
      const result = roomService(state, server(cohost), { action });
      expect(result.status).toBeUndefined();
    }
    const reserved = roomService(state, server(cohost), {
      action: 'activities.assessment.analysis',
    });
    expect(reserved.body).toEqual({ requestId: expect.any(String) });
  });

  it('refuses an approved but absent co-host with participant-management scope', () => {
    const state = answered([guest.userId]);
    const { [cohost.userId]: _absent, ...presence } = state.presence;
    const token = server({
      ...cohost,
      scopes: [...cohost.scopes, 'participants:manage'],
    });
    const absent = {
      ...state,
      presence,
      approved: {
        [cohost.userId]: { userId: cohost.userId, displayName: 'Co-host' },
      },
    };
    for (const action of [
      'activities.assessment.analysis.authorize',
      'activities.assessment.analysis',
    ]) {
      const result = roomService(absent, token, { action });
      expect(result.status).toBe(403);
      expect(result.state.assessmentAnalysis).toBeUndefined();
    }
  });

  it('refuses an outside-workspace co-host (participantKind: guest)', () => {
    const state = answered([guest.userId]);
    const outsideCohost = {
      ...server(cohost),
      participantKind: 'guest' as const,
      admission: 'lobby' as const,
    };
    for (const action of [
      'activities.assessment.analysis.authorize',
      'activities.assessment.analysis',
      'activities.assessment.analysis.prepare',
    ]) {
      const result = roomService(state, outsideCohost, {
        action,
        ...(action.endsWith('.prepare')
          ? { requestId: crypto.randomUUID() }
          : {}),
      });
      expect(result.status).toBe(403);
      expect(result.state.assessmentAnalysis).toBeUndefined();
      expect(JSON.stringify(result.body)).not.toContain('private reasoning');
    }
  });

  it('answers a present host with the current input at prompt preparation', () => {
    const reserved = roomService(answered([guest.userId]), server(host), {
      action: 'activities.assessment.analysis',
    });
    const { requestId } = reserved.body as { requestId: string };
    expect(reserved.body).toEqual({ requestId: expect.any(String) });
    const res = roomService(reserved.state, server(host), {
      action: 'activities.assessment.analysis.prepare',
      requestId,
    });
    expect(res.status).toBeUndefined();
    expect(res.body).toMatchObject({
      empty: false,
      items: [
        { breakdown: 'insufficient', responseCount: 1 },
        { answers: ['guest private reasoning'], responseCount: 1 },
      ],
    });
  });
});
