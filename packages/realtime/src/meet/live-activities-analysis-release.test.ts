import { describe, expect, it } from 'vitest';
import {
  ASSESSMENT_ANALYSIS_LIMITS,
  activityReply,
  assessmentAnalysisRead,
} from './live-activities-analysis';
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
function opened(
  tokens: readonly (typeof guest)[],
  withWrittenAnswer = false
): RoomServiceState {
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
      ...(withWrittenAnswer ? [{ prompt: 'Explain', kind: 'short' }] : []),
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

function prepareRun(reply: ReturnType<typeof analyze>, now: number) {
  const { requestId } = reply.body as { requestId: string };
  const prepared = activityReply(
    { action: 'activities.assessment.analysis.prepare', requestId },
    reply.state,
    server(host),
    true,
    now
  );
  return { ...prepared, requestId };
}

/** Reserves a run and finishes it with this report. */
function released(state: RoomServiceState, report: unknown, now: number) {
  const reply = prepareRun(analyze(state, now), now);
  const finished = activityReply(
    {
      action: 'activities.assessment.analysis.finish',
      requestId: reply.requestId,
      report,
    },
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
    const body = prepareRun(analyze(state, t0), t0).body as {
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
    expect(again.body).toMatchObject({ requestId: expect.any(String) });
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
    expect(prepareRun(again, later(1)).body).toMatchObject({
      empty: false,
      status: 'closed',
    });
    expect(again.body).not.toHaveProperty('cached');
  });

  it('uses the closure exemption only once when an assessment reopens', () => {
    const first = people.slice(0, 6);
    const late = people[6]!;
    let state = released(voted(first), { summary: 'open report' }, t0);
    state = action(state, host, {
      kind: 'assessment.status',
      status: 'closed',
    }).state;
    state = released(state, { summary: 'closed report' }, later(1));

    state = action(state, host, {
      kind: 'assessment.status',
      status: 'open',
    }).state;
    state = vote(state, first[0]!, 1);
    const refreshed = { summary: 'refreshed open report' };
    state = released(state, refreshed, later(2));

    state = withMira(
      {
        ...state,
        presence: {
          ...state.presence,
          [late.userId]: createMeetPresence(late, new Date(time).toISOString()),
        },
      },
      [...first, late].map(accountOf)
    );
    state = vote(state, late, 2);
    expect(analyze(state, later(3)).body).toEqual({
      cached: true,
      report: refreshed,
    });

    state = action(state, host, {
      kind: 'assessment.status',
      status: 'closed',
    }).state;
    expect(analyze(state, later(3)).body).toEqual({
      cached: true,
      report: refreshed,
    });
  });

  it('keeps no report from a run that is no longer current', () => {
    const first = people.slice(0, 6);
    const state = voted(first, people);
    const reply = prepareRun(analyze(state, t0), t0);
    const { requestId } = reply;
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
    expect(finished.body).toEqual({ current: false, reason: 'consent' });
    expect(finished.state.assessmentAnalysisRelease).toBeUndefined();
  });

  it('drops the released report when the meeting ends', () => {
    const state = released(voted(people.slice(0, 6), people), { s: 1 }, t0);
    expect(state.assessmentAnalysisRelease).toBeDefined();
    const ended = endMeetRoom(state, new Date(later(1)).toISOString());
    expect(ended.assessmentAnalysisRelease).toBeUndefined();
    expect(ended.assessmentAnalysis).toBeUndefined();
    expect(ended.liveActivities).toBeUndefined();
  });

  it('evicts a report when a contributor withdraws below the release threshold', () => {
    const first = people.slice(0, 6);
    const state = released(voted(first, people), { summary: 'first' }, t0);
    const withdrawn = withMira(state, first.slice(1).map(accountOf));
    const again = analyze(withdrawn, later(1));
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'MIRA_ROOM_CONSENT_REQUIRED' });
    expect(again.body).not.toHaveProperty('report');
    expect(again.state.assessmentAnalysisRelease?.report).toBeUndefined();
    expect(analyze(again.state, later(2)).status).toBe(409);
  });

  it('does not reuse a report for the same contributor under a new revision', () => {
    const first = people.slice(0, 6);
    let state = released(voted(first, people), { summary: 'first' }, t0);
    const author = first[0]!;
    const id = accountOf(author);
    state.miraRoom!.choices[id] = {
      ...state.miraRoom!.choices[id]!,
      revision: 2,
    };
    state = vote(state, author, 1);
    const again = analyze(state, later(1));
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'MIRA_ROOM_CONSENT_REQUIRED' });
    expect(again.state.assessmentAnalysisRelease?.report).toBeUndefined();
  });

  it('evicts the report on the same turn that replaces a contributing vote', () => {
    const first = people.slice(0, 6);
    const state = released(voted(first), { summary: 'first' }, t0);
    const updated = vote(state, first[0]!, 1);
    expect(updated.assessmentAnalysisRelease?.report).toBeUndefined();
    expect(updated.assessmentAnalysisRelease?.sources).toEqual(
      state.assessmentAnalysisRelease?.sources
    );
  });

  it('starts a new run after a contributor edits under the same choice', () => {
    const first = people.slice(0, 6);
    const state = released(voted(first), { summary: 'first' }, t0);
    const again = analyze(vote(state, first[0]!, 1), later(1));
    expect(again.status).toBeUndefined();
    expect(again.body).toHaveProperty('requestId');
  });

  it('can reuse a report with only exact revision keys and withholds a refresh after an edit', () => {
    const first = people.slice(0, 6);
    const state = released(voted(first), { summary: 'first' }, t0);
    delete state.assessmentAnalysisRelease!.responseSlots;

    expect(analyze(state, later(1)).body).toEqual({
      cached: true,
      report: { summary: 'first' },
    });
    const again = analyze(vote(state, first[0]!, 1), later(1));
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({
      code: 'ASSESSMENT_ANALYSIS_NEEDS_MORE_ANSWERS',
    });
  });

  it('invalidates the cached report if a contributing response drops out', () => {
    const state = released(voted(people.slice(0, 6)), { summary: 'first' }, t0);
    state.liveActivities!.assessment.responses.shift();
    const again = analyze(state, later(1));
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({
      code: 'ASSESSMENT_ANALYSIS_NEEDS_MORE_ANSWERS',
    });
    expect(again.state.assessmentAnalysisRelease?.report).toBeUndefined();
  });
});

