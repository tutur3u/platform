/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type LatestApprovedLog = {
  title?: string;
  content?: string;
  feedback?: string;
} | null;

let latestApprovedLogState: LatestApprovedLog = null;

const mutationMocks = vi.hoisted(() => ({
  createMutate: vi.fn(),
  updateMutate: vi.fn(),
  options: vi.fn(),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => 'en',
  useFormatter: () => ({
    dateTime: (value: Date) => value.toISOString(),
  }),
}));

vi.mock('next-themes', () => ({
  useTheme: () => ({ resolvedTheme: 'light' }),
}));

vi.mock('@tuturuuu/users-ui/hooks/use-config-map', () => ({
  useConfigMap: () => ({
    getConfig: () => null,
  }),
}));

vi.mock(
  '@/app/[locale]/[wsId]/users/reports/[reportId]/hooks/use-report-history',
  () => ({
    useReportHistory: () => ({
      logsQuery: { data: [] },
      selectedLog: null,
      setSelectedLog: vi.fn(),
      formatRelativeTime: vi.fn(),
      latestApprovedLog: latestApprovedLogState,
      isLoadingRejectedBase: false,
    }),
  })
);

vi.mock(
  '@/app/[locale]/[wsId]/users/reports/[reportId]/hooks/use-report-mutations',
  () => ({
    useReportMutations: (options: unknown) => ({
      ...mutationMocks.options(options),
      createMutation: { mutate: mutationMocks.createMutate, isPending: false },
      updateMutation: { mutate: mutationMocks.updateMutate, isPending: false },
      deleteMutation: { mutate: vi.fn(), isPending: false },
      updateScoresMutation: { mutateAsync: vi.fn(), isPending: false },
      approveMutation: { mutate: vi.fn(), isPending: false },
      rejectMutation: { mutate: vi.fn(), isPending: false },
    }),
  })
);

vi.mock(
  '@/app/[locale]/[wsId]/users/reports/[reportId]/hooks/use-report-export',
  () => ({
    useReportExport: () => ({
      handlePdfExport: vi.fn(),
      handlePrintExport: vi.fn(),
      handlePngExport: vi.fn(),
      isExporting: false,
      defaultExportType: 'pdf',
      setDefaultExportType: vi.fn(),
      printAfterExport: false,
      setPrintAfterExport: vi.fn(),
    }),
  })
);

vi.mock(
  '@/app/[locale]/[wsId]/users/reports/[reportId]/hooks/use-report-dynamic-text',
  () => ({
    useReportDynamicText: () => (text: string) => text,
  })
);

vi.mock(
  '@/app/[locale]/[wsId]/users/reports/[reportId]/hooks/use-existing-report-months',
  () => ({ useExistingReportMonths: () => ({ data: undefined }) })
);

vi.mock('@tuturuuu/ui/custom/report-preview', () => ({
  default: () => <div data-testid="report-preview" />,
}));

vi.mock(
  '@/app/[locale]/[wsId]/users/reports/[reportId]/components/report-history',
  () => ({
    ReportHistory: () => null,
  })
);

vi.mock(
  '@/app/[locale]/[wsId]/users/reports/[reportId]/components/report-actions',
  () => ({
    ReportActions: () => null,
  })
);

vi.mock(
  '@/app/[locale]/[wsId]/users/reports/[reportId]/components/delete-report-dialog',
  () => ({
    DeleteReportDialog: () => null,
  })
);

vi.mock(
  '@/app/[locale]/(dashboard)/[wsId]/approvals/components/reject-dialog',
  () => ({
    RejectDialog: () => null,
  })
);

vi.mock('@tuturuuu/users-ui/components/score-display', () => ({
  default: () => null,
}));

import EditableReportPreview from '@/app/[locale]/[wsId]/users/reports/[reportId]/editable-report-preview';

function openExistingReportEditor() {
  expect(
    screen.queryByLabelText('user-report-data-table.title')
  ).not.toBeInTheDocument();

  fireEvent.click(
    screen.getByRole('button', { name: 'ws-reports.edit_report' })
  );
}

