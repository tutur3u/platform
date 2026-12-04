import { describe, expect, it } from 'vitest';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import { createMeetRoomSnapshot } from './room';
import {
  applyRoomPolls,
  exportPollJson,
  type PollsView,
  projectPollsForUser,
  type RoomPoll,
} from './room-polls';
import type { RoomServiceState } from './room-service';

const hostId = '11111111-1111-4111-8111-111111111111';
const memberId = '33333333-3333-4333-8333-333333333333';
const optionA = '66666666-6666-4666-8666-666666666666';
const base = meetRealtimeTokenPayloadSchema.parse({
  admission: 'open',
  exp: 2_000_000_000,
  limits: {
    maxRoomDurationSeconds: 7200,
    video: {
      defaultCameraEnabled: false,
      maxFrameRate: 24,
      maxHeight: 720,
      maxWidth: 1280,
    },
  },
  meetingId: '7f2a528e-3bff-40ee-bfda-5b944ad03ed8',
  role: 'speaker',
  roomId: 'room-archive',
  userId: memberId,
  accountId: memberId,
  wsId: '22222222-2222-4222-8222-222222222222',
});
const host = {
  ...base,
  role: 'host' as const,
  userId: hostId,
  accountId: hostId,
};
const member = base;

function makePoll(id: string, overrides: Partial<RoomPoll> = {}): RoomPoll {
  return {
    id,
    status: 'active',
    question: `Question ${id}`,
    anonymous: false,
    resultsVisible: false,
    type: 'single_choice',
    options: [
      { id: optionA, label: 'A' },
      { id: '77777777-7777-4777-8777-777777777777', label: 'B' },
    ],
    responses: [
      {
        userId: memberId,
        displayName: 'Member',
        response: { type: 'single_choice', optionId: optionA },
      },
    ],
    ...overrides,
  } as RoomPoll;
}

const ids = {
  live: '55555555-5555-4555-8555-555555555551',
  ended: '55555555-5555-4555-8555-555555555552',
  ended2: '55555555-5555-4555-8555-555555555553',
  draft: '55555555-5555-4555-8555-555555555554',
};

function room(polls: RoomPoll[]): RoomServiceState {
  return {
    ...createMeetRoomSnapshot(),
    polls,
    presence: {
      [memberId]: {
        accountId: memberId,
        userId: memberId,
        displayName: 'Member',
        joinedAt: '2026-12-04T00:00:00.000Z',
        lastSeenAt: '2026-12-04T00:00:00.000Z',
        media: {
          audioEnabled: false,
          videoEnabled: false,
          screenEnabled: false,
        },
        role: 'speaker',
      },
    },
  } as RoomServiceState;
}

const stored = (state: RoomServiceState, id: string) =>
  state.polls?.find((poll) => poll.id === id);

