// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { TutoringQueueItem } from '@tuturuuu/internal-api';
import { STANDARD_TUTORING_POLICY } from '@tuturuuu/internal-api/tutoring-policy';
import { afterEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ queue: vi.fn() }));
vi.mock('@tuturuuu/internal-api', () => ({ listTutoringQueue: api.queue }));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));
vi.mock('next/link', () => ({ default: () => null }));
vi.mock('@tuturuuu/ui/custom/combobox', () => ({ Combobox: () => null }));
vi.mock('./tutoring-people-picker', () => ({
  WorkspacePersonPicker: () => null,
}));
vi.mock('./tutoring-queue-content', () => ({
  TutoringQueueContent: () => null,
}));
vi.mock('./tutoring-end-weak-support', () => ({
  canEndWeakSupport: () => false,
  TutoringEndWeakSupport: () => null,
}));
// A plain table that still renders the card's own cells and row wrapper.
vi.mock('@tuturuuu/ui/custom/tables/data-table', () => ({
  DataTable: ({ columnGenerator, data = [], rowWrapper }: any) => {
    const columns = columnGenerator({ t: (key: string) => key });
    return (
      <table>
        <tbody>
          {data.map((original: any) =>
            rowWrapper(
              <tr key={original.student_user_id}>
                {columns.map((column: any) => (
                  <td key={column.id ?? column.accessorKey}>
                    {column.cell({ row: { original } })}
                  </td>
                ))}
              </tr>,
              original
            )
          )}
        </tbody>
      </table>
    );
  },
}));

import { isOutsideSupportGroup } from './tutoring-outside-support';
import { TutoringQueueCard } from './tutoring-queue-card';

const SUPPORT = '11111111-1111-4111-8111-111111111111';
const TUTOR = '22222222-2222-4222-8222-222222222222';
const CLASS = '33333333-3333-4333-8333-333333333333';
const ARCHIVED = '44444444-4444-4444-8444-44444444444a';
const ACTIVE = [SUPPORT, TUTOR, CLASS];
const LABEL = 'queue_outside_support_group';

const policy = {
  ...STANDARD_TUTORING_POLICY,
  supportGroupIds: [SUPPORT],
  tutorGroupIds: [TUTOR],
};

function row(changes: Partial<TutoringQueueItem> = {}): TutoringQueueItem {
  return {
    absence_deficit: 0,
    content_review_due: false,
    content_unchanged_since: null,
    feedback_content: 'Synthetic comment',
    feedback_created_at: '2030-01-01T00:00:00.000Z',
    group_id: CLASS,
    group_name: 'Synthetic class',
    missed_class_dates: [],
    reason_type: 'WEAK_SUPPORT',
    review_only: false,
    source_feedback_id: 'comment',
    student_name: 'Synthetic learner',
    student_user_id: 'learner',
    ...changes,
  };
}

const absence = {
  absence_deficit: 1,
  feedback_content: '',
  feedback_created_at: null,
  reason_type: 'ABSENT_RECOVERY',
  source_feedback_id: null,
} as const;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('isOutsideSupportGroup', () => {
  it.each([
    ['a flagged comment', {}],
    ['a comment and absences', { absence_deficit: 1, reason_type: 'BOTH' }],
    ['a content review', { content_review_due: true, review_only: true }],
  ] as const)('marks %s outside the group', (_name, changes) => {
    expect(isOutsideSupportGroup(row(changes), policy, ACTIVE)).toBe(true);
  });

  it.each([
    ['a member', { feedback_created_at: null, support_group: true }],
    ['a member with a flagged comment', { support_group: true }],
    ['absences only', absence],
    ['a comment in the needs-tutoring group', { group_id: SUPPORT }],
    ['a comment in a tutor group', { group_id: TUTOR }],
    ['a comment in an archived class', { group_id: ARCHIVED }],
  ] as const)('leaves %s unmarked', (_name, changes) => {
    expect(isOutsideSupportGroup(row(changes), policy, ACTIVE)).toBe(false);
  });

  it('finds the class among the active groups whatever its letter case', () => {
    const active = [...ACTIVE, ARCHIVED.toUpperCase()];
    expect(
      isOutsideSupportGroup(row({ group_id: ARCHIVED }), policy, active)
    ).toBe(true);
  });

  it('marks nobody while the groups are unknown or failed to load', () => {
    expect(isOutsideSupportGroup(row(), policy, null)).toBe(false);
  });

  it('marks nobody without a needs-tutoring group', () => {
    const unset = { ...policy, supportGroupIds: [] };
    expect(isOutsideSupportGroup(row(), unset, ACTIVE)).toBe(false);
  });

  it('marks nobody when one of the groups is archived or deleted', () => {
    const mixed = { ...policy, supportGroupIds: [SUPPORT, ARCHIVED] };
    expect(isOutsideSupportGroup(row(), mixed, ACTIVE)).toBe(false);
    expect(
      isOutsideSupportGroup(row(), mixed, [...ACTIVE, ARCHIVED.toUpperCase()])
    ).toBe(true);
  });
});

