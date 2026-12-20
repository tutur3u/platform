import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { InstrumentsWorkspace } from '@/components/instruments/instruments-workspace';
import type { WalletOption } from '@/components/instruments/types';
import { getFinanceWorkspaceContext } from '@/lib/workspace';

export default async function WorkspaceInstrumentsPage({
  params,
}: {
  params: Promise<{ locale: string; wsId: string }>;
}) {
  await connection();
  if (process.env.ENABLE_FINANCE_INSTRUMENTS !== 'true') notFound();

  const { wsId } = await params;
  const context = await getFinanceWorkspaceContext(wsId);
  if (
    !context ||
    (!context.permissions.containsPermission('view_transactions') &&
      !context.permissions.containsPermission('manage_finance'))
  ) {
    notFound();
  }

  const canManage = context.permissions.containsPermission('manage_finance');
  const canCreateConfidential = context.permissions.containsPermission(
    'create_confidential_transactions'
  );

  let wallets: WalletOption[] = [];
  if (canManage) {
    const sbAdmin = await createAdminClient({ noCookie: true });
    const { data } = await sbAdmin
      .schema('private')
      .from('workspace_wallets')
      .select('id, name, type, currency')
      .eq('ws_id', context.wsId)
      .is('archived_at', null)
      .order('name', { ascending: true });
    wallets = (data ?? []).map((w) => ({
      id: w.id,
      name: w.name ?? w.id.slice(0, 8),
      type: w.type,
      currency: w.currency,
    }));
  }

  return (
    <InstrumentsWorkspace
      wsId={context.wsId}
      currency={context.currency}
      canManage={canManage}
      canCreateConfidential={canCreateConfidential}
      wallets={wallets}
    />
  );
}
