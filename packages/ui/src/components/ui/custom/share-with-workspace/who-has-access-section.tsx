'use client';

import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { SettingsSection } from '../settings-section';
import { ShareGrantList } from './share-grant-list';
import {
  type ShareWithWorkspaceProps,
  ShareWithWorkspaceDialog,
} from './share-with-workspace-dialog';
import {
  useResourceGrantMutations,
  useResourceGrantsView,
} from './use-resource-grants';

/**
 * Inline "Who has access" settings section. Managers get the share dialog and
 * row controls; other members see the list read-only. Renders nothing when the
 * caller may not see the grants at all.
 */
export function WhoHasAccessSection({
  wsId,
  resourceType,
  resourceId,
  resourceName,
}: ShareWithWorkspaceProps) {
  const t = useTranslations('share-with-workspace');
  const resource = useMemo(
    () => ({ resourceType, resourceId }),
    [resourceType, resourceId]
  );
  const { view, refetch } = useResourceGrantsView(wsId, resource);
  const mutations = useResourceGrantMutations(wsId, resource);

  if (view.kind === 'hidden') return null;

  return (
    <SettingsSection
      title={t('who_has_access')}
      action={
        view.kind === 'ready' && view.canManage ? (
          <ShareWithWorkspaceDialog
            wsId={wsId}
            resourceType={resourceType}
            resourceId={resourceId}
            resourceName={resourceName}
          />
        ) : undefined
      }
    >
      <ShareGrantList
        view={view}
        onRetry={() => void refetch()}
        mutations={mutations}
      />
    </SettingsSection>
  );
}