describe('room poll archiving', () => {
  it('lets a host archive and unarchive a poll, keeping its responses', () => {
    const state = room([makePoll(ids.ended, { status: 'closed' })]);
    const archived = applyRoomPolls(
      state,
      host,
      { action: 'poll.archive', pollId: ids.ended },
      1000
    );
    expect(archived.status).toBeUndefined();
    expect(stored(archived.state, ids.ended)).toMatchObject({
      status: 'closed',
      archivedAt: 1000,
      archivedBy: hostId,
    });
    expect(stored(archived.state, ids.ended)?.responses).toHaveLength(1);
    expect(archived.messages).toEqual([
      { type: 'polls.changed', pollId: ids.ended, archived: true },
    ]);
    // Archiving again changes nothing.
    const again = applyRoomPolls(archived.state, host, {
      action: 'poll.archive',
      pollId: ids.ended,
    });
    expect(again.state).toBe(archived.state);

    const restored = applyRoomPolls(archived.state, host, {
      action: 'poll.unarchive',
      pollId: ids.ended,
    });
    const poll = stored(restored.state, ids.ended);
    expect(poll?.archivedAt).toBeUndefined();
    expect(poll?.archivedBy).toBeUndefined();
    expect(poll?.status).toBe('closed');
    expect(poll?.responses).toHaveLength(1);
    expect(restored.messages).toEqual([
      { type: 'polls.changed', pollId: ids.ended, archived: false },
    ]);
  });

  it('lets a granted room admin archive', () => {
    const admin = { ...member, roomAdmin: true };
    const result = applyRoomPolls(
      room([makePoll(ids.ended, { status: 'closed' })]),
      admin,
      { action: 'poll.archive', pollId: ids.ended }
    );
    expect(result.status).toBeUndefined();
    expect(stored(result.state, ids.ended)?.archivedAt).toBeTypeOf('number');
  });

  it('refuses archive, unarchive and bulk archive to non-admins with 403', () => {
    const state = room([
      makePoll(ids.ended, { status: 'closed' }),
      makePoll(ids.ended2, { status: 'closed', archivedAt: 5 }),
    ]);
    for (const command of [
      { action: 'poll.archive', pollId: ids.ended },
      { action: 'poll.unarchive', pollId: ids.ended2 },
      { action: 'poll.archive_ended' },
    ] as const) {
      const result = applyRoomPolls(state, member, command);
      expect(result.status).toBe(403);
      expect(result.state).toBe(state);
    }
    const guest = { ...member, guest: true as const };
    expect(
      applyRoomPolls(state, guest, {
        action: 'poll.archive',
        pollId: ids.ended,
      }).status
    ).toBe(403);
  });

  it('closes a live poll when archiving it, without sharing hidden results', () => {
    const state = room([makePoll(ids.live)]);
    const result = applyRoomPolls(state, host, {
      action: 'poll.archive',
      pollId: ids.live,
    });
    expect(stored(result.state, ids.live)).toMatchObject({
      status: 'closed',
      resultsWithheld: true,
    });
    expect(result.messages).toEqual([
      {
        type: 'polls.changed',
        pollId: ids.live,
        archived: true,
        status: 'closed',
      },
    ]);
    const polls = result.state.polls ?? [];
    const [participantView] = projectPollsForUser(polls, memberId, false);
    expect(participantView?.results).toBeNull();
    expect(participantView).not.toHaveProperty('resultsWithheld');
    expect(participantView).not.toHaveProperty('archivedBy');
    const [hostView] = projectPollsForUser(polls, hostId, true);
    expect(hostView?.results?.responseCount).toBe(1);
    expect(hostView).not.toHaveProperty('archivedBy');
    expect(JSON.stringify(exportPollJson(polls[0]!))).not.toContain(hostId);

    // Unarchiving keeps the results withheld; reopening clears the hold.
    const restored = applyRoomPolls(result.state, host, {
      action: 'poll.unarchive',
      pollId: ids.live,
    });
    expect(
      projectPollsForUser(restored.state.polls ?? [], memberId, false)[0]
        ?.results
    ).toBeNull();
    const reopened = applyRoomPolls(restored.state, host, {
      action: 'poll.reopen',
      pollId: ids.live,
    });
    expect(stored(reopened.state, ids.live)?.resultsWithheld).toBeUndefined();
  });

  it('keeps a withheld analysis out of the participant and manager room views', () => {
    const state = room([
      makePoll(ids.live, {
        analysis: {
          data: {
            summary: 'Manager analysis',
            clusters: [],
            trends: [],
            misconceptions: [],
            strengths: [],
            gaps: [],
            highlights: [],
            nextSteps: [],
            illustration: null,
          },
          answerCount: 1,
          answerHash: 'test',
          generatedAt: 1,
          shared: true,
          revealed: [],
        },
      }),
    ]);
    const result = applyRoomPolls(state, host, {
      action: 'poll.archive',
      pollId: ids.live,
    });
    const polls = result.state.polls ?? [];
    const [participantView] = projectPollsForUser(polls, memberId, false);
    const [hostView] = projectPollsForUser(polls, hostId, true);
    expect(participantView?.analysis).toBeUndefined();
    expect(hostView?.roomAnalysis).toBeUndefined();
    expect(hostView?.analysis?.data.summary).toBe('Manager analysis');
  });

  it.each([true, false])(
    'shares withheld results without reopening (archived: %s)',
    (archived) => {
      const archivedPoll = applyRoomPolls(room([makePoll(ids.live)]), host, {
        action: 'poll.archive',
        pollId: ids.live,
      });
      const state = archived
        ? archivedPoll.state
        : applyRoomPolls(archivedPoll.state, host, {
            action: 'poll.unarchive',
            pollId: ids.live,
          }).state;
      const result = applyRoomPolls(state, host, {
        action: 'poll.visibility',
        pollId: ids.live,
        resultsVisible: true,
      });
      const poll = stored(result.state, ids.live);
      expect(poll).toMatchObject({ status: 'closed', resultsVisible: true });
      expect(poll?.resultsWithheld).toBeUndefined();
      expect(Boolean(poll?.archivedAt)).toBe(archived);
      expect(
        projectPollsForUser(result.state.polls ?? [], memberId, false)[0]
          ?.results?.responseCount
      ).toBe(1);
      expect(result.messages).toEqual([
        { type: 'polls.changed', pollId: ids.live, resultsVisible: true },
      ]);
    }
  );

  it('keeps shared results visible to participants once archived', () => {
    const shared = room([makePoll(ids.live, { resultsVisible: true })]);
    const result = applyRoomPolls(shared, host, {
      action: 'poll.archive',
      pollId: ids.live,
    });
    expect(
      projectPollsForUser(result.state.polls ?? [], memberId, false)[0]?.results
        ?.responseCount
    ).toBe(1);
  });

  it('rejects a submission to an archived poll', () => {
    const state = room([
      makePoll(ids.ended, { status: 'active', archivedAt: 5, responses: [] }),
    ]);
    const result = applyRoomPolls(state, member, {
      action: 'poll.vote',
      pollId: ids.ended,
      response: { type: 'single_choice', optionId: optionA },
    });
    expect(result.status).toBe(409);
    expect(result.body).toMatchObject({ code: 'poll_archived' });
    expect(result.state).toBe(state);
  });

  it('refuses to launch, reopen or reshare an archived poll', () => {
    const state = room([
      makePoll(ids.ended, { status: 'closed', archivedAt: 5 }),
      makePoll(ids.draft, { status: 'draft', archivedAt: 5, responses: [] }),
    ]);
    for (const command of [
      { action: 'poll.reopen', pollId: ids.ended },
      { action: 'poll.launch', pollId: ids.draft },
      {
        action: 'poll.visibility',
        pollId: ids.ended,
        resultsVisible: true,
      },
    ] as const)
      expect(applyRoomPolls(state, host, command).status).toBe(409);
    // Deleting an archived poll still works.
    expect(
      applyRoomPolls(state, host, { action: 'poll.delete', pollId: ids.ended })
        .status
    ).toBeUndefined();
  });

  it('archives only ended polls in bulk', () => {
    const state = room([
      makePoll(ids.live),
      makePoll(ids.ended, { status: 'closed' }),
      makePoll(ids.ended2, { status: 'closed' }),
      makePoll(ids.draft, { status: 'draft', responses: [] }),
    ]);
    const result = applyRoomPolls(
      state,
      host,
      { action: 'poll.archive_ended' },
      2000
    );
    expect(result.body).toEqual({ archived: 2 });
    expect(stored(result.state, ids.ended)?.archivedAt).toBe(2000);
    expect(stored(result.state, ids.ended2)?.archivedAt).toBe(2000);
    expect(stored(result.state, ids.live)?.archivedAt).toBeUndefined();
    expect(stored(result.state, ids.draft)?.archivedAt).toBeUndefined();
    expect(result.messages).toHaveLength(2);

    const none = applyRoomPolls(result.state, host, {
      action: 'poll.archive_ended',
    });
    expect(none.body).toEqual({ archived: 0 });
    expect(none.state).toBe(result.state);
  });

  it('lists archived polls to participants with the archive time', () => {
    const state = room([
      makePoll(ids.ended, { status: 'closed', archivedAt: 5 }),
      makePoll(ids.draft, { status: 'draft', archivedAt: 5, responses: [] }),
    ]);
    const view = applyRoomPolls(state, member, { action: 'poll.list' })
      .body as PollsView;
    expect(view.polls.map((poll) => [poll.id, poll.archivedAt])).toEqual([
      [ids.ended, 5],
    ]);
  });

  it('treats polls stored before archiving existed as not archived', () => {
    const legacy = makePoll(ids.ended, { status: 'closed' });
    expect('archivedAt' in legacy).toBe(false);
    const [view] = projectPollsForUser([legacy], memberId, false);
    expect(view?.archivedAt).toBeUndefined();
    expect(view?.results?.responseCount).toBe(1);
  });
});
