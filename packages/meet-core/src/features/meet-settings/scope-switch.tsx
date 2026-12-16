'use client';

import { useQuery } from '@tanstack/react-query';
import { getWorkspace } from '@tuturuuu/internal-api';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import {
  SegmentedToggle,
  SegmentedToggleItem,
} from '../call/components/segmented-toggle';
import type { MeetSettingsScope } from './pages';
import type { MeetSettingsSurface } from './surface';

/** The workspace's name, for its own members only. */
function useWorkspaceName(workspace: MeetSettingsSurface['workspace']) {
  const { data } = useQuery({
    queryKey: ['meet-settings-workspace-name', workspace?.id],
    queryFn: async () => (await getWorkspace(workspace?.id ?? '')).name ?? null,
    enabled: !!workspace?.member && workspace.name === undefined,
    staleTime: 5 * 60_000,
    retry: false,
  });
  return workspace?.member ? (workspace.name ?? data ?? null) : null;
}

/** Whether changes apply to this meeting or to new ones in the workspace. */
export function ScopeSwitch({
  surface,
  scope,
  onScopeChange,
}: {
  surface: MeetSettingsSurface;
  scope: MeetSettingsScope;
  onScopeChange: (scope: MeetSettingsScope) => void;
}) {
  const t = useTranslations('meet.settings.scope');
  const hintId = useId();
  const workspace = useWorkspaceName(surface.workspace);
  return (
    <div className="grid gap-2">
      <SegmentedToggle
        aria-describedby={surface.meeting ? undefined : hintId}
        aria-label={t('label')}
        className="grid h-auto w-full grid-cols-2 sm:w-fit sm:max-w-full"
        value={scope}
        onValueChange={(next) => {
          if (next === 'meeting' || next === 'workspace') onScopeChange(next);
        }}
      >
        <SegmentedToggleItem
          className="h-auto min-h-8 min-w-0 whitespace-normal"
          disabled={!surface.meeting}
          value="meeting"
        >
          <span className="my-1">{t('meeting')}</span>
        </SegmentedToggleItem>
        <SegmentedToggleItem
          className="h-auto min-h-8 min-w-0 whitespace-normal"
          value="workspace"
        >
          <span className="my-1 line-clamp-2 min-w-0 break-words">
            {workspace
              ? t('new_meetings_in', { workspace })
              : t('new_meetings')}
          </span>
        </SegmentedToggleItem>
      </SegmentedToggle>
      {!surface.meeting && (
        <p id={hintId} className="text-muted-foreground text-sm">
          {t('no_meeting')}
        </p>
      )}
    </div>
  );
}
