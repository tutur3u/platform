import { describe, expect, it, vi } from 'vitest';
import {
  formatCoverageRangeLabel,
  getAvailableMonths,
  getBillableAttendanceRecords,
  getBillableQuantityMapForGroupsRange,
  getBillableSessionsForGroups,
  getCoverageMonths,
  getCurrentMonthValue,
  getGroupPaymentStatus,
  getGroupsDateRange,
  getLinkedFinanceCategorySelection,
  getSubscriptionAttendanceDisplayData,
  getSubscriptionCoverageInvoiceForGroup,
  isSubscriptionMonthPaidForGroup,
  isSubscriptionRangeFullyPaidForGroups,
  resolveBillingTimezone,
  resolveSubscriptionInvoiceCategoryId,
  type UserGroup,
  type WorkspaceUserGroup,
} from './utils';

const groupId = 'group-1';

const userGroups = [
  {
    workspace_user_groups: {
      id: groupId,
      name: 'Math 7',
      sessions: ['2026-03-05', '2026-03-20', '2026-03-25'],
      starting_date: '2026-03-01',
      ending_date: '2026-03-31',
    } as NonNullable<UserGroup['workspace_user_groups']>,
  },
] satisfies UserGroup[];

const attendance = [
  { group_id: groupId, date: '2026-03-05', status: 'PRESENT' },
  { group_id: groupId, date: '2026-03-20', status: 'LATE' },
  { group_id: groupId, date: '2026-03-25', status: 'ABSENT' },
];

describe('subscription invoice attendance display data', () => {
  it('uses full-month attendance and sessions for paid historical months', () => {
    const latestInvoices = [{ group_id: groupId, valid_until: '2026-04-01' }];
    const billableAttendance = getBillableAttendanceRecords(
      attendance,
      [groupId],
      '2026-03',
      latestInvoices
    );
    const billableSessions = getBillableSessionsForGroups(
      userGroups,
      [groupId],
      '2026-03',
      latestInvoices
    );
    const monthlyAttendance = getBillableAttendanceRecords(
      attendance,
      [groupId],
      '2026-03'
    );
    const monthlySessions = getBillableSessionsForGroups(
      userGroups,
      [groupId],
      '2026-03'
    );

    const result = getSubscriptionAttendanceDisplayData({
      isSelectedMonthPaid: true,
      billableAttendance,
      billableSessions,
      monthlyAttendance,
      monthlySessions,
    });

    expect(billableAttendance).toHaveLength(0);
    expect(billableSessions).toHaveLength(0);
    expect(result.displayAttendance.map((record) => record.date)).toEqual([
      '2026-03-05',
      '2026-03-20',
      '2026-03-25',
    ]);
    expect(result.displaySessions.map((session) => session.date)).toEqual([
      '2026-03-05',
      '2026-03-20',
      '2026-03-25',
    ]);
    expect(result.attendanceStats).toEqual({
      present: 1,
      late: 1,
      absent: 1,
      total: 3,
    });
    expect(result.totalSessions).toBe(3);
    expect(result.attendanceRate).toBeCloseTo(66.67, 2);
  });

  it('keeps billable-only attendance and sessions for unpaid months', () => {
    const latestInvoices = [{ group_id: groupId, valid_until: '2026-03-15' }];
    const billableAttendance = getBillableAttendanceRecords(
      attendance,
      [groupId],
      '2026-03',
      latestInvoices
    );
    const billableSessions = getBillableSessionsForGroups(
      userGroups,
      [groupId],
      '2026-03',
      latestInvoices
    );
    const monthlyAttendance = getBillableAttendanceRecords(
      attendance,
      [groupId],
      '2026-03'
    );
    const monthlySessions = getBillableSessionsForGroups(
      userGroups,
      [groupId],
      '2026-03'
    );

    const result = getSubscriptionAttendanceDisplayData({
      isSelectedMonthPaid: false,
      billableAttendance,
      billableSessions,
      monthlyAttendance,
      monthlySessions,
    });

    expect(result.displayAttendance.map((record) => record.date)).toEqual([
      '2026-03-20',
      '2026-03-25',
    ]);
    expect(result.displaySessions.map((session) => session.date)).toEqual([
      '2026-03-20',
      '2026-03-25',
    ]);
    expect(result.attendanceStats).toEqual({
      present: 0,
      late: 1,
      absent: 1,
      total: 2,
    });
    expect(result.totalSessions).toBe(2);
    expect(result.attendanceRate).toBe(50);
  });
});

