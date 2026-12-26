import {
  buildActivityHeatmapDays,
  DEFAULT_TIMELINE_FILTER,
  filterVisibleSharedMembers,
  formatCreditsUsage,
  formatProfileTrackedDuration,
  formatTimelineDayHeader,
  formatTimelineRelativeTime,
  groupTimelineItemsByDay,
  isCreditsEmpty,
  isFocusTimeEmpty,
  isTimelineItemOpenable,
  resolveActorScopedProfile,
  resolveProfileDisplayName,
  resolveSafeHttpsUrl,
  resolveTimelineItemRoute,
} from './profilePartsLogic';
import type { ProfileTimelineItem } from './partsTypes';

describe('profilePartsLogic', () => {
  it('formats tracked durations in English and Vietnamese and collapses sub-minute totals', () => {
    expect(formatProfileTrackedDuration(45 * 60, 'en')).toBe('45m');
    expect(formatProfileTrackedDuration(2 * 3600, 'en')).toBe('2h');
    expect(formatProfileTrackedDuration(3600 + 5 * 60, 'en')).toBe('1h 5m');

    expect(formatProfileTrackedDuration(45 * 60, 'vi')).toBe('45 phút');
    expect(formatProfileTrackedDuration(2 * 3600, 'vi')).toBe('2 giờ');
    expect(formatProfileTrackedDuration(3600 + 5 * 60, 'vi')).toBe(
      '1 giờ 5 phút'
    );

    expect(
      isFocusTimeEmpty({ todayTime: 30, weekTime: 45, monthTime: 59 })
    ).toBe(true);
    expect(isFocusTimeEmpty({ todayTime: 0, weekTime: 60, monthTime: 0 })).toBe(
      false
    );
  });

  it('enforces actor isolation and https-only URLs', () => {
    const profile = {
      id: 'u-1',
      displayName: 'Minh An',
      email: 'minhan@example.test',
    };
    expect(resolveActorScopedProfile(profile, 'u-1')).toEqual(profile);
    expect(resolveActorScopedProfile(profile, 'u-2')).toBeNull();
    expect(
      resolveProfileDisplayName(null, 'lanvy@example.test', 'Profile')
    ).toBe('lanvy');

    expect(resolveSafeHttpsUrl('https://cdn.example.test/a.png')).toBe(
      'https://cdn.example.test/a.png'
    );
    expect(resolveSafeHttpsUrl('http://cdn.example.test/a.png')).toBeNull();
    expect(resolveSafeHttpsUrl('javascript:alert(1)')).toBeNull();
  });

  it('detects empty credits and formats credits usage', () => {
    expect(
      isCreditsEmpty({
        remaining: 0,
        totalAllocated: 0,
        totalUsed: 0,
        tier: '',
      })
    ).toBe(true);
    expect(
      formatCreditsUsage(
        {
          remaining: 150,
          totalAllocated: 500,
          totalUsed: 350,
          tier: 'PLUS',
          periodEnd: '2026-12-31T00:00:00Z',
        },
        'en',
        'UTC'
      )
    ).toContain('350 / 500');
  });

  it('groups, deduplicates, sorts without mutating, filters, and maps timeline routes', () => {
    const source: ProfileTimelineItem[] = [
      {
        id: 't-1',
        type: 'task',
        createdAt: '2026-11-18T09:00:00Z',
        scope: 'personal',
        title: 'Draft brief',
        boardId: 'b-1',
      },
      {
        id: 'tx-1',
        type: 'transaction',
        createdAt: '2026-11-18T12:00:00Z',
        scope: 'personal',
        title: 'Bữa trưa',
      },
      {
        id: 'ev-1',
        type: 'calendar',
        createdAt: '2026-11-17T10:00:00Z',
        scope: 'workspace',
        title: 'Design review',
      },
      {
        id: 'n-1',
        type: 'note',
        createdAt: '2026-11-14T08:00:00Z',
        scope: 'personal',
        title: 'Ideas',
      },
    ];

    const now = new Date('2026-11-18T18:00:00Z');
    const groups = groupTimelineItemsByDay(source, { now, timeZone: 'UTC' });

    // Input array is not mutated.
    expect(source[0]?.id).toBe('t-1');
    expect(groups.map((g) => g.dayKey)).toEqual([
      '2026-11-18',
      '2026-11-17',
      '2026-11-14',
    ]);
    expect(groups[0]?.data.map((i) => i.id)).toEqual(['tx-1', 't-1']);

    // Vietnamese diacritic folding matches "bua trua" -> "Bữa trưa".
    const searched = groupTimelineItemsByDay(source, {
      filter: { ...DEFAULT_TIMELINE_FILTER, query: 'bua trua' },
      now,
      timeZone: 'UTC',
    });
    expect(searched).toHaveLength(1);
    expect(searched[0]?.data.map((i) => i.id)).toEqual(['tx-1']);

    // Exact Flutter deep-link paths.
    expect(resolveTimelineItemRoute(source[0]!)).toBe(
      '/tasks/boards/b-1?taskId=t-1'
    );
    expect(resolveTimelineItemRoute({ ...source[0]!, boardId: null })).toBe(
      '/tasks/boards'
    );
    expect(resolveTimelineItemRoute(source[1]!)).toBe(
      '/finance/transactions?transactionId=tx-1'
    );
    expect(resolveTimelineItemRoute(source[2]!)).toBe('/calendar/ev-1');
    expect(resolveTimelineItemRoute(source[3]!)).toBe(
      '/documents/notes?noteId=n-1'
    );
    expect(
      resolveTimelineItemRoute({
        id: 'x-1',
        type: 'future-source',
        createdAt: '2026-11-18T08:00:00Z',
        scope: 'personal',
      })
    ).toBeNull();
    expect(isTimelineItemOpenable('future-source')).toBe(false);

    // Day headers and relative times.
    expect(
      formatTimelineDayHeader(
        { year: 2026, month: 11, day: 18 },
        { year: 2026, month: 11, day: 18 },
        'en'
      ).title
    ).toBe('Today');
    expect(
      formatTimelineDayHeader(
        { year: 2026, month: 11, day: 17 },
        { year: 2026, month: 11, day: 18 },
        'vi'
      ).title
    ).toBe('Hôm qua');
    expect(
      formatTimelineRelativeTime('2026-11-18T17:59:30Z', now, 'en', 'UTC')
    ).toBe('Just now');
    expect(
      formatTimelineRelativeTime('2026-11-18T17:50:00Z', now, 'en', 'UTC')
    ).toBe('10m ago');
  });

  it('excludes hidden and unshared members and builds 84-day heatmap cells', () => {
    const visible = filterVisibleSharedMembers([
      { id: 'm-1', name: 'Lan Vy', isShared: true },
      { id: 'm-2', name: 'Hidden Member', hidden: true },
      { id: 'm-3', name: 'Private Member', isShared: false },
      { id: 'm-1', name: 'Lan Vy Duplicate', isShared: true },
    ]);
    expect(visible.map((m) => m.id)).toEqual(['m-1']);

    const cells = buildActivityHeatmapDays(
      [{ date: '2026-11-18', duration: 3600 }],
      { now: new Date('2026-11-18T12:00:00Z'), timeZone: 'UTC', locale: 'en' }
    );
    expect(cells).toHaveLength(84);
    const todayCell = cells[83]!;
    expect(todayCell.dateKey).toBe('2026-11-18');
    expect(todayCell.seconds).toBe(3600);
    expect(todayCell.accessibilityLabel).toContain('60 min tracked');
    expect(cells[0]!.accessibilityLabel).toContain('0 min tracked');
  });

  it('applies timeZone to full ISO timestamps in buildActivityHeatmapDays while keeping date-only keys fixed', () => {
    // 2026-11-17T23:30:00Z is 2026-11-18 06:30 in Asia/Ho_Chi_Minh (+07:00)
    const cells = buildActivityHeatmapDays(
      [
        { date: '2026-11-17T23:30:00Z', duration: 1800 },
        { date: '2026-11-16', duration: 900 },
      ],
      {
        now: new Date('2026-11-18T12:00:00Z'),
        timeZone: 'Asia/Ho_Chi_Minh',
        locale: 'en',
      }
    );
    const byKey = new Map(cells.map((cell) => [cell.dateKey, cell]));
    expect(byKey.get('2026-11-18')?.seconds).toBe(1800);
    expect(byKey.get('2026-11-17')?.seconds).toBe(0);
    expect(byKey.get('2026-11-16')?.seconds).toBe(900);
  });
});
