import {
  isReportMonth,
  reportMonthLabel,
} from '@tuturuuu/users-core/features/reports/report-month';

type Translate = (
  key: string,
  values?: Record<string, string | number>
) => string;

const CADENCES = ['weekly', 'monthly', 'quarterly', 'yearly'];

/**
 * Message for a 409 answer to a report create. The body's `code` names the
 * cause: a period collision names the cadence kind and the month (falling back
 * to the month being created when the body omits its period); a title
 * collision and a body without a code use the title message. `locale` casts
 * the cadence label to lowercase for the sentence.
 */
export function duplicateReportMessage(
  body: unknown,
  t: Translate,
  reportMonth?: string,
  locale?: string
) {
  const { code, cadence, period_start } = (
    body && typeof body === 'object' ? body : {}
  ) as Record<string, unknown>;
  if (code === 'REPORT_PERIOD_EXISTS') {
    const saved =
      typeof period_start === 'string' ? period_start.slice(0, 7) : undefined;
    const month = isReportMonth(saved) ? saved : reportMonth;
    if (month && isReportMonth(month))
      return t('ws-reports.report_period_exists', {
        // The label sits mid-sentence, so it is lowercased for the locale.
        cadence: t(
          `reports-hub.${
            typeof cadence === 'string' && CADENCES.includes(cadence)
              ? cadence
              : 'monthly'
          }`
        ).toLocaleLowerCase(locale),
        month: reportMonthLabel(month),
      });
  }
  return t('ws-reports.duplicate_report_exists');
}