describe('subscription invoice coverage', () => {
  it('keeps the selected, current and scheduled months for an undated class', () => {
    const groups = [
      {
        workspace_user_groups: {
          ...userGroups[0]!.workspace_user_groups,
          starting_date: null,
          ending_date: null,
          sessions: ['2026-12-18', 'invalid', '2026-12-02', '2026-10-01'],
        },
      },
      {
        workspace_user_groups: {
          ...userGroups[0]!.workspace_user_groups,
          id: 'other',
          sessions: ['2025-04-01'],
        },
      },
    ];
    const options = {
      now: new Date('2026-12-31T18:00:00Z'),
      workspaceTimezone: 'Asia/Ho_Chi_Minh',
    };
    const months = getAvailableMonths(
      groups,
      [groupId],
      [{ group_id: groupId, covered_months: ['2026-12-01'] }],
      'en-US',
      '2026-11',
      12,
      options
    );
    expect(months.map(({ value, isPaid }) => [value, isPaid])).toEqual([
      ['2026-10', false],
      ['2026-11', false],
      ['2026-12', true],
      ...getCoverageMonths('2027-01', 12).map((month) => [month, false]),
      ['2028-01', false],
    ]);
    expect(getAvailableMonths(groups, ['missing'], [], 'en-US')).toEqual([]);
    for (const invalid of ['2026-13', 'NaN-NaN', '2026-12-01']) {
      expect(
        getAvailableMonths(groups, [groupId], [], 'en-US', invalid)
      ).toEqual([]);
    }
    const linked = getAvailableMonths(
      groups,
      [groupId],
      [],
      'en-US',
      '2027-01',
      12,
      {
        ...options,
        prefilledMonth: '2026-11',
      }
    );
    expect(linked.map(({ value }) => value)).toEqual([
      '2026-10',
      '2026-11',
      '2026-12',
      ...getCoverageMonths('2027-01', 12),
      '2028-01',
    ]);
  });

  it('offers every month of the advance horizon for an undated class', () => {
    const groups = [
      {
        workspace_user_groups: {
          ...userGroups[0]!.workspace_user_groups,
          starting_date: null,
          ending_date: null,
          sessions: ['2026-12-02', '2026-12-18'],
        },
      },
    ];
    const months = getAvailableMonths(
      groups,
      [groupId],
      [{ group_id: groupId, covered_months: ['2026-12-01'] }],
      'en-US',
      '2026-12',
      3,
      {
        now: new Date('2026-12-22T10:00:00Z'),
        workspaceTimezone: 'Asia/Ho_Chi_Minh',
      }
    );

    expect(months.map(({ value, isPaid }) => [value, isPaid])).toEqual([
      ['2026-12', true],
      ['2027-01', false],
      ['2027-02', false],
      ['2027-03', false],
    ]);
  });

  it('builds coverage months and labels multi-month ranges', () => {
    expect(getCoverageMonths('2026-06', 3)).toEqual([
      '2026-06',
      '2026-07',
      '2026-08',
    ]);
    expect(
      formatCoverageRangeLabel({
        locale: 'en-US',
        prepaidMonthCount: 3,
        selectedMonth: '2026-06',
      })
    ).toBe('June 2026 - August 2026');
  });

  it('treats valid_until as the exclusive first unpaid month', () => {
    const latestInvoices = [{ group_id: groupId, valid_until: '2026-06-01' }];

    expect(
      isSubscriptionMonthPaidForGroup(groupId, '2026-05', latestInvoices)
    ).toBe(true);
    expect(
      isSubscriptionMonthPaidForGroup(groupId, '2026-06', latestInvoices)
    ).toBe(false);
  });

  it('treats timestamp valid_until values as civil invoice months', () => {
    const latestInvoices = [
      { group_id: groupId, valid_until: '2026-07-01T00:00:00.000Z' },
    ];

    expect(
      isSubscriptionMonthPaidForGroup(groupId, '2026-06', latestInvoices)
    ).toBe(true);
    expect(
      isSubscriptionMonthPaidForGroup(groupId, '2026-07', latestInvoices)
    ).toBe(false);
  });

  it('treats null and invalid valid_until values as unpaid', () => {
    expect(
      isSubscriptionMonthPaidForGroup(groupId, '2026-05', [
        { group_id: groupId, valid_until: null },
      ])
    ).toBe(false);
    expect(
      isSubscriptionMonthPaidForGroup(groupId, '2026-05', [
        { group_id: groupId, valid_until: 'not-a-date' },
      ])
    ).toBe(false);
  });

  it('uses the furthest valid_until over the newest created_at', () => {
    const latestInvoices = [
      {
        created_at: '2026-06-10T00:00:00.000Z',
        group_id: groupId,
        valid_until: '2026-06-01',
      },
      {
        created_at: '2026-05-10T00:00:00.000Z',
        group_id: groupId,
        valid_until: '2026-07-01',
      },
    ];

    expect(
      getSubscriptionCoverageInvoiceForGroup(latestInvoices, groupId)
    ).toEqual(latestInvoices[1]);
    expect(
      isSubscriptionMonthPaidForGroup(groupId, '2026-06', latestInvoices)
    ).toBe(true);
  });

  it('requires every coverage month to be paid before marking a range paid', () => {
    expect(
      isSubscriptionRangeFullyPaidForGroups([groupId], '2026-06', 3, [
        { group_id: groupId, valid_until: '2026-08-01' },
      ])
    ).toBe(false);
    expect(
      isSubscriptionRangeFullyPaidForGroups([groupId], '2026-06', 3, [
        { group_id: groupId, valid_until: '2026-09-01' },
      ])
    ).toBe(true);
  });

  it('keeps future billing months available after a group ending date', () => {
    const groups = [
      {
        workspace_user_groups: {
          id: groupId,
          name: 'Math 7',
          sessions: ['2026-06-05', '2026-07-05', '2026-08-05'],
          starting_date: '2026-06-01',
          ending_date: '2026-08-31',
        } as NonNullable<UserGroup['workspace_user_groups']>,
      },
    ] satisfies UserGroup[];

    expect(
      getAvailableMonths(groups, [groupId], [], 'en-US', '2026-06', 3, {
        now: new Date(2026, 5, 15),
        workspaceTimezone: 'UTC',
      }).map((month) => month.value)
    ).toEqual(['2026-06', '2026-07', '2026-08', '2026-09']);
  });

  it('skips paid months and uses scheduled sessions for future prepaid quantities', () => {
    const groups = [
      {
        workspace_user_groups: {
          id: groupId,
          name: 'Math 7',
          sessions: ['2026-06-05', '2026-07-05', '2026-08-05'],
          starting_date: '2026-06-01',
          ending_date: null,
        } as NonNullable<UserGroup['workspace_user_groups']>,
      },
    ] satisfies UserGroup[];

    expect(
      getBillableQuantityMapForGroupsRange({
        groupIds: [groupId],
        latestInvoices: [{ group_id: groupId, valid_until: '2026-07-01' }],
        now: new Date(2026, 5, 15),
        prepaidMonthCount: 3,
        selectedMonth: '2026-06',
        useAttendanceBased: true,
        userAttendance: [
          { group_id: groupId, date: '2026-06-05', status: 'PRESENT' },
        ],
        userGroups: groups,
      })
    ).toEqual({ [groupId]: 2 });
  });

  it('uses workspace timezone, not browser timezone, for current-month recommendations', () => {
    const groups = [
      {
        workspace_user_groups: {
          id: groupId,
          name: 'Math 7',
          sessions: ['2026-07-05'],
          starting_date: '2026-07-01',
          ending_date: null,
        } as NonNullable<UserGroup['workspace_user_groups']>,
      },
    ] satisfies UserGroup[];
    const now = new Date('2026-06-30T18:00:00.000Z');

    expect(getCurrentMonthValue('UTC', now)).toBe('2026-06');
    expect(getCurrentMonthValue('Asia/Ho_Chi_Minh', now)).toBe('2026-07');
    expect(getCurrentMonthValue('America/Los_Angeles', now)).toBe('2026-06');
    expect(resolveBillingTimezone('auto')).toBe('Asia/Ho_Chi_Minh');
    expect(resolveBillingTimezone('Not/A_Timezone')).toBe('Asia/Ho_Chi_Minh');
    expect(getCurrentMonthValue('auto', now)).toBe('2026-07');

    expect(
      getBillableQuantityMapForGroupsRange({
        groupIds: [groupId],
        now,
        selectedMonth: '2026-07',
        useAttendanceBased: true,
        userAttendance: [],
        userGroups: groups,
        workspaceTimezone: 'Asia/Ho_Chi_Minh',
      })
    ).toEqual({ [groupId]: 0 });
    expect(
      getBillableQuantityMapForGroupsRange({
        groupIds: [groupId],
        now,
        selectedMonth: '2026-07',
        useAttendanceBased: true,
        userAttendance: [],
        userGroups: groups,
        workspaceTimezone: 'America/Los_Angeles',
      })
    ).toEqual({ [groupId]: 1 });
  });
});

