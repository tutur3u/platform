import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ rpc: vi.fn(), session: vi.fn() }));
vi.mock('server-only', () => ({}));
/** A query builder: awaitable, and abortable like the Supabase client. */
const builder = (result: unknown) => {
  const promise = Promise.resolve(result);
  return Object.assign(promise, { abortSignal: () => promise });
};
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    rpc: (...args: unknown[]) => builder(db.rpc(...args)),
    from: () => ({
      select: () => ({
        eq: () => ({
          is: () => ({
            abortSignal: () => ({ maybeSingle: () => builder(db.session()) }),
          }),
        }),
      }),
    }),
  }),
}));

import {
  beginMeetRoomWithdrawal,
  MEET_ROOM_COMMIT_WINDOW_MS,
  recordMeetRoomConsentRevision,
  settleMeetRoomWithdrawal,
} from './room-consent-revision';

const meetingId = '00000000-0000-4000-8000-0000000000a1';
const sessionId = '00000000-0000-4000-8000-0000000000a2';
const failure = { data: null, error: { code: '08006' } };
const ok = { data: null, error: null };
const never = () => new Promise(() => {});
const calls = (name: string) =>
  db.rpc.mock.calls.filter(([called]) => called === name);
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  db.session.mockReturnValue({ data: { id: sessionId }, error: null });
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  warn.mockRestore();
});

async function settled<T>(promise: Promise<T>, ms: number) {
  let done = false;
  void promise.then(() => {
    done = true;
  });
  await vi.advanceTimersByTimeAsync(ms);
  return done;
}

/** Settles with room revision 9 unless a revision, or undefined, is given. */
const settle = (
  fence: Parameters<typeof settleMeetRoomWithdrawal>[0]['fence'],
  ...revision: [] | [number | undefined]
) =>
  settleMeetRoomWithdrawal({
    meetingId,
    fence,
    revision: revision.length ? revision[0] : 9,
  });
const noted = () => calls('note_meet_ai_room_consent_revision');

it('retries the withdrawal fence a bounded number of times', async () => {
  db.rpc
    .mockReturnValueOnce(failure)
    .mockReturnValueOnce({ data: [sessionId], error: null });
  const fenced = beginMeetRoomWithdrawal(meetingId);
  await vi.advanceTimersByTimeAsync(1_000);
  await expect(fenced).resolves.toEqual([sessionId]);
  expect(calls('fence_meet_ai_room_withdrawal')).toEqual([
    ['fence_meet_ai_room_withdrawal', { p_meeting_id: meetingId }],
    ['fence_meet_ai_room_withdrawal', { p_meeting_id: meetingId }],
  ]);

  db.rpc.mockReset().mockReturnValue(failure);
  const unfenced = beginMeetRoomWithdrawal(meetingId);
  await vi.advanceTimersByTimeAsync(1_000);
  await expect(unfenced).resolves.toBeNull();
  expect(calls('fence_meet_ai_room_withdrawal')).toHaveLength(3);
  expect(warn).toHaveBeenCalledWith(
    '[meet-ai] room withdrawal fence was not recorded',
    { code: '08006' }
  );
});

it('abandons a hanging fence within its time budget', async () => {
  db.rpc.mockImplementation(never);
  const fenced = beginMeetRoomWithdrawal(meetingId);
  expect(await settled(fenced, 3_000)).toBe(true);
  await expect(fenced).resolves.toBeNull();
  expect(calls('fence_meet_ai_room_withdrawal').length).toBeLessThanOrEqual(3);
  expect(warn).toHaveBeenCalledWith(
    '[meet-ai] room withdrawal fence was not recorded',
    { code: 'timeout' }
  );
});

it('reports a database without the fence', async () => {
  db.rpc.mockReturnValue({ data: null, error: { code: 'PGRST202' } });
  await expect(beginMeetRoomWithdrawal(meetingId)).resolves.toBe('all');
});