describe('EditableReportPreview form reset behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    latestApprovedLogState = {
      title: 'Approved title',
      content: 'Approved content',
      feedback: 'Approved feedback',
    };
  });

  it('keeps the monthly report editor within the viewport and scrollable', () => {
    render(
      <EditableReportPreview
        wsId="ws-1"
        report={{
          id: 'report-1',
          user_id: 'user-1',
          user_name: 'Test User',
          group_id: 'group-1',
          group_name: 'Test Group',
          title: 'Current title',
          content: 'Current content',
          feedback: 'Current feedback',
          report_approval_status: 'PENDING',
          scores: [],
        }}
        configs={[]}
        isNew={false}
        canUpdateReports
      />
    );

    openExistingReportEditor();

    expect(screen.getByRole('dialog')).toHaveClass(
      'max-h-[calc(100dvh-1rem)]',
      'grid-rows-[auto_minmax(0,1fr)]',
      'overflow-hidden'
    );
    expect(screen.getByTestId('monthly-report-form-scroll-region')).toHaveClass(
      'min-h-0',
      'touch-pan-y',
      'overflow-y-auto',
      'overscroll-contain'
    );
  });

  it('shows the saved rejected revision and preserves local edits', () => {
    const report = {
      id: 'report-1',
      user_id: 'user-1',
      user_name: 'Test User',
      group_id: 'group-1',
      group_name: 'Test Group',
      creator_name: 'Manager',
      title: 'Current title',
      content: 'Current content',
      feedback: 'Current feedback',
      report_approval_status: 'REJECTED' as const,
      scores: [],
    };

    const { rerender } = render(
      <EditableReportPreview
        wsId="ws-1"
        report={report}
        configs={[]}
        isNew={false}
        canUpdateReports
      />
    );

    openExistingReportEditor();

    const titleInput = screen.getByLabelText('user-report-data-table.title');
    const contentInput = screen.getByLabelText(
      'user-report-data-table.content'
    );
    const feedbackInput = screen.getByLabelText(
      'user-report-data-table.feedback'
    );

    expect(titleInput).not.toBeDisabled();
    expect(titleInput).toHaveValue('Current title');
    expect(contentInput).toHaveValue('Current content');
    expect(feedbackInput).toHaveValue('Current feedback');

    fireEvent.change(titleInput, { target: { value: 'Typed by user' } });
    expect(titleInput).toHaveValue('Typed by user');

    latestApprovedLogState = {
      title: 'Approved title',
      content: 'Approved content',
      feedback: 'Approved feedback',
    };

    rerender(
      <EditableReportPreview
        wsId="ws-1"
        report={{ ...report }}
        configs={[]}
        isNew={false}
        canUpdateReports
      />
    );

    expect(screen.getByLabelText('user-report-data-table.title')).toHaveValue(
      'Typed by user'
    );
  });

  it('lets create-only members create a new report', async () => {
    render(
      <EditableReportPreview
        wsId="ws-1"
        report={{
          user_id: 'user-1',
          user_name: 'Test User',
          group_id: 'group-1',
          group_name: 'Test Group',
          creator_name: 'Manager',
          title: '',
          content: '',
          feedback: '',
          scores: [],
        }}
        configs={[]}
        isNew
        canCreateReports
      />
    );

    const titleInput = screen.getByLabelText('user-report-data-table.title');
    const contentInput = screen.getByLabelText(
      'user-report-data-table.content'
    );
    const feedbackInput = screen.getByLabelText(
      'user-report-data-table.feedback'
    );

    expect(titleInput).not.toBeDisabled();
    expect(contentInput).not.toBeDisabled();
    expect(feedbackInput).not.toBeDisabled();

    fireEvent.change(titleInput, {
      target: { value: 'May report' },
    });
    fireEvent.change(contentInput, {
      target: { value: 'Progress notes' },
    });
    fireEvent.change(feedbackInput, {
      target: { value: 'Family feedback' },
    });

    const createButton = screen.getByRole('button', {
      name: 'ws-reports.create_report',
    });
    expect(createButton).not.toBeDisabled();

    fireEvent.submit(createButton.closest('form')!);

    await waitFor(() => {
      expect(mutationMocks.createMutate).toHaveBeenCalledWith({
        title: 'May report',
        content: 'Progress notes',
        feedback: 'Family feedback',
      });
    });
    expect(mutationMocks.updateMutate).not.toHaveBeenCalled();
  });

  it('creates a report for the previous month during the first 10 days', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-02T09:00:00+07:00'));
    try {
      render(
        <EditableReportPreview
          wsId="ws-1"
          report={{
            user_id: 'user-1',
            group_id: 'group-1',
            title: '',
            content: '',
            feedback: '',
            scores: [],
          }}
          configs={[]}
          isNew
          canCreateReports
        />
      );
      expect(screen.getByText('report_month')).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('user-report-data-table.title'), {
        target: { value: 'October report' },
      });
      fireEvent.submit(
        screen
          .getByRole('button', { name: 'ws-reports.create_report' })
          .closest('form')!
      );
      await waitFor(() => {
        expect(mutationMocks.createMutate).toHaveBeenCalledWith(
          expect.objectContaining({ title: 'October report' })
        );
      });
      // The create call saves this month as the report's period.
      expect(mutationMocks.options).toHaveBeenLastCalledWith(
        expect.objectContaining({ isNew: true, reportMonth: '2026-10' })
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps field keyboard input away from page-level shortcut handlers', () => {
    render(
      <EditableReportPreview
        wsId="ws-1"
        report={{
          user_id: 'user-1',
          user_name: 'Test User',
          group_id: 'group-1',
          group_name: 'Test Group',
          creator_name: 'Manager',
          title: '',
          content: '',
          feedback: '',
          scores: [],
        }}
        configs={[]}
        isNew
        canCreateReports
      />
    );

    const pageShortcutHandler = vi.fn((event: KeyboardEvent) => {
      event.preventDefault();
    });
    document.addEventListener('keydown', pageShortcutHandler);

    const titleInput = screen.getByLabelText('user-report-data-table.title');
    const contentInput = screen.getByLabelText(
      'user-report-data-table.content'
    );
    const feedbackInput = screen.getByLabelText(
      'user-report-data-table.feedback'
    );

    fireEvent.keyDown(titleInput, { key: 'a' });
    fireEvent.keyDown(contentInput, { key: 'b' });
    fireEvent.keyDown(feedbackInput, { key: 'c' });

    document.removeEventListener('keydown', pageShortcutHandler);

    expect(pageShortcutHandler).not.toHaveBeenCalled();
  });

  it('keeps new report fields editable even when create submit is blocked', () => {
    render(
      <EditableReportPreview
        wsId="ws-1"
        report={{
          user_id: 'user-1',
          user_name: 'Test User',
          group_id: 'group-1',
          group_name: 'Test Group',
          creator_name: 'Manager',
          title: '',
          content: '',
          feedback: '',
          scores: [],
        }}
        configs={[]}
        isNew
      />
    );

    const titleInput = screen.getByLabelText('user-report-data-table.title');
    const contentInput = screen.getByLabelText(
      'user-report-data-table.content'
    );
    const feedbackInput = screen.getByLabelText(
      'user-report-data-table.feedback'
    );

    expect(titleInput).not.toBeDisabled();
    expect(contentInput).not.toBeDisabled();
    expect(feedbackInput).not.toBeDisabled();

    fireEvent.change(titleInput, {
      target: { value: 'Draft report title' },
    });
    fireEvent.change(contentInput, {
      target: { value: 'Draft report content' },
    });
    fireEvent.change(feedbackInput, {
      target: { value: 'Draft report feedback' },
    });

    expect(screen.getByLabelText('user-report-data-table.title')).toHaveValue(
      'Draft report title'
    );
    expect(screen.getByLabelText('user-report-data-table.content')).toHaveValue(
      'Draft report content'
    );
    expect(
      screen.getByLabelText('user-report-data-table.feedback')
    ).toHaveValue('Draft report feedback');
    expect(
      screen.getByRole('button', { name: 'ws-reports.create_report' })
    ).toBeDisabled();
    expect(
      screen.getByText('ws-reports.create_permission_required')
    ).toBeInTheDocument();
  });

  it('keeps basic fields editable but blocks saving without update permission', () => {
    render(
      <EditableReportPreview
        wsId="ws-1"
        report={{
          id: 'report-1',
          user_id: 'user-1',
          user_name: 'Test User',
          group_id: 'group-1',
          group_name: 'Test Group',
          creator_name: 'Manager',
          title: 'Current title',
          content: 'Current content',
          feedback: '',
          report_approval_status: 'PENDING',
          scores: [],
        }}
        configs={[]}
        isNew={false}
      />
    );

    openExistingReportEditor();

    const titleInput = screen.getByLabelText('user-report-data-table.title');
    const contentInput = screen.getByLabelText(
      'user-report-data-table.content'
    );
    const feedbackInput = screen.getByLabelText(
      'user-report-data-table.feedback'
    );

    expect(titleInput).not.toBeDisabled();
    expect(contentInput).not.toBeDisabled();
    expect(feedbackInput).not.toBeDisabled();

    fireEvent.change(titleInput, {
      target: { value: 'Local title draft' },
    });
    fireEvent.change(contentInput, {
      target: { value: 'Local content draft' },
    });
    fireEvent.change(feedbackInput, {
      target: { value: 'Local feedback draft' },
    });

    expect(screen.getByLabelText('user-report-data-table.title')).toHaveValue(
      'Local title draft'
    );
    expect(screen.getByLabelText('user-report-data-table.content')).toHaveValue(
      'Local content draft'
    );
    expect(
      screen.getByLabelText('user-report-data-table.feedback')
    ).toHaveValue('Local feedback draft');
    expect(
      screen.getByRole('button', { name: 'ws-reports.save_report' })
    ).toBeDisabled();
    expect(
      screen.getByText('ws-reports.update_permission_required')
    ).toBeInTheDocument();
  });

  it('keeps edit and delete actions visible for an existing report', () => {
    render(
      <EditableReportPreview
        wsId="ws-1"
        report={{
          id: 'report-1',
          user_id: 'user-1',
          user_name: 'Test User',
          group_id: 'group-1',
          group_name: 'Test Group',
          creator_name: 'Manager',
          title: 'May report',
          content: 'Progress notes',
          feedback: 'Family feedback',
          scores: [],
        }}
        configs={[]}
        isNew={false}
        canDeleteReports
        canUpdateReports
      />
    );

    expect(
      screen.getByRole('button', { name: 'ws-reports.edit_report' })
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'ws-reports.delete_report' })
    ).toBeVisible();
  });
});
