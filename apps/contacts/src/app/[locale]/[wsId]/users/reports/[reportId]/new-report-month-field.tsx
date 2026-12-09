'use client';

import { reportMonthLabel } from '@tuturuuu/users-core/features/reports/report-month';
import { useTranslations } from 'next-intl';
import { ReportMonthSelect } from '../../../reports/report-month-select';
import { useExistingReportMonths } from './hooks/use-existing-report-months';

/**
 * Month picker of a new monthly report. It shows the title that will be saved
 * and warns when the student already has a report for the month in this class.
 * The warning does not block saving: the create route stays authoritative.
 */
export function NewReportMonthField({
  anchor,
  groupId,
  month,
  onChange,
  title,
  userId,
  wsId,
}: {
  anchor: string;
  groupId?: string | null;
  month: string;
  onChange: (month: string) => void;
  title: string;
  userId?: string | null;
  wsId: string;
}) {
  const t = useTranslations('ws-reports');
  const existing = useExistingReportMonths({
    enabled: true,
    groupId,
    userId,
    wsId,
  });
  return (
    <div className="mb-3 grid gap-1.5 text-sm">
      <label className="grid gap-1.5">
        <span className="font-medium">{t('report_month')}</span>
        <ReportMonthSelect
          anchor={anchor}
          ariaLabel={t('report_month')}
          value={month}
          onChange={onChange}
        />
      </label>
      {existing.data?.has(month) ? (
        <p role="status" className="text-warning text-xs">
          {t('report_month_exists', { month: reportMonthLabel(month) })}
        </p>
      ) : null}
      {title.trim() ? (
        <p className="break-words text-muted-foreground text-xs">
          {t('report_title_sent', { title: title.trim() })}
        </p>
      ) : null}
    </div>
  );
}
