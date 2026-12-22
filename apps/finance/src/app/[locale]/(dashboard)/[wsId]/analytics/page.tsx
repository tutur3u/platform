import { createAdminClient } from '@tuturuuu/supabase/next/server';
import AnalyticsPage from '@tuturuuu/ui/finance/analytics/analytics-page';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { loadReportCurrency } from '@/lib/report-currency';
import { getFinanceWorkspaceContext } from '@/lib/workspace';

interface Props {
  params: Promise<{
    wsId: string;
  }>;
}

export default async function WorkspaceAnalyticsPage({ params }: Props) {
  await connection();

  const { wsId: id } = await params;
  const context = await getFinanceWorkspaceContext(id);
  if (!context) notFound();
  const reportCurrency = await loadReportCurrency(
    await createAdminClient(),
    context.wsId
  );

  return (
    <AnalyticsPage
      wsId={context.wsId}
      currency={context.currency}
      reportCurrency={reportCurrency}
      canManageFinance={context.permissions.containsPermission(
        'manage_finance'
      )}
    />
  );
}
