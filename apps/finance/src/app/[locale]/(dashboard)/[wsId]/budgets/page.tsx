import { createAdminClient } from '@tuturuuu/supabase/next/server';
import BudgetsPage from '@tuturuuu/ui/finance/budgets/budgets-page';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { loadReportCurrency } from '@/lib/report-currency';
import { getFinanceWorkspaceContext } from '@/lib/workspace';

interface Props {
  params: Promise<{
    wsId: string;
  }>;
  searchParams: Promise<{
    create?: string;
    q?: string;
    page?: string;
    pageSize?: string;
  }>;
}

export default async function WorkspaceBudgetsPage({
  params,
  searchParams,
}: Props) {
  await connection();

  const { wsId: id } = await params;
  const context = await getFinanceWorkspaceContext(id);
  if (!context) notFound();
  const reportCurrency = await loadReportCurrency(
    await createAdminClient(),
    context.wsId
  );
  const sp = await searchParams;

  return (
    <BudgetsPage
      wsId={context.wsId}
      currency={reportCurrency ?? context.currency}
      searchParams={sp}
    />
  );
}