it('still records the revision when the fence was reported missing', async () => {
  // A stale API schema cache can report the fence missing while completions
  // still reach the database, so the note is never skipped.
  db.rpc.mockReturnValue(ok);
  expect(await settled(settle('all'), 0)).toBe(true);
  expect(noted()).toEqual([
    [
      'note_meet_ai_room_consent_revision',
      { p_session_id: sessionId, p_revision: 9 },
    ],
  ]);
});

it('waits after a missing fence when the revision write fails', async () => {
  db.rpc.mockReturnValue(failure);
  const done = settle('all');
  expect(await settled(done, MEET_ROOM_COMMIT_WINDOW_MS)).toBe(false);
  expect(await settled(done, 3_000)).toBe(true);
});

it('waits after a missing fence when the room revision is unknown', async () => {
  const done = settle('all', undefined);
  expect(await settled(done, MEET_ROOM_COMMIT_WINDOW_MS)).toBe(false);
  expect(await settled(done, 3_000)).toBe(true);
});

it('does not wait when neither the fence nor the note exists', async () => {
  db.rpc.mockReturnValue({ data: null, error: { code: 'PGRST202' } });
  expect(await settled(settle('all'), 0)).toBe(true);
  expect(noted()).toHaveLength(1);
});

it('records the post-withdrawal revision when the fence failed', async () => {
  db.rpc.mockReturnValueOnce(failure).mockReturnValueOnce(ok);
  expect(await settled(settle(null), 1_000)).toBe(true);
  expect(noted()).toEqual([
    [
      'note_meet_ai_room_consent_revision',
      { p_session_id: sessionId, p_revision: 9 },
    ],
    [
      'note_meet_ai_room_consent_revision',
      { p_session_id: sessionId, p_revision: 9 },
    ],
  ]);
});

it.each([
  ['the revision cannot be written', 9, () => failure],
  ['the revision write hangs', 9, never],
  ['the room revision is unknown', undefined, () => failure],
])(
  'waits out the commit window when the fence failed and %s',
  async (_case, revision, note) => {
    db.rpc.mockImplementation(note);
    const done = settle(null, revision);
    // Any completion that read the room before the withdrawal carries a
    // deadline inside this window and is refused once it has passed. The
    // bounded revision write adds at most its three-second budget.
    expect(await settled(done, MEET_ROOM_COMMIT_WINDOW_MS)).toBe(false);
    expect(await settled(done, 2_000 + 3_500)).toBe(true);
  }
);

it('does not wait when the fence covers the open session', async () => {
  db.rpc.mockReturnValue(failure);
  expect(await settled(settle([sessionId]), 1_000)).toBe(true);
  expect(warn).toHaveBeenCalledWith(
    '[meet-ai] room withdrawal revision was not recorded',
    { code: '08006' }
  );
});

it('waits for a session that opened after the fence', async () => {
  db.rpc.mockReturnValue(failure);
  const done = settle(['00000000-0000-4000-8000-0000000000a3']);
  expect(await settled(done, MEET_ROOM_COMMIT_WINDOW_MS)).toBe(false);
  expect(await settled(done, 3_000)).toBe(true);
});

it('waits when the open session cannot be read, even after a fence', async () => {
  db.session.mockReturnValue({ data: null, error: { code: '08006' } });
  const done = settle([sessionId]);
  expect(await settled(done, MEET_ROOM_COMMIT_WINDOW_MS)).toBe(false);
  expect(await settled(done, 3_000)).toBe(true);
  expect(warn).toHaveBeenCalledWith(
    '[meet-ai] room withdrawal session was not read',
    { code: '08006' }
  );
});

it('does not wait when no session is open', async () => {
  db.session.mockReturnValue({ data: null, error: null });
  expect(await settled(settle(null), 0)).toBe(true);
  expect(db.rpc).not.toHaveBeenCalled();
});

it('records a revision outside a withdrawal without waiting on a hang', async () => {
  db.rpc.mockImplementation(never);
  const done = recordMeetRoomConsentRevision({ meetingId, revision: 7 });
  expect(await settled(done, 1_500)).toBe(true);
  expect(warn).toHaveBeenCalledWith(
    '[meet-ai] room consent revision was not recorded',
    { code: 'timeout' }
  );
});
