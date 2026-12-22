import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, renderHook, screen, waitFor } from '@testing-library/react';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  browserTimezone: vi.fn(),
  listGroups: vi.fn(),
}));

vi.mock('@tuturuuu/utils/timezone', async (original) => ({
  ...(await original<typeof import('@tuturuuu/utils/timezone')>()),
  getBrowserTimezone: mocks.browserTimezone,
}));
vi.mock('@tuturuuu/internal-api/user-groups', async (original) => ({
  ...(await original<typeof import('@tuturuuu/internal-api/user-groups')>()),
  listWorkspaceUserGroups: mocks.listGroups,
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

import GroupAttendanceStats from '@/app/[locale]/[wsId]/users/groups/attendance-stats';
import { useInfiniteUserGroups } from '@/app/[locale]/[wsId]/users/groups/hooks';
import { getBrowserToday, getWorkspaceToday } from './attendance-today';

beforeEach(() => {
  vi.useFakeTimers({
    now: new Date('2026-12-22T23:30:00Z'),
    toFake: ['Date'],
  });
  mocks.browserTimezone.mockReturnValue('Asia/Ho_Chi_Minh');
  mocks.listGroups.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function client(result: { data: unknown; error: unknown }) {
  const eq = vi.fn(() => ({ maybeSingle: async () => result }));
  const admin = { from: () => ({ select: () => ({ eq }) }) };
  return { admin: admin as unknown as TypedSupabaseClient, eq };
}

describe('getWorkspaceToday', () => {
  it.each([
    ['Asia/Ho_Chi_Minh', '2026-12-23'],
    ['America/New_York', '2026-12-22'],
    [null, '2026-12-23'],
    ['', '2026-12-23'],
    ['auto', '2026-12-23'],
    ['Not/AZone', '2026-12-23'],
  ])('uses the saved zone %j', async (timezone, day) => {
    const { admin, eq } = client({ data: { timezone }, error: null });

    expect(await getWorkspaceToday(admin, 'ws-1')).toBe(day);
    expect(eq).toHaveBeenCalledWith('id', 'ws-1');
  });

  it('uses the day in Vietnam when the zone cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { admin } = client({ data: null, error: new Error('offline') });

    expect(await getWorkspaceToday(admin, 'ws-1')).toBe('2026-12-23');
  });
});

describe('getBrowserToday', () => {
  it("follows the viewer's own zone", () => {
    expect(getBrowserToday()).toBe('2026-12-23');

    mocks.browserTimezone.mockReturnValue('America/New_York');
    expect(getBrowserToday()).toBe('2026-12-22');
  });
});

describe('class list', () => {
  it("asks for the viewer's day on search, load more and refresh", async () => {
    mocks.listGroups.mockImplementation(
      async (_: string, { page }: { page: number }) => ({
        count: 2,
        data: [{ id: `group-${page}`, is_guest: false, name: 'Class' }],
        page,
        pageSize: 1,
      })
    );
    const queryClient = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    const { result } = renderHook(
      () => useInfiniteUserGroups('ws-1', { pageSize: 1, q: 'class' }),
      { wrapper }
    );

    await waitFor(() => expect(result.current.groups).toHaveLength(1));
    await result.current.fetchNextPage();
    await waitFor(() => expect(result.current.groups).toHaveLength(2));
    await result.current.refetch();

    const requests = mocks.listGroups.mock.calls.map(([, params]) => params);
    expect(requests.map(({ page }) => page)).toEqual([1, 2, 1, 2]);
    for (const params of requests) {
      expect(params).toMatchObject({
        attendanceDate: '2026-12-23',
        q: 'class',
      });
    }
    queryClient.clear();
  });

  it('shows a dash for a class without a snapshot', () => {
    render(createElement(GroupAttendanceStats, {}));

    expect(screen.getByText('-')).toBeInTheDocument();
  });

  it('says when a class has no attendance today', () => {
    render(
      createElement(GroupAttendanceStats, {
        snapshot: { absent: 0, attended: 0, available: false, count: 3 },
      })
    );

    expect(
      screen.getByText('user-group-data-table.no_attendance_today')
    ).toBeInTheDocument();
  });
});
