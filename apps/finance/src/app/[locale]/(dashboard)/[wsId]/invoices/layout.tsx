import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { InvoicesDisabledState } from '@/components/invoices/invoices-disabled-state';
import { isFinanceInvoicesEnabled } from '@/lib/invoices-module';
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

  if (await isFinanceInvoicesEnabled(workspace.id)) return children;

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
