import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ rpc: vi.fn(), session: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    rpc: db.rpc,
    from: () => ({
      select: () => ({
        eq: () => ({ is: () => ({ maybeSingle: db.session }) }),
      }),
    }),
  }),
}));

import {
  beginMeetRoomWithdrawal,
  MEET_ROOM_COMMIT_WINDOW_MS,
  settleMeetRoomWithdrawal,
} from './room-consent-revision';

const meetingId = '00000000-0000-4000-8000-0000000000a1';
const sessionId = '00000000-0000-4000-8000-0000000000a2';
const failure = { data: null, error: { code: '08006' } };
const ok = { data: null, error: null };
const calls = (name: string) =>
  db.rpc.mock.calls.filter(([called]) => called === name);
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  db.session.mockResolvedValue({ data: { id: sessionId }, error: null });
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

it('retries the withdrawal fence a bounded number of times', async () => {
  db.rpc.mockResolvedValueOnce(failure).mockResolvedValueOnce(ok);
  const fenced = beginMeetRoomWithdrawal(meetingId);
  await vi.advanceTimersByTimeAsync(1_000);
  await expect(fenced).resolves.toBe(true);
  expect(calls('fence_meet_ai_room_withdrawal')).toEqual([
    ['fence_meet_ai_room_withdrawal', { p_meeting_id: meetingId }],
    ['fence_meet_ai_room_withdrawal', { p_meeting_id: meetingId }],
  ]);

  db.rpc.mockReset().mockResolvedValue(failure);
  const unfenced = beginMeetRoomWithdrawal(meetingId);
  await vi.advanceTimersByTimeAsync(1_000);
  await expect(unfenced).resolves.toBe(false);
  expect(calls('fence_meet_ai_room_withdrawal')).toHaveLength(3);
  expect(warn).toHaveBeenCalledWith(
    '[meet-ai] room withdrawal fence was not recorded'
  );
});

it('treats a database without the fence as already closed', async () => {
  db.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
  await expect(beginMeetRoomWithdrawal(meetingId)).resolves.toBe(true);
});

it('records the post-withdrawal revision when the fence failed', async () => {
  db.rpc.mockResolvedValueOnce(failure).mockResolvedValueOnce(ok);
  const settle = settleMeetRoomWithdrawal({
    meetingId,
    fenced: false,
    revision: 9,
  });
  expect(await settled(settle, 1_000)).toBe(true);
  expect(calls('note_meet_ai_room_consent_revision')).toEqual([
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
  ['the revision cannot be written', 9],
  ['the room revision is unknown', undefined],
])(
  'waits out the commit window when the fence failed and %s',
  async (_case, revision) => {
    db.rpc.mockResolvedValue(failure);
    const settle = settleMeetRoomWithdrawal({
      meetingId,
      fenced: false,
      revision,
    });
    // Any completion that read the room before the withdrawal carries a
    // deadline inside this window and is refused once it has passed.
    expect(await settled(settle, MEET_ROOM_COMMIT_WINDOW_MS)).toBe(false);
    // The bounded revision retries finish well inside this allowance.
    expect(await settled(settle, 2_500)).toBe(true);
  }
);

it('does not wait when the fence was written', async () => {
  db.rpc.mockResolvedValue(failure);
  const settle = settleMeetRoomWithdrawal({
    meetingId,
    fenced: true,
    revision: 9,
  });
  expect(await settled(settle, 1_000)).toBe(true);
});
