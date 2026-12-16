'use client';

import type { MeetWorkspaceItemSharingState } from '@tuturuuu/internal-api/meet-call';
import { Copy, RefreshCw } from '@tuturuuu/icons';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import {
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { useMeetTool } from '../tools/context';
import {
  useUpdateWorkspaceItemSharing,
  useWorkspaceItemSharing,
  workspaceItemFailure,
} from './use-workspace-items';
import { safeWorkspaceItemHref } from './workspace-item-card';
import { WorkspaceItemShareMembers } from './workspace-item-share-members';

/**
 * Who may open the shared item. A manager of a Slide deck or Sheet in a
 * team workspace changes its visibility between restricted and workspace,
 * never public, and gives members roles. Docs and personal workspaces only
 * explain how access works. Render it inside a `Dialog`.
 */
export function WorkspaceItemShareDialog({
  meetingId,
  instanceId,
  href,
}: {
  meetingId: string;
  instanceId: string;
  href: string;
}) {
  const t = useTranslations('meet.call.workspace_items.sharing');
  const tItems = useTranslations('meet.call.workspace_items');
  const sharing = useWorkspaceItemSharing(meetingId, instanceId, true);
  const update = useUpdateWorkspaceItemSharing(meetingId, instanceId);
  const link = safeWorkspaceItemHref(href);

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      toast.success(t('link_copied'));
    } catch {
      toast.error(t('copy_failed'));
    }
  }

  return (
    <DialogContent closeLabel={tItems('close')} className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription className="sr-only">
          {t('description')}
        </DialogDescription>
      </DialogHeader>
      <div className="@container flex flex-col gap-4">
        {sharing.isPending ? (
          <div role="status" aria-busy className="flex flex-col gap-2">
            <span className="sr-only">{t('loading')}</span>
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : sharing.isError ? (
          <div role="alert" className="flex flex-col items-start gap-2">
            <p className="text-sm">
              {tItems(`errors.${workspaceItemFailure(sharing.error)}`)}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={sharing.isFetching}
              onClick={() => void sharing.refetch()}
            >
              <RefreshCw className="size-4" />
              {tItems('retry')}
            </Button>
          </div>
        ) : (
          <ShareBody
            sharing={sharing.data}
            busy={update.isPending}
            onChange={(change) => update.mutate(change)}
          />
        )}
        {update.isError && (
          <Alert variant="destructive">
            <AlertDescription>
              {tItems(`errors.${workspaceItemFailure(update.error)}`)}
            </AlertDescription>
          </Alert>
        )}
        {link && (
          <Button
            type="button"
            variant="outline"
            className="self-start"
            onClick={() => void copyLink()}
          >
            <Copy className="size-4" />
            {t('copy_link')}
          </Button>
        )}
      </div>
    </DialogContent>
  );
}

type ShareChange =
  | { action: 'visibility'; visibility: 'restricted' | 'workspace' }
  | { action: 'grant'; userId: string; role: 'viewer' | 'editor' }
  | { action: 'revoke'; userId: string };

function ShareBody({
  sharing,
  busy,
  onChange,
}: {
  sharing: MeetWorkspaceItemSharingState;
  busy: boolean;
  onChange: (change: ShareChange) => void;
}) {
  const t = useTranslations('meet.call.workspace_items.sharing');
  const { accountId } = useMeetTool();
  const id = useId();

  if (sharing.app === 'docs' || sharing.personal || !sharing.canManage) {
    const reason = sharing.personal
      ? 'personal'
      : sharing.app === 'docs'
        ? 'docs'
        : 'manage_required';
    return (
      <p className="text-muted-foreground text-sm">{t(`explain.${reason}`)}</p>
    );
  }

  const current =
    sharing.visibility === 'restricted' || sharing.visibility === 'workspace'
      ? sharing.visibility
      : '';

  return (
    <>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label id={`${id}-visibility`}>{t('visibility_label')}</Label>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            aria-labelledby={`${id}-visibility`}
            value={current}
            disabled={busy}
            onValueChange={(next) =>
              (next === 'restricted' || next === 'workspace') &&
              next !== current &&
              onChange({ action: 'visibility', visibility: next })
            }
          >
            <ToggleGroupItem value="restricted">
              {t('visibility.restricted')}
            </ToggleGroupItem>
            <ToggleGroupItem value="workspace">
              {t('visibility.workspace')}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
        <p className="text-muted-foreground text-sm">
          {current === ''
            ? t('visibility_hint.wider')
            : t(`visibility_hint.${current}`)}
        </p>
      </div>
      <WorkspaceItemShareMembers
        sharing={sharing}
        selfId={accountId}
        busy={busy}
        onGrant={(userId, role) => onChange({ action: 'grant', userId, role })}
        onRevoke={(userId) => onChange({ action: 'revoke', userId })}
      />
    </>
  );
}
