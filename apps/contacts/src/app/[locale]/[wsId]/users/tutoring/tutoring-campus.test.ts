import type { TutoringSessionRecord } from '@tuturuuu/internal-api';
import { STANDARD_TUTORING_POLICY } from '@tuturuuu/internal-api/tutoring-policy';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  campusSchedulePage,
  loadCampusSchedule,
  scheduleCampuses,
} from './tutoring-campus';

const { list, preferences } = vi.hoisted(() => ({
  list: vi.fn(),
  preferences: vi.fn(),
}));
vi.mock(
  '@tuturuuu/internal-api/tutoring-learner-preferences',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@tuturuuu/internal-api/tutoring-learner-preferences')
    >()),
    getTutoringLearnerPreferences: preferences,
  })
);
vi.mock('@tuturuuu/internal-api', () => ({ listTutoringSessions: list }));

const policy = {
  ...STANDARD_TUTORING_POLICY,
  campusOptions: ['Hill', 'River'],
  campusByGroupId: { class: 'Hill' },
};

function row(id: number, campus: string | null = null, group = 'class') {
  return {
    id: String(id),
    student_user_id: 'learner-' + id,
    group_id: group,
    group: { id: group, name: group },
    learner_campus: campus,
  } as TutoringSessionRecord;
}

const query = {
  fromDate: '2030-01-01',
  toDate: '2030-01-31',
  attendanceStatus: 'DONE',
  sortOrder: 'asc',
} as const;

function page(number: number) {
  const offset = (number - 1) * 100;
  return {
    page: number,
    pageSize: 100,
    count: 402,
    totalPages: 5,
    data: Array.from({ length: number === 5 ? 2 : 100 }, (_, i) =>
      row(offset + i, i === 1 ? 'River' : null)
    ),
  };
}

beforeEach(() => {
  preferences.mockReset().mockResolvedValue({
    available: true,
    preferences: { campusLabel: null },
  });
  list.mockReset();
  list.mockImplementation(async (_, params) => page(params.page));
});

describe('tutoring campus schedule', () => {
  it('uses the column rule and only includes unassigned rows without a filter', () => {
    const rows = [
      row(1, ' River '),
      row(2),
      row(3, null, 'Class CS2'),
      row(4, null, 'Unknown'),
      row(5, 'Annex'),
    ];
    expect(scheduleCampuses(policy, [], rows, 'Saved')).toEqual([
      'Hill',
      'River',
      'CS2',
      'Annex',
      'Saved',
    ]);
    expect(campusSchedulePage(rows, policy, 'Hill', 1, 20).data).toEqual([
      rows[1],
    ]);
    expect(campusSchedulePage(rows, policy, 'River', 1, 20).data).toEqual([
      rows[0],
    ]);
    expect(campusSchedulePage(rows, policy, 'CS2', 1, 20).data).toEqual([
      rows[2],
    ]);
    expect(campusSchedulePage(rows, policy, 'Saved', 1, 20).count).toBe(0);
  });

  it('counts across ordered batches before slicing local pages', async () => {
    const { signal } = new AbortController();
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    list.mockImplementation(async (_, params) => {
      if (params.page === 2) await delayed;
      return page(params.page);
    });
    const pending = loadCampusSchedule('ws', query, signal);
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(4));
    release();
    const result = await pending;
    expect(list).toHaveBeenCalledTimes(5);
    for (let i = 1; i <= 5; i++) {
      expect(list).toHaveBeenNthCalledWith(
        i,
        'ws',
        { ...query, page: i, pageSize: 100 },
        { signal }
      );
    }
    const local = campusSchedulePage(result.data, policy, 'River', 2, 2);
    expect(local).toMatchObject({ count: 5, totalPages: 3, page: 2 });
    expect(local.data.map((item) => item.id)).toEqual(['201', '301']);
  });

  it('retries a failed late learner read even when both session pages look complete', async () => {
    const { signal } = new AbortController();
    const read = () => loadCampusSchedule('ws', query, signal);
    const first = Array.from({ length: 100 }, (_, i) => row(i, 'Hill'));
    first[0] = row(0);
    first[1] = { ...row(1), student_user_id: 'learner-0' };
    list.mockImplementation(async (_, { page }) => ({
      page,
      pageSize: 100,
      count: 101,
      totalPages: 2,
      data: page === 1 ? first : [row(100)],
    }));
    preferences
      .mockResolvedValueOnce({
        available: true,
        preferences: { campusLabel: null },
      })
      .mockRejectedValueOnce(new Error('lookup failed'));

    await expect(read()).rejects.toThrow('lookup failed');
    expect(preferences).toHaveBeenCalledTimes(2);
    expect(preferences).toHaveBeenNthCalledWith(2, 'ws', 'learner-100', {
      signal,
      maxRetries: 0,
    });

    preferences.mockImplementation(async (_, id) => ({
      available: true,
      preferences: { campusLabel: id === 'learner-100' ? 'River' : null },
    }));
    const { data } = await read();
    expect(list).toHaveBeenCalledTimes(4);
    expect(preferences).toHaveBeenCalledTimes(4);
    expect(campusSchedulePage(data, policy, 'Hill', 1, 20).count).toBe(100);
    expect(campusSchedulePage(data, policy, 'River', 1, 20)).toMatchObject({
      count: 1,
      data: [{ id: '100', learner_campus: 'River' }],
    });
  });

  it.each([
    { available: false, preferences: { campusLabel: null } },
    { available: true, preferences: {} },
    { available: true, preferences: { campusLabel: ' ' } },
  ])('refuses unconfirmed class fallback for %j', async (response) => {
    preferences.mockResolvedValueOnce(response);
    const { signal } = new AbortController();
    await expect(loadCampusSchedule('ws', query, signal)).rejects.toThrow(
      'Incomplete tutoring learner campus'
    );
    expect(preferences).toHaveBeenCalledTimes(3);
  });

  it('stops learner batches on cancellation even if a read returns late', async () => {
    const controller = new AbortController();
    preferences.mockImplementationOnce(async () => {
      controller.abort();
      return { available: true, preferences: { campusLabel: null } };
    });
    await expect(
      loadCampusSchedule('ws', query, controller.signal)
    ).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(preferences).toHaveBeenCalledTimes(3);
  });

  it('rejects failed, truncated and overlapping pages', async () => {
    const read = () =>
      loadCampusSchedule('ws', query, new AbortController().signal);
    list
      .mockResolvedValueOnce(page(1))
      .mockRejectedValueOnce(new Error('offline'));
    await expect(read()).rejects.toThrow('offline');
    list.mockResolvedValueOnce({ ...page(1), data: [] });
    await expect(read()).rejects.toThrow('Incomplete');
    list.mockResolvedValueOnce(page(1)).mockResolvedValueOnce({
      ...page(2),
      data: page(1).data,
    });
    await expect(read()).rejects.toThrow('Inconsistent');
  });

  it('drops late replies and stops dispatching pages after a filter change', async () => {
    const controller = new AbortController();
    const pending = loadCampusSchedule('ws', query, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(list).toHaveBeenCalledTimes(1);
  });
});
