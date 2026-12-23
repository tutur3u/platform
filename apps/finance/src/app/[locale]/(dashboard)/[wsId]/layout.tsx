import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import NotificationPopover from '@tuturuuu/satellite/notification-popover';
import {
  getPendingWorkspaceInvitation,
  SatelliteWorkspaceInvitationCard,
} from '@tuturuuu/satellite/workspace-invitation';
import {
  getSidebarBehaviorUpdatedAt,
  getSidebarCollapsedState,
  parseSidebarBehavior,
} from '@tuturuuu/satellite/workspace-layout-helpers';
import { RealtimeLogProvider } from '@tuturuuu/supabase/next/realtime-log-provider';
import { FinanceCommandProvider } from '@tuturuuu/ui/finance/command/finance-command-provider';
import { FinanceLayoutControls } from '@tuturuuu/ui/finance/shared/finance-layout-controls';
import { QuickActions } from '@tuturuuu/ui/finance/shared/quick-actions';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { resolveSupportedCurrency } from '@tuturuuu/utils/currencies';
import {
  getPermissions,
  getWorkspace,
  getWorkspaceConfig,
} from '@tuturuuu/utils/workspace-helper';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { type ReactNode, Suspense } from 'react';
import { FinanceDashboardProvider } from '@/components/finance-dashboard-provider';
import { SidebarProvider } from '@/context/sidebar-context';
import { isFeeLockEnabled } from '@/lib/fee-lock-access';
import { getFinanceInvoicesState } from '@/lib/invoices-state';
import NavbarActions from '../../navbar-actions';
import { UserNav } from '../../user-nav';
import { getNavigationLinks } from './navigation';
import { Structure } from './structure';
import { WorkspaceRouteParams } from './workspace-route-params';

interface LayoutProps {
  params: Promise<{
    wsId: string;
  }>;
  children: ReactNode;
}

export default async function Layout({ children, params }: LayoutProps) {
  await connection();
  const { wsId: id } = await params;
  const requestHeaders = await headers();

  const user = await getSatelliteAppSessionUser('finance');
  if (!user?.id) redirect('/login');

  const workspace = await getWorkspace(id, { useAdmin: true, user });

  if (!workspace?.joined) {
    const invitation = await getPendingWorkspaceInvitation(id, requestHeaders);

    if (invitation) {
      return (
        <SatelliteWorkspaceInvitationCard
          afterDeclineHref="/"
          invitation={invitation}
          workspaceHref={`/${invitation.workspace.id}`}
        />
      );
    }
  }

  if (!workspace) notFound();
  if (!workspace?.joined) redirect('/');

  const wsId = workspace.id;
  const workspaceSlug = toWorkspaceSlug(wsId, {
    personal: !!workspace.personal,
  });
  const [permissions, currency, invoicesState] = await Promise.all([
    getPermissions({ user, wsId }),
    getWorkspaceConfig(wsId, 'DEFAULT_CURRENCY'),
    getFinanceInvoicesState(wsId),
  ]);
  const invoicesEnabled = invoicesState === 'on';
  // A failed lookup keeps the sidebar entries: they lead to a retry page.
  const invoicesListed = invoicesState !== 'off';
  // Skip the secret read unless this member can see invoices.
  const feeLockEnabled =
    invoicesListed &&
    permissions &&
    !permissions.withoutPermission('view_invoices')
      ? await isFeeLockEnabled(wsId)
      : false;
  const canCreateInvoices =
    invoicesEnabled &&
    (permissions?.containsPermission('create_invoices') ?? false);
  const resolvedCurrency = resolveSupportedCurrency(currency);

  const cookieStore = await cookies();
  const sidebarBehavior = parseSidebarBehavior(cookieStore);
  const sidebarBehaviorUpdatedAt = getSidebarBehaviorUpdatedAt(cookieStore);
  const defaultCollapsed = getSidebarCollapsedState(
    cookieStore,
    sidebarBehavior
  );

  return (
    <WorkspaceVisibilityProvider actorId={user.id}>
      <SidebarProvider
        initialBehavior={sidebarBehavior}
        initialBehaviorUpdatedAt={sidebarBehaviorUpdatedAt}
      >
        <Structure
          wsId={wsId}
          workspace={workspace}
          defaultCollapsed={defaultCollapsed}
          links={await getNavigationLinks({
            feeLockEnabled,
            invoicesEnabled: invoicesListed,
            permissions: permissions ?? undefined,
            personalOrWsId: workspaceSlug,
          })}
          actions={
            <Suspense
              key={user.id}
              fallback={
                <div className="h-10 w-22 animate-pulse rounded-lg bg-foreground/5" />
              }
            >
              <NavbarActions userId={user.id} />
            </Suspense>
          }
          notificationPopover={<NotificationPopover userId={user.id} />}
          userPopover={
            <Suspense
              key={user.id}
              fallback={
                <div className="h-10 w-10 animate-pulse rounded-lg bg-foreground/5" />
              }
            >
              <WorkspaceRouteParams wsId={wsId}>
                <UserNav hideMetadata />
              </WorkspaceRouteParams>
            </Suspense>
          }
        >
          <FinanceDashboardProvider>
            <RealtimeLogProvider wsId={wsId}>
              <FinanceLayoutControls />
              {children}
              <FinanceCommandProvider
                wsId={wsId}
                workspaceSlug={workspaceSlug}
                currency={resolvedCurrency}
                canCreateDebts={
                  permissions?.containsPermission('manage_finance') ?? false
                }
                canCreateInvoices={canCreateInvoices}
                canCreateRecurringTransactions={
                  permissions?.containsPermission('create_transactions') ??
                  false
                }
                canCreateTransactions={
                  permissions?.containsPermission('create_transactions') ??
                  false
                }
                canCreateWallets={
                  permissions?.containsPermission('create_wallets') ?? false
                }
                canViewInvoices={invoicesEnabled}
                canExportFinanceData={
                  permissions?.containsPermission('export_finance_data') ??
                  false
                }
                canManageFinance={
                  permissions?.containsPermission('manage_finance') ?? false
                }
                canUpdateWallets={
                  permissions?.containsPermission('update_wallets') ?? false
                }
              />
              <QuickActions
                wsId={workspaceSlug}
                canCreateDebts={
                  permissions?.containsPermission('manage_finance') ?? false
                }
                canCreateInvoices={canCreateInvoices}
                canCreateRecurringTransactions={
                  permissions?.containsPermission('create_transactions') ??
                  false
                }
                canCreateTransactions={
                  permissions?.containsPermission('create_transactions') ??
                  false
                }
                canCreateWallets={
                  permissions?.containsPermission('create_wallets') ?? false
                }
                canManageFinance={
                  permissions?.containsPermission('manage_finance') ?? false
                }
              />
            </RealtimeLogProvider>
          </FinanceDashboardProvider>
        </Structure>
      </SidebarProvider>
    </WorkspaceVisibilityProvider>
  );
}
