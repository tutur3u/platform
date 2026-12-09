import { describe, expect, it, vi } from 'vitest';
import {
  canRetryNotes,
  generateMissingNotes,
  missingNotesSessions,
  NOTES_RETRY_GRACE_MS,
  retryableNotesSessions,
} from './missing-notes';

const now = Date.parse('2026-12-04T02:00:00Z');
const at = (msAgo: number) => new Date(now - msAgo).toISOString();
const session = (
  id: string,
  notes_status: string,
  extra: { ended_at?: string | null; notes_started_at?: string | null } = {}
) => ({ id, notes_status, ended_at: 'x', notes_started_at: null, ...extra });

describe('missing notes', () => {
  it('lists every ended session without completed notes, never the live one', () => {
    const sessions = [
      session('done', 'completed'),
      session('failed', 'failed'),
      session('pending', 'pending'),
      session('live', 'pending', { ended_at: null }),
    ];
    expect(missingNotesSessions(sessions).map(({ id }) => id)).toEqual([
      'failed',
      'pending',
    ]);
  });

  it("counts the viewer's own unfinished session only once the room closed", () => {
    const sessions = [
      { ...session('mine', 'pending', { ended_at: null }), user_id: 'me' },
      { ...session('theirs', 'pending', { ended_at: null }), user_id: 'other' },
      {
        ...session('mine-done', 'completed', { ended_at: null }),
        user_id: 'me',
      },
      session('ended', 'failed'),
    ];
    expect(missingNotesSessions(sessions).map(({ id }) => id)).toEqual([
      'ended',
    ]);
    expect(missingNotesSessions(sessions, 'me').map(({ id }) => id)).toEqual([
      'mine',
      'ended',
    ]);
  });

  it('finishes the closed-room host session along with ended ones', async () => {
    const finish = vi.fn().mockResolvedValue(undefined);
    const sessions = [
      { ...session('mine', 'pending', { ended_at: null }), user_id: 'me' },
      session('ended', 'failed'),
    ];
    await generateMissingNotes(sessions, now, finish, 'me');
    expect(finish.mock.calls.map(([id]) => id)).toEqual(['mine', 'ended']);
    finish.mockClear();
    await generateMissingNotes(sessions, now, finish);
    expect(finish.mock.calls.map(([id]) => id)).toEqual(['ended']);
  });

  it('holds a processing session until its grace period ends', () => {
    expect(
      canRetryNotes(
        session('a', 'processing', { notes_started_at: at(1_000) }),
        now
      )
    ).toBe(false);
    expect(
      canRetryNotes(
        session('a', 'processing', {
          notes_started_at: at(NOTES_RETRY_GRACE_MS),
        }),
        now
      )
    ).toBe(true);
    expect(canRetryNotes(session('a', 'processing'), now)).toBe(false);
    expect(canRetryNotes(session('a', 'failed'), now)).toBe(true);
  });

  it('generates notes for each retryable session one at a time', async () => {
    const order: string[] = [];
    let inFlight = 0;
    const finish = vi.fn(async (id: string) => {
      inFlight += 1;
      expect(inFlight).toBe(1);
      await Promise.resolve();
      order.push(id);
      inFlight -= 1;
    });
    const sessions = [
      session('one', 'failed'),
      session('busy', 'processing', { notes_started_at: at(1_000) }),
      session('two', 'pending'),
      session('done', 'completed'),
    ];
    expect(retryableNotesSessions(sessions, now).map(({ id }) => id)).toEqual([
      'one',
      'two',
    ]);
    await generateMissingNotes(sessions, now, finish);
    expect(order).toEqual(['one', 'two']);
  });
});
