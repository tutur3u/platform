import { SidebarProvider } from '@tuturuuu/satellite/sidebar-context';
import { RealtimeLogProvider } from '@tuturuuu/supabase/next/realtime-log-provider';
import { useTranslations } from 'next-intl';
import { useSyncExternalStore } from 'react';
import {
  getMailFolderHref,
  MAIL_FOLDERS,
  mailFolderIcons,
} from '../app/[locale]/(dashboard)/[wsId]/mail-folders';
import { MailSourceProvider } from '../app/[locale]/(dashboard)/[wsId]/mail-source';
import { MailUserNav } from '../app/[locale]/(dashboard)/[wsId]/mail-user-nav';
import { MailWorkspace } from '../app/[locale]/(dashboard)/[wsId]/mail-workspace';
import { Structure } from '../app/[locale]/(dashboard)/[wsId]/structure';
import { MailActorProvider } from '../components/mail-actor-provider';
import type { loadMailWorkspace } from './mail-workspace-model.server';
import { MailContentSkeleton } from './mail-workspace-skeleton';
import NotificationPopover from './notification-popover';

type Workspace = Extract<
  Awaited<ReturnType<typeof loadMailWorkspace>>,
  { kind: 'workspace' }
>;
const subscribe = () => () => undefined;

/** False for the server render and the hydration pass, true afterwards. */
function useHydrated() {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false
  );
}

export function MailWorkspaceView({
  workspace: model,
  locale,
}: {
  workspace: Workspace;
  locale: string;
}) {
  const t = useTranslations();
  const hydrated = useHydrated();
  const { actorId, profile, workspaceSlug, wsId } = model;
  const userPopover = (
    <MailUserNav locale={locale} user={profile} workspaceId={workspaceSlug} />
  );
  const notificationPopover = (
    <NotificationPopover
      userId={actorId}
      webAppUrl={model.notificationWebAppUrl}
    />
  );
  const links = MAIL_FOLDERS.map((folder) => {
    const Icon = mailFolderIcons[folder];
    return {
      href: getMailFolderHref(workspaceSlug, folder),
      icon: <Icon className="h-4 w-4" />,
      id: `mail.folder.${folder}`,
      matchExact: true,
      title: t(`mail.${folder}`),
    };
  });
  return (
    <MailSourceProvider connectedByDefault={model.connectedByDefault}>
      <MailActorProvider
        actorId={actorId}
        canConnectAccounts={model.canConnectAccounts}
      >
        <SidebarProvider
          initialBehavior={model.behavior}
          initialBehaviorUpdatedAt={model.behaviorUpdatedAt}
        >
          <Structure
            actions={
              <div className="flex w-full items-center gap-1">
                <div className="min-w-0 flex-1">
                  <MailUserNav
                    hideMetadata={false}
                    locale={locale}
                    user={profile}
                    workspaceId={workspaceSlug}
                  />
                </div>
                {notificationPopover}
              </div>
            }
            defaultCollapsed={model.defaultCollapsed}
            sidebarExpandedWidth={model.sidebarExpandedWidth}
            links={links}
            personalOrWsId={workspaceSlug}
            notificationPopover={notificationPopover}
            userPopover={userPopover}
            workspace={model.workspace}
            wsId={wsId}
          >
            <RealtimeLogProvider wsId={wsId} verifiedUserId={actorId}>
              <div data-workspace-slug={workspaceSlug}>
                {hydrated ? (
                  <MailWorkspace
                    workspaceId={workspaceSlug}
                    handoffWorkspaceId={wsId}
                  >
                    {null}
                  </MailWorkspace>
                ) : (
                  <MailContentSkeleton />
                )}
              </div>
            </RealtimeLogProvider>
          </Structure>
        </SidebarProvider>
      </MailActorProvider>
    </MailSourceProvider>
  );
}
