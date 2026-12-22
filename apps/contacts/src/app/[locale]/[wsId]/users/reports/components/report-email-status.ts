export type ReportEmailStatus =
  | 'sent'
  | 'sending'
  | 'unconfirmed'
  | 'failed'
  | 'not_sent';

export interface ReportEmailDelivery {
  delivered_at?: string | null;
  delivery_status?: string | null;
  last_delivery_error?: string | null;
}

/**
 * Whether the report email went out, from recorded delivery evidence only.
 * `delivered_at` is written when the email provider accepts a real send; test
 * sends never set it. A status of `sent` without it is not proof, and neither
 * is an unknown provider outcome proof that nothing was sent.
 */
export function getReportEmailStatus(
  report: ReportEmailDelivery
): ReportEmailStatus | null {
  if (report.delivered_at) return 'sent';

  const error = report.last_delivery_error?.toLowerCase() ?? '';
  if (
    report.delivery_status === 'sent' ||
    error.includes('outcome is unknown') ||
    error.includes('provider accepted')
  )
    return 'unconfirmed';

  switch (report.delivery_status) {
    case 'queued':
    case 'processing':
      return 'sending';
    case 'failed':
    case 'blocked':
      return 'failed';
    case 'draft':
    case 'cancelled':
    case 'skipped':
      return 'not_sent';
    default:
      return null;
  }
}
