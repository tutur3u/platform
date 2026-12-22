import { isValidTimezone } from '@tuturuuu/utils/timezone';
import type { PermissionsResult } from '@tuturuuu/utils/workspace-helper';
import { notFound } from 'next/navigation';
import { FinanceOverviewMetrics } from './finance-overview-metrics';
import type { FinanceDashboardSearchParams } from './shared/metrics';
import { resolvePeriod } from './overview/period';

interface Props {
  wsId: string;
  actorId: string;
  timezone: string | null;
  canViewInvoices: boolean;
  currency: string;
  permissions: PermissionsResult;
  searchParams: FinanceDashboardSearchParams;
}
export default function FinancePage({
  wsId,
  actorId,
  timezone,
  canViewInvoices,
  currency,
  permissions,
  searchParams,
}: Props) {
  if (!permissions.containsPermission('view_finance_stats')) return notFound();
  const today = new Intl.DateTimeFormat('sv-SE', {
    timeZone:
      timezone && timezone !== 'auto' && isValidTimezone(timezone)
        ? timezone
        : 'UTC',
  }).format(new Date());
  const { key, range } = resolvePeriod(searchParams, today);
  const canConfidential = permissions.containsPermission(
    'view_confidential_amount'
  );
  const confidentialParam =
    searchParams.includeConfidential === 'true'
      ? true
      : searchParams.includeConfidential === 'false'
        ? false
        : undefined;
  return (
    <FinanceOverviewMetrics
      key={`${actorId}:${wsId}`}
      wsId={wsId}
      currency={currency}
      actorId={actorId}
      canEdit={permissions.containsPermission('update_transactions')}
      canRead={permissions.containsPermission('view_transactions')}
      canViewInvoices={canViewInvoices}
      canViewDescription={permissions.containsPermission(
        'view_confidential_description'
      )}
      canManage={permissions.containsPermission('manage_finance')}
      canConfidential={canConfidential}
      confidential={canConfidential && confidentialParam !== false}
      confidentialOverride={confidentialParam}
      preset={key}
      range={range}
    />
  );
}