describe('written answer window', () => {
  /** An open assessment with one keyed choice and one short answer. */
  function openedWritten(tokens: readonly (typeof guest)[]) {
    return withMira(opened(tokens, true), tokens.map(accountOf));
  }

  function answer(state: RoomServiceState, token: typeof guest, text: string) {
    const item = state.liveActivities!.assessment.items[1]!;
    return action(
      state,
      token,
      { kind: 'assessment.submit', itemId: item.id, answer: text },
      1000
    ).state as RoomServiceState;
  }

  it('refuses a fresh run when the window drops an answer and all authors are still read', () => {
    const { answersPerItem } = ASSESSMENT_ANALYSIS_LIMITS;
    const target = person();
    const pusher = person();
    const fillers = Array.from({ length: answersPerItem - 1 }, person);
    const crowd = [target, ...fillers, pusher];
    let state = openedWritten(crowd);
    // Everyone votes, so each account stays read through the choice alone.
    for (const token of crowd) state = vote(state, token, 0);
    // The target answers first; the window then holds exactly 60 answers.
    state = answer(state, target, 'target answer');
    for (const token of fillers) state = answer(state, token, 'filler');
    state = released(state, { summary: 'first' }, t0);
    // One more answer from an account already read evicts the target's.
    state = answer(state, pusher, 'pusher');
    const read = assessmentAnalysisRead(state, meetingId);
    expect(read.sources).toEqual(state.assessmentAnalysisRelease?.sources);
    expect(read.input).toMatchObject({
      items: [
        expect.anything(),
        { answers: [...fillers.map(() => 'filler'), 'pusher'] },
      ],
    });
    const again = analyze(state, later(1));
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({
      code: 'ASSESSMENT_ANALYSIS_NEEDS_MORE_ANSWERS',
    });
    expect(again.body).not.toHaveProperty('requestId');
    expect(again.state.assessmentAnalysisRelease?.report).toBeUndefined();
  });

  it('starts a new run when a read answer is edited in place', () => {
    const { answersPerItem } = ASSESSMENT_ANALYSIS_LIMITS;
    const crowd = Array.from({ length: answersPerItem }, person);
    let state = openedWritten(crowd);
    for (const token of crowd) state = vote(state, token, 0);
    for (const token of crowd) state = answer(state, token, 'first');
    state = released(state, { summary: 'first' }, t0);
    state = answer(state, crowd[0]!, 'edited');
    const again = analyze(state, later(1));
    expect(again.status).toBeUndefined();
    expect(again.body).toHaveProperty('requestId');
  });
});

describe('transport check', () => {
  it('reports a withdrawal between the lease and transport', () => {
    const first = people.slice(0, 6);
    const reply = prepareRun(analyze(voted(first, people), t0), t0);
    const { requestId } = reply;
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
    const reply = prepareRun(
      analyze(voted(people.slice(0, 6), people), t0),
      t0
    );
    const { requestId } = reply;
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
