import { describe, expect, it } from 'vitest';
import type { ProjectedPoll } from '../../../../../realtime/src/meet/room-polls';
import {
  applyPollPatch,
  fencePollRead,
  type PollChangedMessage,
  pollFenceSeq,
  recordPollFence,
} from './polls-client';

type View = Parameters<typeof applyPollPatch>[0] & object;

const report = { data: { summary: 'Most answers name the cell wall.' } };
const poll = (id: string, extra: Partial<ProjectedPoll> = {}) =>
  ({
    id,
    status: 'closed',
    resultsVisible: true,
    results: { total: 2 },
    analysis: report,
    roomAnalysis: report,
    ...extra,
  }) as unknown as ProjectedPoll;
const viewOf = (canManage: boolean, polls: ProjectedPoll[]) =>
  ({ canManage, polls }) as unknown as View;
const changed = (event: Partial<PollChangedMessage>) =>
  ({ type: 'polls.changed', pollId: 'a', ...event }) as PollChangedMessage;

describe('applyPollPatch', () => {
  it('drops the participants report at once when the host unshares it', () => {
    const unshared = changed({ analysisWithdrawn: true });
    const participant = applyPollPatch(viewOf(false, [poll('a')]), unshared);
    expect(participant?.polls[0]?.analysis).toBeUndefined();
    // The manager keeps their own report; only the participants' copy goes.
    const manager = applyPollPatch(viewOf(true, [poll('a')]), unshared);
    expect(manager?.polls[0]?.analysis).toBe(report);
    expect(manager?.polls[0]?.roomAnalysis).toBeUndefined();
  });

  it('keeps a cached draft until a read brings the launched poll', () => {
    const draft = viewOf(true, [poll('a', { status: 'draft' })]);
    expect(applyPollPatch(draft, changed({ status: 'active' }))).toBe(draft);
  });

  it('leaves the report alone for a change that withdraws nothing', () => {
    const current = viewOf(false, [poll('a')]);
    expect(applyPollPatch(current, changed({}))).toBe(current);
  });

  it('hides the answer key, results and report from participants on reopen', () => {
    const keyed = poll('a', {
      modelAnswer: 'KEY',
      quizMeta: { timeLimitSec: 30, points: 5, correctOptionIds: ['x'] },
      resultsVisible: false,
    } as Partial<ProjectedPoll>);
    const reopened = applyPollPatch(
      viewOf(false, [keyed]),
      changed({ status: 'active' })
    )?.polls[0] as ProjectedPoll & { modelAnswer?: string };
    expect(reopened.status).toBe('active');
    expect(reopened.modelAnswer).toBeUndefined();
    expect(reopened.quizMeta).toEqual({ timeLimitSec: 30, points: 5 });
    expect(reopened.results).toBeNull();
    expect(reopened.analysis).toBeUndefined();
  });
});

describe('fencePollRead', () => {
  it('keeps a withdrawal over a read that started before it', () => {
    const meetingId = 'meeting-fence';
    const started = pollFenceSeq();
    // A read is in flight; the host unshares the report and deletes a poll.
    recordPollFence(meetingId, changed({ analysisWithdrawn: true }));
    recordPollFence(meetingId, changed({ pollId: 'gone', deleted: true }));
    const stale = viewOf(false, [poll('a'), poll('b'), poll('gone')]);

    const fenced = fencePollRead(meetingId, started, stale);
    expect(fenced.polls.map(({ id }) => id)).toEqual(['a', 'b']);
    expect(fenced.polls[0]?.analysis).toBeUndefined();
    // Polls the withdrawal did not touch come from the read.
    expect(fenced.polls[1]).toBe(stale.polls[1]);

    // A read that started after the withdrawal is the room's own answer.
    const fresh = viewOf(false, [poll('a', { analysis: undefined })]);
    expect(fencePollRead(meetingId, pollFenceSeq(), fresh)).toBe(fresh);
  });

  it('fences the first read too, with nothing cached yet', () => {
    const meetingId = 'meeting-first-read';
    const started = pollFenceSeq();
    recordPollFence(meetingId, changed({ resultsVisible: false }));
    const open = poll('a', { status: 'active' });
    const fenced = fencePollRead(meetingId, started, viewOf(false, [open]));
    expect(fenced.polls[0]?.results).toBeNull();
    expect(fenced.polls[0]?.analysis).toBeUndefined();
  });

  it('fences a reopen so an older read cannot restore the closed poll', () => {
    const meetingId = 'meeting-reopen';
    const started = pollFenceSeq();
    recordPollFence(meetingId, changed({ status: 'active' }));
    const closed = poll('a', {
      modelAnswer: 'KEY',
      resultsVisible: false,
    } as Partial<ProjectedPoll>);
    const host = fencePollRead(meetingId, started, viewOf(true, [closed]));
    // The host keeps the key; the preview derives from the active status.
    expect(host.polls[0]?.status).toBe('active');
    expect(host.polls[0]?.roomAnalysis).toBeUndefined();
    const guest = fencePollRead(meetingId, started, viewOf(false, [closed]))
      .polls[0] as ProjectedPoll & { modelAnswer?: string };
    expect(guest.modelAnswer).toBeUndefined();
    expect(guest.results).toBeNull();
  });

  it('replays only the hiding half, so a later reveal waits for the re-read', () => {
    const meetingId = 'meeting-reversal';
    const started = pollFenceSeq();
    recordPollFence(meetingId, changed({ status: 'active' }));
    recordPollFence(meetingId, changed({ status: 'closed' }));
    recordPollFence(meetingId, changed({ resultsVisible: true }));
    const closed = poll('a', {
      modelAnswer: 'KEY',
      resultsVisible: false,
    } as Partial<ProjectedPoll>);
    for (const canManage of [false, true]) {
      const fenced = fencePollRead(
        meetingId,
        started,
        viewOf(canManage, [closed])
      ).polls[0] as ProjectedPoll & { modelAnswer?: string };
      expect(fenced.status).toBe('active');
      expect(fenced.resultsVisible).toBe(false);
    }
    const guest = fencePollRead(meetingId, started, viewOf(false, [closed]))
      .polls[0] as ProjectedPoll & { modelAnswer?: string };
    expect(guest.modelAnswer).toBeUndefined();
    expect(guest.results).toBeNull();
  });

  it('records status and visibility changes, and leaves a read alone without a withdrawal', () => {
    const meetingId = 'meeting-votes';
    const before = pollFenceSeq();
    recordPollFence(meetingId, changed({}));
    expect(pollFenceSeq()).toBe(before);
    recordPollFence(meetingId, changed({ status: 'closed' }));
    recordPollFence(meetingId, changed({ resultsVisible: true }));
    expect(pollFenceSeq()).toBe(before + 2);
    const read = viewOf(false, [poll('a', { status: 'active' })]);
    expect(fencePollRead(meetingId, before, read)).toBe(read);
    recordPollFence(meetingId, changed({ resultsVisible: false }));
    expect(pollFenceSeq()).toBe(before + 3);
    expect(fencePollRead(meetingId, before, read)).not.toBe(read);
  });
});
