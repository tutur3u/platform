'use client';

import {
  ArrowLeftRight,
  ExternalLink,
  FolderOpen,
  Share2,
} from '@tuturuuu/icons';
import { Dialog } from '@tuturuuu/ui/dialog';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { usePaneHeaderTitle } from '../stage-layout/activity-shell';
import { ActivityPanel, type ActivityState } from '../tools/activity-panel';
import { useMeetTool } from '../tools/context';
import type { MeetToolPanelProps } from '../tools/live-activities/meet-tool';
import { ToolAction, ToolIconAction } from '../tools/tool-ui';
import { isCreatableWorkspaceItemApp } from './creatable-apps';
import type { WorkspaceItemCard as Card } from './types';
import {
  useSharedWorkspaceItem,
  useWorkspaceItemContent,
} from './use-workspace-items';
import { WorkspaceItemAccessState } from './workspace-item-access-state';
import {
  safeWorkspaceItemHref,
  WorkspaceItemCard,
} from './workspace-item-card';
import { WorkspaceItemLauncher } from './workspace-item-launcher';
import { WorkspaceItemPicker } from './workspace-item-picker';
import { WorkspaceItemShareDialog } from './workspace-item-share-dialog';
import { WorkspaceItemStage } from './workspace-item-stage';

type FullCard = Extract<Card, { access: 'full' }>;

/** What the body shows; exactly one applies at a time. */
type PanelView =
  | { kind: 'guest' }
  | { kind: 'restricted' }
  | { kind: 'launcher' }
  | { kind: 'nothing' }
  | { kind: 'embedded'; card: FullCard; instanceId: string }
  | { kind: 'card'; card: FullCard };

/** Names the open item in the stage pane's title row. */
function PaneTitle({ title }: { title: string }) {
  usePaneHeaderTitle(title);
  return null;
}

/**
 * The Workspace activity. A Doc, Slide deck or Sheet the viewer may open is
 * edited right on the stage; Tasks and Calendar items show as a card that
 * opens in their app. Before anything is shared, people who run the room's
 * activities get the launcher. A viewer without access sees nothing about
 * the item and can ask the room for it.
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
  const [sharing, setSharing] = useState(false);
  const runner =
    signedIn && (canManage || canRunActivities === true) && shared.canManage;
  const close = () => onClose?.();

  const card = shared.active?.card;
  const view: PanelView = !signedIn
    ? { kind: 'guest' }
    : shared.failure === 'forbidden'
      ? { kind: 'restricted' }
      : !shared.active
        ? runner
          ? { kind: 'launcher' }
          : { kind: 'nothing' }
        : card?.access !== 'full'
          ? { kind: 'restricted' }
          : isCreatableWorkspaceItemApp(card.app)
            ? { kind: 'embedded', card, instanceId: shared.active.id }
            : { kind: 'card', card };

  const embedded = view.kind === 'embedded' ? view : null;
  const content = useWorkspaceItemContent(
    meetingId,
    embedded?.instanceId ?? '',
    enabled && embedded !== null
  );
  const loaded = embedded ? content.data : undefined;
  const full =
    view.kind === 'embedded' || view.kind === 'card' ? view.card : null;
  const href = full ? safeWorkspaceItemHref(full.href) : null;

  const state: ActivityState = !signedIn
    ? { kind: 'ready' }
    : shared.query.isPending
      ? { kind: 'loading' }
      : shared.failure && shared.failure !== 'forbidden'
        ? {
            kind: 'error',
            title: t(`errors.${shared.failure}`),
            onRetry:
              shared.failure === 'unavailable'
                ? undefined
                : () => void shared.query.refetch(),
            retrying: shared.query.isFetching,
          }
        : view.kind === 'nothing'
          ? { kind: 'empty', title: t('nothing_shared') }
          : { kind: 'ready' };

  const actions =
    state.kind === 'ready' && full ? (
      <>
        {loaded && (loaded.access.canManage || loaded.app === 'docs') && (
          <ToolAction
            icon={Share2}
            variant="ghost"
            label={t('actions.share')}
            onClick={() => setSharing(true)}
          />
        )}
        {href && (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t('actions.open_in', { app: t(`apps.${full.app}`) })}
            title={t('actions.open_in', { app: t(`apps.${full.app}`) })}
            className="inline-grid size-8 shrink-0 place-items-center rounded-full text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11"
          >
            <ExternalLink aria-hidden className="size-4" />
          </a>
        )}
        {runner && (
          <ToolIconAction
            icon={ArrowLeftRight}
            label={t('actions.switch')}
            onClick={() => setPicking(true)}
          />
        )}
      </>
    ) : undefined;

  return (
    <>
      {full && state.kind === 'ready' && <PaneTitle title={full.title} />}
      <ActivityPanel
        title={full && state.kind === 'ready' ? full.title : t('title')}
        icon={FolderOpen}
        status={
          loaded && !loaded.access.canEdit ? t('stage.view_only') : undefined
        }
        actions={actions}
        closeLabel={t('close_panel')}
        onClose={close}
        state={state}
        fixedBody={view.kind === 'embedded' || view.kind === 'launcher'}
      >
        <PanelBody
          view={view}
          meetingId={meetingId}
          content={content}
          checking={shared.query.isFetching}
          onCheckAccess={() => void shared.query.refetch()}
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
      {embedded && (
        <Dialog open={sharing} onOpenChange={setSharing}>
          {sharing && (
            <WorkspaceItemShareDialog
              meetingId={meetingId}
              instanceId={embedded.instanceId}
              href={embedded.card.href}
            />
          )}
        </Dialog>
      )}
    </>
  );
}

function PanelBody({
  view,
  meetingId,
  content,
  checking,
  onCheckAccess,
  controls,
}: {
  view: PanelView;
  meetingId: string;
  content: ReturnType<typeof useWorkspaceItemContent>;
  checking: boolean;
  onCheckAccess: () => void;
  controls?: { onSwitch: () => void; onClose: () => void };
}) {
  switch (view.kind) {
    case 'guest':
      return <WorkspaceItemAccessState variant="guest" />;
    case 'restricted':
      return (
        <WorkspaceItemAccessState
          variant="restricted"
          checking={checking}
          onCheckAccess={onCheckAccess}
        />
      );
    case 'launcher':
      return <WorkspaceItemLauncher meetingId={meetingId} />;
    case 'nothing':
      return null;
    case 'embedded':
      return (
        <WorkspaceItemStage
          key={view.instanceId}
          meetingId={meetingId}
          query={content}
        />
      );
    case 'card':
      return <WorkspaceItemCard card={view.card} controls={controls} />;
  }
}
