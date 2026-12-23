import FinancePage from '@tuturuuu/ui/finance/finance-page';
import type { FinanceDashboardSearchParams } from '@tuturuuu/ui/finance/shared/metrics';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getFinanceInvoicesState } from '@/lib/invoices-state';
import { getFinanceWorkspaceContext } from '@/lib/workspace';

interface Props {
  params: Promise<{
    wsId: string;
  }>;
  searchParams: Promise<FinanceDashboardSearchParams>;
}

export default async function WorkspaceFinancePage({
  params,
  searchParams,
}: Props) {
  await connection();

  const { wsId: id } = await params;
  const context = await getFinanceWorkspaceContext(id);
  if (!context) notFound();
  const canViewInvoices =
    context.permissions.containsPermission('view_invoices') &&
    (await getFinanceInvoicesState(context.wsId)) === 'on';
  const sp = await searchParams;
  return (
    <FinancePage
      wsId={context.wsId}
      actorId={context.user.id}
      timezone={context.timezone}
      canViewInvoices={canViewInvoices}
      searchParams={sp}
      currency={context.currency}
      permissions={context.permissions}
    />
  );
}
