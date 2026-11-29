import { useTranslations } from 'next-intl';
import { lazy, Suspense } from 'react';
import { MeetingsContent } from '../app/[locale]/[wsId]/meetings/meetings-content';
import type { MeetPageModel } from './page-model.server';
import { WorkspaceView } from './workspace-view';

const PlansView = lazy(() =>
  import('./plans-view').then((module) => ({ default: module.PlansView }))
);
const WorkspaceMeetSettingsPage = lazy(() =>
  import('@tuturuuu/meet-core/features/workspace-settings/workspace-meet-settings-page').then(
    (module) => ({ default: module.WorkspaceMeetSettingsPage })
  )
);
const MeetingView = lazy(() =>
  import('./meeting-view').then((module) => ({ default: module.MeetingView }))
);

export type WorkspacePageModel = Extract<
  MeetPageModel,
  { kind: 'workspace-plans' | 'meeting' | 'meetings' | 'meet-settings' }
>;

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
        <WorkspaceView {...shell}>
          <Suspense fallback={null}>
            <MeetingView model={model} />
          </Suspense>
        </WorkspaceView>
      );
    case 'meetings':
      return (
        <WorkspaceView {...shell}>
          <div className="container mx-auto max-w-5xl space-y-6 p-4 md:p-6">
            <h1 className="font-semibold text-2xl tracking-tight">
              {t('meetings_title')}
            </h1>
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
            <MeetingsContent
              accountId={model.workspace.user.id}
              canCreate={model.hosting.canCreate}
              search={model.paging.search}
              wsId={model.workspace.wsId}
            />
          </div>
        </WorkspaceView>
      );
    case 'meet-settings':
      return (
        <WorkspaceView {...shell}>
          <Suspense fallback={null}>
            <WorkspaceMeetSettingsPage wsId={model.workspace.wsId} />
          </Suspense>
        </WorkspaceView>
      );
    default: {
      const unreachable: never = model;
      return unreachable;
    }
  }
}
