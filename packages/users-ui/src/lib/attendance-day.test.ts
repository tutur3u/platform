import type { WorkspaceUserGroupSession } from '@tuturuuu/internal-api';
import type { WorkspaceUserAttendance } from '@tuturuuu/types/primitives/WorkspaceUser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAttendanceDayRows, loadAttendanceDay } from './attendance-day';

const mocks = vi.hoisted(() => ({
  all: vi.fn(),
  byIds: vi.fn(),
  lessons: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  listWorkspaceUserGroupSessions: mocks.lessons,
}));
vi.mock('@tuturuuu/internal-api/user-groups', () => ({
  listAllWorkspaceUserGroups: mocks.all,
  listWorkspaceUserGroupsByIds: mocks.byIds,
}));

const math = { id: 'math', name: 'Math' };
const music = { id: 'music', name: 'Music' };
const lesson = (
  id: string,
  startsAt = '2026-11-10T11:00:00Z',
  overrides: Partial<WorkspaceUserGroupSession> = {}
) =>
  ({
    groupId: 'math',
    id,
    startsAt,
    startTimezone: 'Asia/Ho_Chi_Minh',
    status: 'scheduled',
    ...overrides,
  }) as WorkspaceUserGroupSession;
const mark = (status: string, session_id: string | null, group = math) =>
  ({
    date: '2026-11-10',
    groups: group,
    session_id,
    status,
  }) as unknown as WorkspaceUserAttendance;

const rows = (input: Partial<Parameters<typeof buildAttendanceDayRows>[0]>) =>
  buildAttendanceDayRows({
    classes: [math],
    lessons: [],
    marks: [],
    ...input,
  }).map(({ editing, groupId, sessionId, status }) => [
    groupId,
    sessionId,
    status,
    editing,
  ]);

describe('buildAttendanceDayRows', () => {
  it('gives each class and lesson its own mark', () => {
    expect(
      rows({
        classes: [math, music],
        lessons: [
          lesson('late', '2026-11-10T11:00:00Z'),
          lesson('early', '2026-11-10T02:00:00Z'),
          lesson('song', undefined, { groupId: 'music' }),
        ],
        marks: [mark('ABSENT', 'late'), mark('LATE', 'song', music)],
      })
    ).toEqual([
      ['math', 'early', null, 'lesson'],
      ['math', 'late', 'ABSENT', 'lesson'],
      ['music', 'song', 'LATE', 'lesson'],
    ]);
  });

  it("shows an older mark on the day's only lesson", () => {
    expect(
      rows({ lessons: [lesson('only')], marks: [mark('PRESENT', null)] })
    ).toEqual([['math', 'only', 'PRESENT', 'lesson']]);
  });

  it("prefers the lesson's own mark over an older one", () => {
    expect(
      rows({
        lessons: [lesson('only')],
        marks: [mark('PRESENT', null), mark('ABSENT', 'only')],
      })
    ).toEqual([['math', 'only', 'ABSENT', 'lesson']]);
  });

  it('only offers to clear an older mark when the day has several lessons', () => {
    expect(
      rows({
        lessons: [lesson('a', '2026-11-10T02:00:00Z'), lesson('b')],
        marks: [mark('PRESENT', null)],
      })
    ).toEqual([
      ['math', 'a', null, 'lesson'],
      ['math', 'b', null, 'lesson'],
      ['math', null, 'PRESENT', 'clear'],
    ]);
  });

  it('shows a marked cancelled lesson without letting it change', () => {
    const cancelled = lesson('off', undefined, { status: 'cancelled' });
    expect(
      rows({ lessons: [cancelled], marks: [mark('PRESENT', 'off')] })
    ).toEqual([['math', 'off', 'PRESENT', 'none']]);
    expect(rows({ lessons: [cancelled] })).toEqual([
      ['math', null, null, 'lesson'],
    ]);
  });

  it('leaves out classes without a lesson when another class has one', () => {
    expect(
      rows({ classes: [math, music], lessons: [lesson('only')] })
    ).toEqual([['math', 'only', null, 'lesson']]);
  });

  it('keeps a mark on a day or class without lessons', () => {
    expect(rows({ marks: [mark('LATE', null)] })).toEqual([
      ['math', null, 'LATE', 'lesson'],
    ]);
    expect(rows({ classes: [], marks: [mark('LATE', 'gone')] })).toEqual([
      ['math', 'gone', 'LATE', 'lesson'],
    ]);
  });

  it('offers every class when nothing is planned that day', () => {
    expect(rows({ classes: [math, music] })).toEqual([
      ['math', null, null, 'lesson'],
      ['music', null, null, 'lesson'],
    ]);
  });
});

describe('loadAttendanceDay', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.all.mockResolvedValue([math]);
    mocks.byIds.mockResolvedValue([music]);
    mocks.lessons.mockResolvedValue({
      data: [
        // 06:00 on 10 November in Vietnam, 9 November in UTC.
        lesson('today', '2026-11-09T23:00:00Z'),
        lesson('tomorrow', '2026-11-10T23:00:00Z'),
      ],
    });
  });
  const load = (groupIds?: string[]) =>
    loadAttendanceDay({
      date: '2026-11-10',
      groupIds,
      userId: 'user-1',
      wsId: 'ws-1',
    });

  it("reads the person's classes and that day's lessons", async () => {
    const day = await load();
    expect(mocks.all).toHaveBeenCalledWith('ws-1', { userId: 'user-1' });
    expect(day.classes).toEqual([math]);
    expect(day.lessons.map(({ id }) => id)).toEqual(['today']);
  });

  it("reads only the page's own class when it has one", async () => {
    const day = await load(['music']);
    expect(mocks.all).not.toHaveBeenCalled();
    expect(mocks.byIds).toHaveBeenCalledWith('ws-1', ['music']);
    expect(mocks.lessons).toHaveBeenCalledExactlyOnceWith(
      'ws-1',
      expect.objectContaining({ groupId: 'music' })
    );
    expect(day.classes).toEqual([music]);
  });
});
