import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type ClassAttendanceEntry,
  saveClassAttendance,
} from './class-attendance-save';

type Lesson = { id: string; starts_at: string; start_timezone: string };
type Mark = { user_id: string; session_id: string | null; notes: string };

const evening = {
  id: 'evening',
  starts_at: '2025-06-10T11:00:00Z',
  start_timezone: 'Asia/Ho_Chi_Minh',
};
const earlyMorning = {
  id: 'early',
  // 06:00 on 10 June in Vietnam, still 9 June in UTC.
  starts_at: '2025-06-09T23:00:00Z',
  start_timezone: 'Asia/Ho_Chi_Minh',
};
const nextMorning = {
  ...earlyMorning,
  id: 'next',
  starts_at: '2025-06-10T23:00:00Z',
};

let lessons: Lesson[];
let marks: Mark[];
let filters: unknown[][];
const rpc = vi.fn();

function query(rows: () => unknown[]) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'gte', 'lt'])
    builder[method] = (...args: unknown[]) => {
      filters.push([method, ...args]);
      return builder;
    };
  // Supabase builders are thenable.
  builder.then = (resolve: (value: unknown) => unknown) =>
    Promise.resolve({ data: rows(), error: null }).then(resolve);
  return builder;
}

const sbAdmin = {
  from: () => query(() => marks),
  schema: () => ({ from: () => query(() => lessons), rpc }),
} as unknown as TypedSupabaseClient;

const entry = (overrides: Partial<ClassAttendanceEntry> = {}) => ({
  date: '2025-06-10',
  notes: '',
  status: 'PRESENT' as const,
  user_id: 'student',
  ...overrides,
});
const save = (...entries: ClassAttendanceEntry[]) =>
  saveClassAttendance({
    actorAuthUid: 'actor',
    entries,
    groupId: 'class',
    sbAdmin,
    wsId: 'workspace',
  });
const saved = () =>
  rpc.mock.calls[0]?.[1].p_payload.map((row: ClassAttendanceEntry) => [
    row.session_id,
    row.status,
  ]);

beforeEach(() => {
  lessons = [evening, nextMorning];
  marks = [];
  filters = [];
  rpc.mockReset().mockResolvedValue({ error: null });
});

describe('saveClassAttendance', () => {
  it("puts a mark without a lesson on the day's only lesson", async () => {
    await expect(save(entry())).resolves.toBeNull();
    expect(saved()).toEqual([['evening', 'PRESENT']]);
    expect(rpc).toHaveBeenCalledWith(
      'admin_save_user_group_attendance_with_audit_actor',
      expect.objectContaining({
        p_actor_auth_uid: 'actor',
        p_date: '2025-06-10',
        p_group_id: 'class',
        p_ws_id: 'workspace',
      })
    );
  });

  it("finds the day in the lesson's own time zone", async () => {
    lessons = [earlyMorning, nextMorning];
    await save(entry());
    expect(saved()).toEqual([['early', 'PRESENT']]);
  });

  it('looks only at scheduled lessons of this class', async () => {
    await save(entry());
    expect(filters).toEqual(
      expect.arrayContaining([
        ['eq', 'ws_id', 'workspace'],
        ['eq', 'group_id', 'class'],
        ['eq', 'status', 'scheduled'],
      ])
    );
  });

  it.each(['PRESENT', 'LATE', 'ABSENT'] as const)(
    'refuses %s without a lesson when the day has several',
    async (status) => {
      lessons = [earlyMorning, evening];
      await expect(save(entry({ status }))).resolves.toMatchObject({
        code: 'ATTENDANCE_LESSON_REQUIRED',
      });
      expect(rpc).not.toHaveBeenCalled();
    }
  );

  it('saves nothing when only one of the marks names no lesson', async () => {
    lessons = [earlyMorning, evening];
    await expect(
      save(entry({ session_id: 'early' }), entry({ user_id: 'other' }))
    ).resolves.toMatchObject({ code: 'ATTENDANCE_LESSON_REQUIRED' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('keeps the named lesson when the day has several', async () => {
    lessons = [earlyMorning, evening];
    await save(entry({ session_id: 'early' }));
    expect(saved()).toEqual([['early', 'PRESENT']]);
  });

  it('can still clear an old mark without a lesson when the day has several', async () => {
    lessons = [earlyMorning, evening];
    await expect(save(entry({ status: 'NONE' }))).resolves.toBeNull();
    expect(saved()).toEqual([[null, 'NONE']]);
  });

  it('accepts a mark for the day when the class has no lesson', async () => {
    lessons = [nextMorning];
    await save(entry());
    expect(saved()).toEqual([[null, 'PRESENT']]);
  });

  it.each([null, 'evening'])(
    'clears both marks of a day with one lesson, named %s',
    async (session_id) => {
      await save(entry({ session_id, status: 'NONE' }));
      expect(saved()).toEqual([
        [null, 'NONE'],
        ['evening', 'NONE'],
      ]);
    }
  );

  it('does not undo a named lesson when the same save clears the day', async () => {
    await save(
      entry({ status: 'NONE' }),
      entry({ session_id: 'evening', status: 'LATE' })
    );
    expect(saved()).toEqual([
      [null, 'NONE'],
      ['evening', 'LATE'],
    ]);
  });

  it('refuses a lesson from another day or class', async () => {
    await expect(save(entry({ session_id: 'next' }))).resolves.toMatchObject({
      code: 'ATTENDANCE_INVALID_LESSON',
    });
    await expect(save(entry({ session_id: 'other' }))).resolves.toMatchObject({
      code: 'ATTENDANCE_INVALID_LESSON',
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('refuses several days in one save', async () => {
    await expect(
      save(entry(), entry({ date: '2025-06-11' }))
    ).resolves.toMatchObject({ code: 'ATTENDANCE_MIXED_DATES' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('keeps the note when none is sent', async () => {
    marks = [
      { notes: 'Old day note', session_id: null, user_id: 'student' },
      { notes: 'Left early', session_id: 'evening', user_id: 'student' },
      { notes: 'Day note', session_id: null, user_id: 'other' },
    ];
    await save(
      entry({ notes: undefined }),
      entry({ notes: undefined, user_id: 'other' }),
      entry({ notes: 'New', user_id: 'third' }),
      entry({ notes: undefined, user_id: 'fourth' })
    );
    expect(
      rpc.mock.calls[0]?.[1].p_payload.map(
        ({ notes }: ClassAttendanceEntry) => notes
      )
    ).toEqual(['Left early', 'Day note', 'New', '']);
  });

  it('reports a failed save', async () => {
    rpc.mockResolvedValue({ error: new Error('refused') });
    await expect(save(entry())).rejects.toThrow('refused');
  });
});
