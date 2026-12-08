'use client';

import { FolderOpen, Plus } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Dialog } from '@tuturuuu/ui/dialog';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ActivityPanel, type ActivityState } from '../tools/activity-panel';
import { useMeetTool } from '../tools/context';
import type { MeetToolPanelProps } from '../tools/live-activities/meet-tool';
import { useSharedWorkspaceItem } from './use-workspace-items';
import { WorkspaceItemCard } from './workspace-item-card';
import { WorkspaceItemPicker } from './workspace-item-picker';

/**
 * The Workspace activity: the item shared with the room, as a card each
 * viewer receives from the server. People who run the room's activities
 * share, switch and close it; everyone else sees only the card.
 */
export function WorkspaceItemPanel({
  meetingId = 'meeting',
  onClose,
}: MeetToolPanelProps) {
  const t = useTranslations('meet.call.workspace_items');
  const { enabled, requiresAccount, canManage, canRunActivities } =
    useMeetTool();
  const signedIn = !requiresAccount;
  const shared = useSharedWorkspaceItem(meetingId, enabled && signedIn);
  const [picking, setPicking] = useState(false);
  const runner =
    signedIn && (canManage || canRunActivities === true) && shared.canManage;
  const close = () => onClose?.();

  const state: ActivityState = !signedIn
    ? { kind: 'ready' }
    : shared.query.isPending
      ? { kind: 'loading' }
      : shared.failure
        ? {
            kind: 'error',
            title: t(`errors.${shared.failure}`),
            onRetry:
              shared.failure === 'unavailable'
                ? undefined
                : () => void shared.query.refetch(),
            retrying: shared.query.isFetching,
          }
        : shared.active
          ? { kind: 'ready' }
          : {
              kind: 'empty',
              title: t('nothing_shared'),
              action: runner ? (
                <Button size="sm" onClick={() => setPicking(true)}>
                  <Plus className="size-4" />
                  {t('share')}
                </Button>
              ) : undefined,
            };

  return (
    <>
      <ActivityPanel
        title={t('title')}
        icon={FolderOpen}
        closeLabel={t('close_panel')}
        onClose={close}
        state={state}
      >
        <WorkspaceItemCard
          card={signedIn ? shared.active?.card : { access: 'generic' }}
          controls={
            runner
              ? { onSwitch: () => setPicking(true), onClose: close }
              : undefined
          }
        />
      </ActivityPanel>
      {runner && (
        <Dialog open={picking} onOpenChange={setPicking}>
          {picking && (
            <WorkspaceItemPicker
              meetingId={meetingId}
              onShared={() => setPicking(false)}
            />
          )}
        </Dialog>
      )}
    </>
  );
}