describe('the Needs support list', () => {
  const learners = [
    row({ student_name: 'Outside', student_user_id: 'a' }),
    row({ student_name: 'Member', student_user_id: 'b', support_group: true }),
    row({ ...absence, student_name: 'Absent', student_user_id: 'c' }),
  ];

  async function open(
    activeGroupIds: string[] | null,
    client = new QueryClient()
  ) {
    api.queue.mockResolvedValue({
      count: learners.length,
      data: learners,
      page: 1,
      pageSize: 20,
      summary: { absent: 1, review_due: 0, weak: 2 },
    });
    render(
      <QueryClientProvider client={client}>
        <TutoringQueueCard
          actions={{
            onGroupIdChange: vi.fn(),
            onParamsChange: vi.fn(),
            onReasonTypeChange: vi.fn(),
            onResetFilters: vi.fn(),
            onSchedule: vi.fn(),
            onSearchChange: vi.fn(),
            onStudentUserIdChange: vi.fn(),
          }}
          activeGroupIds={activeGroupIds}
          canManage
          enabled
          filters={{
            groupId: 'all',
            reasonType: 'all',
            search: '',
            studentUserId: 'all',
          }}
          groups={[]}
          pagination={{ page: 1, pageSize: 20 }}
          policy={policy}
          schedulingKey={null}
          wsId="center"
        />
      </QueryClientProvider>
    );
    await screen.findByText('Outside');
    const rows = screen.getAllByRole('row');
    expect(rows).toHaveLength(3);
    for (const [index, name] of ['Outside', 'Member', 'Absent'].entries())
      expect(within(rows[index]!).getByText(name)).toBeInTheDocument();
    return rows;
  }

  it('tints and labels only the outsider and keeps every row in order', async () => {
    const [outside, member, absent] = await open(ACTIVE);
    expect(within(outside!).getByText(LABEL)).toBeInTheDocument();
    expect(outside).toHaveClass('bg-dynamic-pink/10');
    for (const other of [member!, absent!]) {
      expect(within(other).queryByText(LABEL)).not.toBeInTheDocument();
      expect(other).not.toHaveClass('bg-dynamic-pink/10');
    }
  });

  it('drops the marks while the list reloads', async () => {
    const client = new QueryClient();
    await open(ACTIVE, client);
    expect(screen.getByText(LABEL)).toBeInTheDocument();
    api.queue.mockReturnValue(new Promise(() => {}));
    act(() => {
      void client.invalidateQueries({ queryKey: ['tutoring-queue', 'center'] });
    });
    await waitFor(() =>
      expect(screen.queryByText(LABEL)).not.toBeInTheDocument()
    );
    expect(screen.getByText('Outside')).toBeInTheDocument();
    expect(screen.getAllByRole('row')[0]).not.toHaveClass('bg-dynamic-pink/10');
  });

  it.each([
    ['are unknown', null],
    ['miss the needs-tutoring group', [CLASS]],
  ])('marks nobody when the active groups %s', async (_name, groups) => {
    const rows = await open(groups);
    expect(screen.queryByText(LABEL)).not.toBeInTheDocument();
    for (const item of rows) expect(item).not.toHaveClass('bg-dynamic-pink/10');
  });
});
