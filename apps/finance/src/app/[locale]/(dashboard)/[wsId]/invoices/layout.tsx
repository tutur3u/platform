import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { InvoicesDisabledState } from '@/components/invoices/invoices-disabled-state';
import { InvoicesUnavailableState } from '@/components/invoices/invoices-unavailable-state';
import { getFinanceInvoicesState } from '@/lib/invoices-state';
import {
  getFinanceWorkspace,
  getFinanceWorkspacePermissions,
} from '@/lib/workspace';

export default async function InvoicesLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ wsId: string }>;
}) {
  await connection();
  const { wsId } = await params;
  const workspace = await getFinanceWorkspace(wsId);
  if (!workspace) notFound();

  const state = await getFinanceInvoicesState(workspace.id);
  if (state === 'on') return children;
  if (state === 'unknown') return <InvoicesUnavailableState />;

  const permissions = await getFinanceWorkspacePermissions(workspace.id);

  return (
    <InvoicesDisabledState
      canEnable={
        permissions?.containsPermission('manage_workspace_settings') ?? false
      }
      wsId={workspace.id}
    />
  );
}
