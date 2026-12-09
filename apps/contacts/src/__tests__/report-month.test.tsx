/** @vitest-environment jsdom */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../messages/en.json';
import vi_ from '../../messages/vi.json';

vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${JSON.stringify(values)}` : key,
}));
const listDashboard = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/internal-api')>()),
  listWorkspaceGroupReportDashboard: listDashboard,
}));
vi.mock('@/app/[locale]/[wsId]/reports/report-month-select', () => ({
  ReportMonthSelect: ({ value }: { value: string }) => <span>{value}</span>,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/workspace-1/users/reports/new',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { duplicateReportMessage } from '@/app/[locale]/[wsId]/users/reports/[reportId]/hooks/duplicate-report-message';
import { useReportMutations } from '@/app/[locale]/[wsId]/users/reports/[reportId]/hooks/use-report-mutations';
import { useSetReportMonth } from '@/app/[locale]/[wsId]/users/reports/[reportId]/hooks/use-set-report-month';
import { useNewReportMonth } from '@/app/[locale]/[wsId]/users/reports/[reportId]/report-month-field';
import { NewReportMonthField } from '@/app/[locale]/[wsId]/users/reports/[reportId]/new-report-month-field';
import { toast } from '@tuturuuu/ui/sonner';

const fetchMock = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockImplementation(() =>
    Promise.resolve(
      new Response('{"success":true,"id":"report-1"}', { status: 200 })
    )
  );
});
function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

it('saves the chosen report month as the period when a teacher creates a report', async () => {
  const { result } = renderHook(
    () =>
      useReportMutations({
        wsId: 'workspace-1',
        report: { user_id: 'student-1', group_id: 'group-1' },
        isNew: true,
        reportMonth: '2026-10',
      }),
    { wrapper }
  );
  await act(async () => {
    await result.current.createMutation.mutateAsync({
      title: 'Báo cáo 10/2026',
      content: 'Observation',
      feedback: 'Next step',
    });
  });
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(String(url)).toBe('/api/v1/workspaces/workspace-1/users/reports');
  expect(JSON.parse(init.body)).toMatchObject({
    cadence: 'monthly',
    period_start: '2026-10-01',
    period_end: '2026-10-31',
  });
});

it('edits only the report month on an existing report', async () => {
  const { result } = renderHook(() => useSetReportMonth('workspace-1'), {
    wrapper,
  });
  await act(async () => {
    await result.current.mutateAsync({
      reportId: 'report-1',
      month: '2026-09',
    });
  });
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(String(url)).toContain(
    '/api/v1/workspaces/workspace-1/users/reports/report-1'
  );
  expect(init.method).toBe('PUT');
  // Period only: no content field, so the review decision is kept.
  expect(JSON.parse(init.body)).toEqual({
    period_start: '2026-09-01',
    period_end: '2026-09-30',
  });
});

it('titles a new report written on 2 Nov for October and follows a month change', () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-02T09:00:00Z'));
  try {
    const { result } = renderHook(() => useNewReportMonth(true, ' Báo cáo '));
    expect(result.current.month).toBe('2026-10');
    expect(result.current.defaultTitle).toBe('Báo cáo 10/2026');
    const form = { getValues: () => 'Báo cáo 10/2026', setValue: vi.fn() };
    act(() => result.current.change('2026-09', form));
    expect(form.setValue).toHaveBeenCalledWith('title', 'Báo cáo 09/2026', {
      shouldDirty: true,
    });
    expect(result.current.month).toBe('2026-09');
    // A title the teacher typed is kept.
    const edited = { getValues: () => 'Báo cáo riêng', setValue: vi.fn() };
    act(() => result.current.change('2026-08', edited));
    expect(edited.setValue).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

describe('a duplicate report names the month it collides on', () => {
  const create = async (reportMonth?: string) => {
    const { result } = renderHook(
      () =>
        useReportMutations({
          wsId: 'workspace-1',
          report: { user_id: 'student-1', group_id: 'group-1' },
          isNew: true,
          reportMonth,
        }),
      { wrapper }
    );
    await act(async () => {
      await result.current.createMutation
        .mutateAsync({ title: 'Báo cáo 10/2026', content: 'a', feedback: 'b' })
        .catch(() => undefined);
    });
  };
  const conflict = (body: unknown) =>
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(typeof body === 'string' ? body : JSON.stringify(body), {
          status: 409,
        })
      )
    );

  it('names the cadence kind and the month of a period collision', async () => {
    conflict({
      message: 'Duplicate report exists',
      code: 'REPORT_PERIOD_EXISTS',
      cadence: 'monthly',
      period_start: '2026-10-01',
      period_end: '2026-10-31',
    });
    await create('2026-10');
    expect(toast.error).toHaveBeenCalledWith(
      'ws-reports.report_period_exists {"cadence":"reports-hub.monthly","month":"10/2026"}'
    );
  });

  it('uses the month being created when the body omits its period', async () => {
    conflict({
      message: 'Duplicate report exists',
      code: 'REPORT_PERIOD_EXISTS',
    });
    await create('2026-09');
    expect(toast.error).toHaveBeenCalledWith(
      'ws-reports.report_period_exists {"cadence":"reports-hub.monthly","month":"09/2026"}'
    );
  });

  it.each([
    ['a title collision', { code: 'REPORT_TITLE_EXISTS' }],
    ['a body without a code', { message: 'Duplicate report exists' }],
    ['a body that is not JSON', 'not json'],
  ])('keeps the generic message for %s', async (_name, body) => {
    conflict(body);
    await create('2026-10');
    expect(toast.error).toHaveBeenCalledWith(
      'ws-reports.duplicate_report_exists'
    );
  });
});

describe('the new report form', () => {
  const reportsKey = [
    'ws',
    'workspace-1',
    'group',
    'group-1',
    'user',
    'student-1',
    'reports',
  ];
  const renderField = (month: string, title = 'Báo cáo 10/2026') => {
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <NewReportMonthField
          anchor="2026-10"
          groupId="group-1"
          month={month}
          title={title}
          userId="student-1"
          wsId="workspace-1"
          onChange={vi.fn()}
        />
      </QueryClientProvider>
    );
    return client;
  };
  beforeEach(() =>
    listDashboard.mockResolvedValue({
      reports: [
        {
          cadence: 'monthly',
          period_start: '2026-10-01',
          period_end: '2026-10-31',
        },
        // Not a whole month: the create route would not reject it.
        {
          cadence: 'monthly',
          period_start: '2026-09-05',
          period_end: '2026-09-30',
        },
        {
          cadence: 'weekly',
          period_start: '2026-08-01',
          period_end: '2026-08-31',
        },
      ],
    })
  );

  it('shows the title that will be saved', () => {
    renderField('2026-11');
    expect(
      screen.getByText('report_title_sent {"title":"Báo cáo 10/2026"}')
    ).toBeTruthy();
  });

  it('warns, naming the month, when the student already has a report for it', async () => {
    renderField('2026-10');
    expect((await screen.findByRole('status')).textContent).toBe(
      'report_month_exists {"month":"10/2026"}'
    );
    expect(listDashboard).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      groupId: 'group-1',
      userId: 'student-1',
    });
  });

  it.each(['2026-11', '2026-09', '2026-08'])(
    'does not warn for %s once the reports have loaded',
    async (month) => {
      const client = renderField(month);
      await waitFor(() =>
        expect(client.getQueryState(reportsKey)?.status).toBe('success')
      );
      await act(async () => {});
      expect(screen.queryByRole('status')).toBeNull();
    }
  );
});

describe('the cadence label inside the duplicate message', () => {
  const body = {
    code: 'REPORT_PERIOD_EXISTS',
    cadence: 'monthly',
    period_start: '2026-10-01',
  };
  const labels = (monthly: string) =>
    ((key: string, values?: Record<string, string | number>) =>
      key === 'reports-hub.monthly'
        ? monthly
        : `${key} ${JSON.stringify(values)}`) as Parameters<
      typeof duplicateReportMessage
    >[1];
  it.each([
    ['en', 'Monthly', 'monthly'],
    ['vi', 'Hàng tháng', 'hàng tháng'],
  ])('is lowercased for %s', (locale, label, lowered) => {
    expect(duplicateReportMessage(body, labels(label), undefined, locale)).toBe(
      `ws-reports.report_period_exists {"cadence":"${lowered}","month":"10/2026"}`
    );
  });
});

describe('report month strings', () => {
  const hub = [
    'title_month_label',
    'title_month_scope',
    'title_month_scope_none',
    'no_title_month',
    'month_option',
    'all_months',
    'custom_range',
    'estimated_month',
    'estimated_month_hint',
    'set_month',
    'month_saved',
  ];
  const reports = [
    'report_month',
    'report_month_estimated',
    'report_month_exists',
    'report_period_exists',
    'report_title_sent',
    'duplicate_report_exists',
    'save_report_month',
    'report_month_saved',
  ];
  it.each([
    ['en', en],
    ['vi', vi_],
  ])('has every month string in %s', (_locale, messages) => {
    const bundle = messages as unknown as Record<
      string,
      Record<string, string>
    >;
    for (const key of hub) expect(bundle['reports-hub']?.[key]).toBeTruthy();
    for (const key of reports) expect(bundle['ws-reports']?.[key]).toBeTruthy();
  });
  it('uses the requested Vietnamese wording', () => {
    expect(vi_['reports-hub'].month_option).toBe('Tháng {month}');
    expect(vi_['reports-hub'].estimated_month).toBe('tháng ước tính');
    expect(en['reports-hub'].month_option).toBe('Month {month}');
    expect(en['reports-hub'].estimated_month).toBe('estimated month');
  });
});
