import { describe, expect, it } from 'vitest';
import { activityReply } from './live-activities-analysis';
import { ASSESSMENT_ANALYSIS_ADMISSION } from './live-activities-analysis-fence';
import {
  action as dispatch,
  guest,
  host,
  room,
  time,
} from './live-activities.fixtures';
import { createMeetPresence, type MeetRoomSnapshot } from './room';
import { endMeetRoom } from './room-ending';
import { MIRA_ROOM_NOTICE_VERSION } from './room-mira-acceptance';
import type { RoomServiceState } from './room-service';

const meetingId = host.meetingId;
const t0 = time + 60_000;
const later = (runs: number) =>
  t0 + runs * (ASSESSMENT_ANALYSIS_ADMISSION.cooldownMs + 1000);
const server = (token: typeof host) => ({
  ...token,
  accountId: token.accountId ?? token.userId,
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

const person = () => ({ ...guest, userId: crypto.randomUUID() });
const people = Array.from({ length: 12 }, person);

/** An open assessment with one keyed choice; these tokens are admitted. */
function opened(tokens: readonly (typeof guest)[]): RoomServiceState {
  const base = room();
  let state: MeetRoomSnapshot = {
    ...base,
    presence: {
      ...base.presence,
      ...Object.fromEntries(
        tokens.map((token) => [
          token.userId,
          createMeetPresence(token, new Date(time).toISOString()),
        ])
      ),
    },
  };
  state = action(state, host, {
    kind: 'assessment.set',
    items: [
      {
        prompt: 'Pick one',
        kind: 'choice',
        options: ['A', 'B', 'C'],
        answer: 0,
      },
    ],
  }).state;
  return action(state, host, { kind: 'assessment.status', status: 'open' })
    .state as RoomServiceState;
}

/** Room Mira accepted with these accounts on at revision 1. */
const withMira = (
  state: RoomServiceState,
  accounts: readonly string[]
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
      accounts.map((accountId) => [
        accountId,
        {
          choice: 'on' as const,
          version: MIRA_ROOM_NOTICE_VERSION,
          acceptanceRevision: 1,
          meetingId,
          accountId,
          recordedAt: time,
          revision: 1,
        },
      ])
    ),
  },
});

const accountOf = (token: typeof guest) => token.accountId ?? token.userId;

function vote(state: RoomServiceState, token: typeof guest, choice: number) {
  const item = state.liveActivities!.assessment.items[0]!;
  return action(
    state,
    token,
    { kind: 'assessment.submit', itemId: item.id, choice },
    1000
  ).state as RoomServiceState;
}

/** Everyone in `tokens` on and voting, by index: options 0, 1, 2, 0, ... */
function voted(tokens: readonly (typeof guest)[], all = tokens) {
  let state = withMira(opened(all), tokens.map(accountOf));
  for (const [index, token] of tokens.entries())
    state = vote(state, token, index % 3);
  return state;
}

const analyze = (state: RoomServiceState, now: number) =>
  activityReply(
    { action: 'activities.assessment.analysis' },
    state,
    server(host),
    true,
    now
  );

/** Reserves a run and finishes it with this report. */
function released(state: RoomServiceState, report: unknown, now: number) {
  const reply = analyze(state, now);
  const { requestId } = reply.body as { requestId: string };
  const finished = activityReply(
    { action: 'activities.assessment.analysis.finish', requestId, report },
    reply.state,
    server(host),
    true,
    now + 1
  );
  expect(finished.body).toEqual({ current: true });
  return finished.state;
}

describe('one vote per account', () => {
  it('counts an account voting from several devices once, with its latest vote', () => {
    const account = crypto.randomUUID();
    const phone = { ...guest, userId: crypto.randomUUID(), accountId: account };
    const laptop = {
      ...guest,
      userId: crypto.randomUUID(),
      accountId: account,
    };
    const others = people.slice(0, 4);
    let state = withMira(opened([...others, phone, laptop]), [
      ...others.map(accountOf),
      account,
    ]);
    for (const token of others) state = vote(state, token, 0);
    state = vote(state, phone, 1);
    state = vote(state, laptop, 2);
    state = vote(state, others[0]!, 1);
    const body = analyze(state, t0).body as {
      items: Array<{ responseCount: number; counts?: number[] }>;
    };
    expect(body.items[0]).toMatchObject({
      responseCount: 5,
      counts: [3, 1, 1],
    });
  });
});

