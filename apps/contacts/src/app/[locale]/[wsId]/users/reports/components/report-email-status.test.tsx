import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../messages/en.json';
import viMessages from '../../../../../../../messages/vi.json';
import { ReportActions } from '../[reportId]/components/report-actions';
import {
  getReportEmailStatus,
  type ReportEmailDelivery,
} from './report-email-status';

const DELIVERED_AT = '2026-12-20T03:15:00Z';

describe('getReportEmailStatus', () => {
  it.each<[string, ReportEmailDelivery, string | null]>([
    ['sent', { delivery_status: 'sent', delivered_at: DELIVERED_AT }, 'sent'],
    [
      'provider accepted, bookkeeping failed',
      { delivery_status: 'blocked', delivered_at: DELIVERED_AT },
      'sent',
    ],
    [
      'sent status without a send time',
      { delivery_status: 'sent', delivered_at: null },
      'unconfirmed',
    ],
    [
      'unknown outcome',
      {
        delivery_status: 'blocked',
        delivered_at: null,
        last_delivery_error:
          'Email delivery outcome is unknown. Check provider logs before retrying.',
      },
      'unconfirmed',
    ],
    ['queued', { delivery_status: 'queued' }, 'sending'],
    ['processing', { delivery_status: 'processing' }, 'sending'],
    ['failed', { delivery_status: 'failed' }, 'failed'],
    ['blocked', { delivery_status: 'blocked' }, 'failed'],
    [
      'never requested or only tested',
      { delivery_status: 'draft' },
      'not_sent',
    ],
    ['cancelled', { delivery_status: 'cancelled' }, 'not_sent'],
    ['skipped', { delivery_status: 'skipped' }, 'not_sent'],
    ['no delivery data', {}, null],
  ])('%s', (_name, report, expected) => {
    expect(getReportEmailStatus(report)).toBe(expected);
  });
});

function renderActions(
  locale: 'en' | 'vi',
  report?: ReportEmailDelivery,
  isNew = false
) {
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'en' ? en : viMessages}
      timeZone="Asia/Ho_Chi_Minh"
    >
      <ReportActions
        isExportBlockedByStatus={false}
        isExporting={false}
        isPaginationReady
        paginationPageCount={1}
        handlePdfExport={vi.fn()}
        handlePrintExport={vi.fn()}
        handlePngExport={vi.fn()}
        reportTheme="auto"
        setReportTheme={vi.fn()}
        defaultExportType="pdf"
        setDefaultExportType={vi.fn()}
        printAfterExport={false}
        setPrintAfterExport={vi.fn()}
        isNew={isNew}
        report={report}
      />
    </NextIntlClientProvider>
  );
}

describe('report email tag', () => {
  it.each([
    ['en', /^Email sent · .*2026/],
    ['vi', /^Đã gửi email · .*2026/],
  ] as const)('shows the sent time in %s', (locale, label) => {
    renderActions(locale, {
      delivery_status: 'sent',
      delivered_at: DELIVERED_AT,
    });
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('never claims a send for an approved report that was not emailed', () => {
    renderActions('vi', { delivery_status: 'draft', delivered_at: null });
    expect(screen.getByText('Chưa gửi email')).toBeInTheDocument();
    expect(screen.queryByText(/Đã gửi email/)).not.toBeInTheDocument();
  });

  it('shows no tag for a new report', () => {
    renderActions('en', { delivery_status: 'draft' }, true);
    expect(screen.queryByText(/^Email/)).not.toBeInTheDocument();
  });
});
