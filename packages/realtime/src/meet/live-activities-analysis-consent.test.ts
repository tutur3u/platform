import { describe, expect, it } from 'vitest';
import {
  activityReply,
  assessmentAnalysisRead,
} from './live-activities-analysis';
import { reserveAssessmentAnalysis } from './live-activities-analysis-fence';
import { assessmentAnalysisScope } from './live-activities-analysis-release';
import {
  action as dispatch,
  guest,
  host,
  room,
  time,
} from './live-activities.fixtures';
import { hostView } from './live-activity-views';
import { createMeetPresence, type MeetRoomSnapshot } from './room';
import { MIRA_ROOM_NOTICE_VERSION } from './room-mira-acceptance';
import type { RoomServiceState } from './room-service';

const meetingId = host.meetingId;
const t0 = time + 60_000;
const server = (token: typeof host) => ({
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

const voters = Array.from({ length: 7 }, () => ({
  ...guest,
  userId: crypto.randomUUID(),
}));

const choiceOf = (accountId: string, revision: number, on = true) => ({
  choice: on ? ('on' as const) : ('off' as const),
  version: MIRA_ROOM_NOTICE_VERSION,
  acceptanceRevision: 1,
  meetingId,
  accountId,
  recordedAt: time,
  revision,
});

/** Room Mira accepted with these accounts on at the given revisions. */
const withMira = (
  state: MeetRoomSnapshot,
  on: Record<string, number>
): RoomServiceState => ({
  ...state,
  miraRoom: {
    acceptance: {
      noticeVersion: MIRA_ROOM_NOTICE_VERSION,
      revision: 1,
      acceptorAccountId: host.userId,
      acceptorName: 'Host',
      capabilities: ['chat'],
      acceptedAt: 1,
    },
    choices: Object.fromEntries(
      Object.entries(on).map(([id, revision]) => [id, choiceOf(id, revision)])
    ),
  },
});

/** An open assessment with one keyed choice and one written question. */
function opened(): MeetRoomSnapshot {
  const base = room();
  let state: MeetRoomSnapshot = {
    ...base,
    presence: {
      ...base.presence,
      ...Object.fromEntries(
        voters.map((token) => [
          token.userId,
          createMeetPresence(token, new Date(time).toISOString()),
        ])
      ),
    },
  };
  state = action(state, host, {
    kind: 'assessment.set',
    items: [
      { prompt: 'Pick one', kind: 'choice', options: ['A', 'B'], answer: 0 },
      { prompt: 'Explain', kind: 'long' },
    ],
  }).state;
  return action(state, host, { kind: 'assessment.status', status: 'open' })
    .state;
}

const items = (state: MeetRoomSnapshot) =>
  state.liveActivities?.assessment.items ?? [];

function vote(
  state: MeetRoomSnapshot,
  token: typeof guest,
  choice: number,
  offset = 1000
) {
  const [item] = items(state);
  return action(
    state,
    token,
    { kind: 'assessment.submit', itemId: item!.id, choice },
    offset
  ).state;
}

function write(
  state: MeetRoomSnapshot,
  token: typeof guest,
  answer: string,
  offset = 1000
) {
  const item = items(state)[1];
  return action(
    state,
    token,
    { kind: 'assessment.submit', itemId: item!.id, answer },
    offset
  ).state;
}

const onFor = (tokens: readonly (typeof guest)[]) =>
  Object.fromEntries(tokens.map((token) => [token.userId, 1]));

function choiceRead(state: RoomServiceState) {
  const read = assessmentAnalysisRead(state, meetingId, true);
  if (read.input.empty) throw new Error('Expected answers');
  return { item: read.input.items[0]!, sources: read.sources };
}

describe('assessment analysis choice tallies', () => {
  it('counts only the votes of authors whose current on revision cast them', () => {
    let state: RoomServiceState = withMira(opened(), onFor(voters.slice(0, 6)));
    for (const [index, token] of voters.entries())
      state = vote(state, token, index % 3 === 0 ? 1 : 0);
    const { item, sources } = choiceRead(state);
    // Voter 6 never turned Mira on: their vote is not tallied.
    expect(item).toMatchObject({ responseCount: 6, counts: [4, 2] });
    expect(sources).toEqual(onFor(voters.slice(0, 6)));
  });

  it('sends no breakdown below five consenting voters', () => {
    let state: RoomServiceState = withMira(opened(), onFor(voters.slice(0, 4)));
    for (const [index, token] of voters.entries())
      state = vote(state, token, index % 2);
    const { item } = choiceRead(state);
    expect(item.counts).toBeUndefined();
    expect(item).toMatchObject({ breakdown: 'insufficient', responseCount: 4 });
  });

  it('suppresses a breakdown where one option has every vote but one', () => {
    let state: RoomServiceState = withMira(opened(), onFor(voters.slice(0, 6)));
    for (const [index, token] of voters.slice(0, 6).entries())
      state = vote(state, token, index === 0 ? 1 : 0);
    expect(choiceRead(state).item).toMatchObject({
      breakdown: 'insufficient',
    });
    expect(choiceRead(state).item.counts).toBeUndefined();
  });

  it('suppresses a unanimous breakdown', () => {
    let state: RoomServiceState = withMira(opened(), onFor(voters.slice(0, 6)));
    for (const token of voters.slice(0, 6)) state = vote(state, token, 0);
    expect(choiceRead(state).item.counts).toBeUndefined();
  });

  it('binds the consenting voters into the reserved run', () => {
    let state: RoomServiceState = withMira(opened(), onFor(voters.slice(0, 5)));
    for (const token of voters.slice(0, 5)) state = vote(state, token, 0);
    const reply = activityReply(
      { action: 'activities.assessment.analysis' },
      state,
      server(host),
      true,
      t0
    );
    const { requestId } = reply.body as { requestId: string };
    const prepared = activityReply(
      { action: 'activities.assessment.analysis.prepare', requestId },
      reply.state,
      server(host),
      true,
      t0
    );
    expect(prepared.state.assessmentAnalysis?.sources).toEqual(
      onFor(voters.slice(0, 5))
    );
  });

  it('reserves nothing when no answer has a consenting author', () => {
    let state: RoomServiceState = withMira(opened(), {});
    for (const token of voters) state = vote(state, token, 0);
    const reply = activityReply(
      { action: 'activities.assessment.analysis' },
      state,
      server(host),
      true,
      t0
    );
    expect(reply.body).toEqual({ empty: true, withheld: '5-9' });
    expect(reply.state.assessmentAnalysis).toBeUndefined();
  });

  it('refuses every dispatch of a run that has no consent sources', () => {
    const state = withMira(opened(), {});
    const { state: reserved, run } = reserveAssessmentAnalysis(
      state,
      server(host),
      t0,
      assessmentAnalysisScope(state, 1)
    );
    const reply = activityReply(
      {
        action: 'activities.assessment.analysis.dispatch',
        requestId: run.requestId,
        leaseId: '00000000-0000-4000-8000-00000000000a',
      },
      reserved,
      server(host),
      true,
      t0 + 1
    );
    expect(reply.status).toBe(409);
    const finished = activityReply(
      {
        action: 'activities.assessment.analysis.finish',
        requestId: run.requestId,
      },
      reserved,
      server(host),
      true,
      t0 + 2
    );
    expect(finished.body).toEqual({ current: false, reason: 'stale' });
  });
});

describe('assessment analysis consent revision binding', () => {
  const [author] = voters;

  it('reads an answer only under the on revision it was submitted with', () => {
    let state: RoomServiceState = withMira(opened(), { [author!.userId]: 1 });
    state = write(state, author!, 'my reasoning');
    expect(choiceRead(state).sources).toEqual({ [author!.userId]: 1 });
    // Off and on again: a new revision, so the earlier answer is withheld.
    state = withMira(state, { [author!.userId]: 3 });
    const read = assessmentAnalysisRead(state, meetingId, true);
    expect(read.input).toEqual({ empty: true, withheld: '<5' });
  });

  it('withholds an answer submitted before an on recorded in the same instant', () => {
    // The answer lands while Mira is off for its author; their on is then
    // recorded with the same timestamp.
    let state: RoomServiceState = withMira(opened(), {});
    state = write(state, author!, 'before opting in', 0);
    state = withMira(state, { [author!.userId]: 1 });
    state.miraRoom!.choices[author!.userId]!.recordedAt = time;
    const read = assessmentAnalysisRead(state, meetingId, true);
    expect(read.input).toEqual({ empty: true, withheld: '<5' });
  });

  it('withholds an answer submitted under an older notice choice', () => {
    let state: RoomServiceState = withMira(opened(), { [author!.userId]: 1 });
    state.miraRoom!.choices[author!.userId]!.version = '2026-11-24-room-v2';
    state = write(state, author!, 'older notice');
    state = withMira(state, { [author!.userId]: 1 });
    expect(assessmentAnalysisRead(state, meetingId, true).input).toEqual({
      empty: true,
      withheld: '<5',
    });
  });

  it('keeps the consent binding out of the host view', () => {
    let state: RoomServiceState = withMira(opened(), { [author!.userId]: 1 });
    state = write(state, author!, 'bound');
    const [stored] = state.liveActivities!.assessment.responses;
    expect(stored).toMatchObject({
      mira: { accountId: author!.userId, revision: 1 },
    });
    const view = hostView(state.liveActivities!);
    expect(JSON.stringify(view)).not.toContain('"mira"');
  });
});