describe('released assessment reports', () => {
  it('returns the last report while fewer than five accounts changed', () => {
    const first = people.slice(0, 6);
    let state = released(voted(first, people), { summary: 'first' }, t0);
    state = withMira(state, people.slice(0, 10).map(accountOf));
    for (const token of people.slice(6, 10)) state = vote(state, token, 2);
    const again = analyze(state, later(1));
    expect(again.body).toEqual({ cached: true, report: { summary: 'first' } });
    expect(again.state).toBe(state);
  });

  it('releases a new run once five accounts changed', () => {
    const first = people.slice(0, 6);
    let state = released(voted(first, people), { summary: 'first' }, t0);
    state = withMira(state, people.slice(0, 11).map(accountOf));
    for (const token of people.slice(6, 11)) state = vote(state, token, 2);
    const again = analyze(state, later(1));
    expect(again.body).toMatchObject({ empty: false });
    expect(again.body).not.toHaveProperty('cached');
    expect(again.state.assessmentAnalysis?.finishedAt).toBeUndefined();
  });

  it('releases a new run once the assessment has closed', () => {
    const first = people.slice(0, 6);
    let state = released(voted(first, people), { summary: 'first' }, t0);
    state = action(state, host, {
      kind: 'assessment.status',
      status: 'closed',
    }).state as RoomServiceState;
    const again = analyze(state, later(1));
    expect(again.body).toMatchObject({ empty: false, status: 'closed' });
    expect(again.body).not.toHaveProperty('cached');
  });

  it('keeps no report from a run that is no longer current', () => {
    const first = people.slice(0, 6);
    const state = voted(first, people);
    const reply = analyze(state, t0);
    const { requestId } = reply.body as { requestId: string };
    const withdrawn = withMira(reply.state, first.slice(1).map(accountOf));
    withdrawn.assessmentAnalysis = reply.state.assessmentAnalysis;
    const finished = activityReply(
      {
        action: 'activities.assessment.analysis.finish',
        requestId,
        report: { summary: 'stale' },
      },
      withdrawn,
      server(host),
      true,
      t0 + 1
    );
    expect(finished.body).toEqual({ current: false });
    expect(finished.state.assessmentAnalysisRelease).toBeUndefined();
  });

  it('drops the released report when the meeting ends', () => {
    const state = released(voted(people.slice(0, 6), people), { s: 1 }, t0);
    expect(state.assessmentAnalysisRelease).toBeDefined();
    const ended = endMeetRoom(state, new Date(later(1)).toISOString());
    expect(ended.assessmentAnalysisRelease).toBeUndefined();
  });
});

describe('transport check', () => {
  it('reports a withdrawal between the lease and transport', () => {
    const first = people.slice(0, 6);
    const reply = analyze(voted(first, people), t0);
    const { requestId } = reply.body as { requestId: string };
    const leaseId = crypto.randomUUID();
    const leased = activityReply(
      { action: 'activities.assessment.analysis.dispatch', requestId, leaseId },
      reply.state,
      server(host),
      true,
      t0 + 1
    );
    expect(leased.body).toMatchObject({ ok: true });
    const check = (state: RoomServiceState) =>
      activityReply(
        { action: 'activities.assessment.analysis.check', requestId, leaseId },
        state,
        server(host),
        true,
        t0 + 2
      ).body;
    expect(check(leased.state)).toEqual({ current: true });
    const pending = structuredClone(leased.state);
    pending.miraRoom!.pending = {
      [accountOf(first[0]!)]: {
        requestedAt: t0 + 2,
        meetingId,
        acceptanceRevision: 1,
      },
    };
    expect(check(pending)).toEqual({ current: false });
  });

  it('admits one provider request of a run at a time', () => {
    const reply = analyze(voted(people.slice(0, 6), people), t0);
    const { requestId } = reply.body as { requestId: string };
    const lease = (state: RoomServiceState) =>
      activityReply(
        {
          action: 'activities.assessment.analysis.dispatch',
          requestId,
          leaseId: crypto.randomUUID(),
        },
        state,
        server(host),
        true,
        t0 + 1
      );
    const first = lease(reply.state);
    expect(first.body).toMatchObject({ ok: true });
    expect(lease(first.state).status).toBe(409);
  });
});