describe('class start and end days', () => {
  const classWith = (starting_date: string, ending_date: string) =>
    [
      {
        workspace_user_groups: {
          id: groupId,
          name: 'Math 7',
          sessions: ['2026-07-05'],
          starting_date,
          ending_date,
        } as NonNullable<UserGroup['workspace_user_groups']>,
      },
    ] satisfies UserGroup[];
  const july1 = new Date(2026, 6, 1);
  const august1 = new Date(2026, 7, 1);

  it.each([
    [
      'web form in Vietnam',
      '2026-06-30T17:00:00+00:00',
      '2026-07-31T17:00:00+00:00',
      'auto',
    ],
    [
      'Teach and phone app',
      '2026-07-01T00:00:00+00:00',
      '2026-08-01T00:00:00+00:00',
      'America/New_York',
    ],
    [
      'web form in Auckland',
      '2026-06-30T12:00:00+00:00',
      '2026-07-31T12:00:00+00:00',
      'Pacific/Auckland',
    ],
  ])('reads both saved days: %s', (_, start, end, timezone) => {
    expect(
      getGroupsDateRange(classWith(start, end), [groupId], timezone)
    ).toEqual({ earliestStart: july1, latestEnd: august1 });
  });

  it('does not offer the month before a class starts', () => {
    expect(
      getAvailableMonths(
        classWith('2026-06-30T17:00:00+00:00', '2026-07-31T17:00:00+00:00'),
        [groupId],
        [],
        'en-US',
        null,
        0,
        { now: new Date('2026-08-10T05:00:00Z'), workspaceTimezone: 'auto' }
      )
        .map(({ value }) => value)
        .sort()
    ).toEqual(['2026-07', '2026-08']);
  });

  it('keeps a class active through its last day', () => {
    vi.useFakeTimers();
    try {
      const [group] = classWith(
        '2026-06-30T17:00:00+00:00',
        '2026-07-31T17:00:00+00:00'
      );
      const status = () =>
        getGroupPaymentStatus(
          group!.workspace_user_groups as WorkspaceUserGroup,
          undefined,
          [],
          'auto'
        );
      vi.setSystemTime(new Date(2026, 7, 1, 12));
      expect(status()).toBe('active');
      vi.setSystemTime(new Date(2026, 7, 2, 12));
      expect(status()).toBe('expired');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('linked finance category selection', () => {
  it('returns the single linked finance category across selected products', () => {
    expect(
      getLinkedFinanceCategorySelection([
        { product: { finance_category_id: 'category-1' } },
        { product: { finance_category_id: 'category-1' } },
        { product: { finance_category_id: null } },
      ])
    ).toEqual({
      categoryId: 'category-1',
      hasMixedCategories: false,
      hasSingleCategory: true,
    });
  });

  it('marks mixed linked finance categories for manual selection', () => {
    expect(
      getLinkedFinanceCategorySelection([
        { product: { finance_category_id: 'category-1' } },
        { product: { finance_category_id: 'category-2' } },
      ])
    ).toEqual({
      categoryId: null,
      hasMixedCategories: true,
      hasSingleCategory: false,
    });
  });

  it('resolves subscription checkout category precedence', () => {
    expect(
      resolveSubscriptionInvoiceCategoryId({
        defaultCategoryId: 'category-default',
        items: [{ product: { finance_category_id: 'category-linked' } }],
      })
    ).toBe('category-linked');
    expect(
      resolveSubscriptionInvoiceCategoryId({
        defaultCategoryId: 'category-default',
        items: [
          { product: { finance_category_id: 'category-a' } },
          { product: { finance_category_id: 'category-b' } },
        ],
      })
    ).toBe('');
    expect(
      resolveSubscriptionInvoiceCategoryId({
        defaultCategoryId: 'category-default',
        items: [{ product: { finance_category_id: null } }],
      })
    ).toBe('category-default');
  });
});
