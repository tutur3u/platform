import { MeetSettingsButton } from '@tuturuuu/meet-core/features/meet-settings/settings-button';
import { useDeferredUser } from '@tuturuuu/satellite/use-deferred-user';
import { useTranslations } from 'next-intl';
import { type ComponentProps, lazy, Suspense } from 'react';
import { MeetingsContent } from '../app/[locale]/[wsId]/meetings/meetings-content';
import { instantLobbyIdentity } from './instant-lobby-identity';
import type { MeetPageModel } from './page-model.server';
import { WorkspaceView } from './workspace-view';

const PlansView = lazy(() =>
  import('./plans-view').then((module) => ({ default: module.PlansView }))
);
const MeetingView = lazy(() =>
  import('./meeting-view').then((module) => ({ default: module.MeetingView }))
);

export type WorkspacePageModel = Extract<
  MeetPageModel,
  { kind: 'workspace-plans' | 'meeting' | 'meetings' }
>;

/** The meeting whose settings its details or ended page opens. */
function settingsMeeting({
  detail,
}: Extract<WorkspacePageModel, { kind: 'meeting' }>) {
  const ended = detail.kind === 'ended';
  return {
    id: detail.meeting.id,
    host: detail.isHost,
    recordings: ended ? detail.canReadRecordings : undefined,
    ended,
  };
}

/** New meeting opens the room directly until the saved name has arrived. */
function MeetingsWithLobby({
  instantLobby,
  profile,
  ...props
}: Omit<ComponentProps<typeof MeetingsContent>, 'instantLobby'> & {
  accountId: string;
  instantLobby: boolean;
  profile: WorkspacePageModel['workspace']['profile'];
}) {
  const { user, profileRead } = useDeferredUser(profile, props.accountId);
  return (
    <MeetingsContent
      {...props}
      instantLobby={
        instantLobby
          ? instantLobbyIdentity({ profile: user, profileRead })
          : undefined
      }
    />
  );
}

/**
 * The signed-in workspace shell and its list views. They share the sidebar,
 * Supabase client, forms and date pickers, so they load as one chunk that the
 * room, plan and public pages never download.
 */
export default function WorkspacePage({
  model,
}: {
  model: WorkspacePageModel;
}) {
  const t = useTranslations('meet.call');
  const shell = {
    canManageVersionBadge: model.showVersionBadge,
    locale: model.locale,
    workspace: model.workspace,
  };
  switch (model.kind) {
    case 'workspace-plans':
      return (
        <WorkspaceView {...shell}>
          <Suspense fallback={null}>
            <PlansView model={model} />
          </Suspense>
        </WorkspaceView>
      );
    case 'meeting':
      return (
        <WorkspaceView {...shell} meeting={settingsMeeting(model)}>
          <Suspense fallback={null}>
            <MeetingView model={model} />
          </Suspense>
        </WorkspaceView>
      );
    case 'meetings':
      return (
        <WorkspaceView {...shell}>
          <div className="container mx-auto max-w-5xl space-y-6 p-4 md:p-6">
            <div className="flex items-center justify-between gap-2">
              <h1 className="font-semibold text-2xl tracking-tight">
                {t('meetings_title')}
              </h1>
              <MeetSettingsButton variant="icon" />
            </div>
            {!model.hosting.canCreate && (
              <p
                className="rounded-xl border bg-muted/30 p-4 text-muted-foreground text-sm"
                role={model.hosting.unavailable ? 'alert' : undefined}
              >
                {t(
                  model.hosting.unavailable
                    ? 'hosting_unavailable'
                    : 'creation_restricted'
                )}
              </p>
            )}
            <MeetingsWithLobby
              accountId={model.workspace.user.id}
              canCreate={model.hosting.canCreate}
              instantLobby={model.hosting.instantLobby}
              profile={model.workspace.profile}
              search={model.paging.search}
              wsId={model.workspace.wsId}
            />
          </div>
        </WorkspaceView>
      );
    default: {
      const unreachable: never = model;
      return unreachable;
    }
  }
}
