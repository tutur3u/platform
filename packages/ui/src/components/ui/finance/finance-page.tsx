import type { PermissionsResult } from '@tuturuuu/utils/workspace-helper';
import { notFound } from 'next/navigation';
import { FinanceOverviewMetrics } from './finance-overview-metrics';
import type { FinanceDashboardSearchParams } from './shared/metrics';
import { resolvePeriod } from './overview/period';

interface Props {
  wsId: string;
  actorId: string;
  timezone: string | null;
  currency: string;
  permissions: PermissionsResult;
  searchParams: FinanceDashboardSearchParams;
}
export default function FinancePage({
  wsId,
  actorId,
  timezone,
  currency,
  permissions,
  searchParams,
}: Props) {
  if (!permissions.containsPermission('view_finance_stats')) return notFound();
  const today = new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone || 'UTC',
  }).format(new Date());
  const { key, range } = resolvePeriod(searchParams, today);
  const canConfidential = permissions.containsPermission(
    'view_confidential_amount'
  );
  return (
    <FinanceOverviewMetrics
      key={`${actorId}:${wsId}:${range.startDate}:${range.endDate}`}
      wsId={wsId}
      currency={currency}
      actorId={actorId}
      canRead={permissions.containsPermission('view_transactions')}
      canManage={permissions.containsPermission('manage_finance')}
      canConfidential={canConfidential}
      confidential={
        canConfidential && searchParams.includeConfidential !== 'false'
      }
      preset={key}
      range={range}
    />
  );
}
