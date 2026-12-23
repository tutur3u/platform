import { Calendar, Video } from '@tuturuuu/icons';
import { LazyMeetSettingsDialog } from '@tuturuuu/meet-core/features/meet-settings/settings-mount';
import type { MeetSettingsSurface } from '@tuturuuu/meet-core/features/meet-settings/surface';
import { SidebarProvider } from '@tuturuuu/satellite/sidebar-context';
import { useDeferredUser } from '@tuturuuu/satellite/use-deferred-user';
import UserNavClient, {
  SatelliteSettingsDialogHost,
} from '@tuturuuu/satellite/user-nav-client';
import { RealtimeLogProvider } from '@tuturuuu/supabase/next/realtime-log-provider';
import { MeetingAiSettingsAvailability } from '@tuturuuu/meet-core/features/meeting-ai-settings/room-ai-settings';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { TTR_URL } from '@/constants/common';
import { Structure } from '../app/[locale]/[wsId]/structure';
import NotificationPopover from './notification-popover';
import { MeetSidebarSettings } from './sidebar-settings';
import type { MeetPageModel } from './page-model.server';

type WorkspaceModel = Extract<
  MeetPageModel,
  { kind: 'meetings' | 'meeting' | 'workspace-plans' }
>['workspace'];

export function WorkspaceView({
  workspace,
  locale,
  children,
  canManageVersionBadge,
  meeting,
}: {
  workspace: WorkspaceModel;
  locale: string;
  children: ReactNode;
  canManageVersionBadge: boolean;
  /** The meeting this page is about, on its details or ended page. */
  meeting?: MeetSettingsSurface['meeting'] & { ended: boolean };
}) {
  const t = useTranslations();
  const { workspaceSlug, wsId, user } = workspace;
  const profile = useDeferredUser(workspace.profile, user.id);
  const userPopover = (
    <UserNavClient
      externalSettingsHost
      user={profile.account}
      loading={profile.pending}
      locale={locale}
      hideMetadata
    />
  );
  const notificationPopover = <NotificationPopover userId={user.id} />;
  return (
    <WorkspaceVisibilityProvider actorId={user.id}>
      <SidebarProvider
        initialBehavior={workspace.behavior}
        initialBehaviorUpdatedAt={workspace.behaviorUpdatedAt}
      >
        <MeetingAiSettingsAvailability enabled>
          <SatelliteSettingsDialogHost
            centralUrl={TTR_URL}
            settingsDialog={
              <LazyMeetSettingsDialog
                surface={{
                  place: !meeting
                    ? 'workspace'
                    : meeting.ended
                      ? 'ended'
                      : 'meeting',
                  account: { id: user.id, user: profile.user },
                  workspace: {
                    id: wsId,
                    name: workspace.workspace.name ?? undefined,
                    member: true,
                    canManage: workspace.canManageMeetSettings,
                  },
                  meeting,
                  sidebar: <MeetSidebarSettings />,
                  canManageVersionBadge,
                }}
              />
            }
            user={profile.account}
          />
        </MeetingAiSettingsAvailability>
        <Structure
          actions={
            <div className="flex w-full items-center gap-1">
              <div className="min-w-0 flex-1">
                <UserNavClient
                  externalSettingsHost
                  user={profile.account}
                  loading={profile.pending}
                  locale={locale}
                />
              </div>
              {notificationPopover}
            </div>
          }
          defaultCollapsed={workspace.defaultCollapsed}
          links={[
            {
              title: t('sidebar_tabs.plans'),
              href: `/${workspaceSlug}/plans`,
              icon: <Calendar className="h-4 w-4" />,
            },
            {
              title: t('sidebar_tabs.meetings'),
              href: `/${workspaceSlug}/meetings`,
              icon: <Video className="h-4 w-4" />,
            },
          ]}
          notificationPopover={notificationPopover}
          userPopover={userPopover}
          workspace={workspace.workspace}
          wsId={wsId}
        >
          <RealtimeLogProvider wsId={wsId}>
            <div data-workspace-slug={workspaceSlug}>{children}</div>
          </RealtimeLogProvider>
        </Structure>
      </SidebarProvider>
    </WorkspaceVisibilityProvider>
  );
}
