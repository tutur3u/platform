'use client';

import { Share2 } from '@tuturuuu/icons';
import type { ResourceGrantType } from '@tuturuuu/internal-api/resource-grants';
import { useTranslations } from 'next-intl';
import { type ComponentProps, type ReactNode, useMemo } from 'react';
import { Button } from '../../button';
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../../dialog';
import { Separator } from '../../separator';
import { LocalizedDialogContent } from '../localized-dialog-content';
import { ShareGrantForm } from './share-grant-form';
import { ShareGrantList } from './share-grant-list';
import {
  useResourceGrantMutations,
  useResourceGrantsView,
  useShareTargets,
} from './use-resource-grants';

export interface ShareWithWorkspaceProps {
  /** The workspace that owns the resource. */
  wsId: string;
  resourceType: ResourceGrantType;
  resourceId: string;
  resourceName?: string;
}

export interface ShareWithWorkspaceDialogProps extends ShareWithWorkspaceProps {
  /**
   * Element that opens the dialog. Defaults to a "Share with a workspace"
   * button; `null` renders no trigger for a dialog controlled through `open`.
   */
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function ShareWithWorkspaceTrigger(
  props: ComponentProps<typeof Button>
) {
  const t = useTranslations('share-with-workspace');
  return (
    <Button type="button" variant="outline" size="sm" {...props}>
      <Share2 className="size-4" />
      {t('trigger')}
    </Button>
  );
}

/** Shares one resource with other workspaces and lists who has access. */
export function ShareWithWorkspaceDialog({
  trigger,
  open,
  onOpenChange,
  ...resource
}: ShareWithWorkspaceDialogProps) {
  const t = useTranslations('share-with-workspace');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger === undefined ? (
        <DialogTrigger asChild>
          <ShareWithWorkspaceTrigger />
        </DialogTrigger>
      ) : trigger === null ? null : (
        <DialogTrigger asChild>{trigger}</DialogTrigger>
      )}
      <LocalizedDialogContent className="max-h-[90dvh] gap-0 overflow-y-auto p-0 sm:max-w-xl">
        <DialogHeader className="px-4 pt-5 pb-4 md:px-5">
          <DialogTitle>
            {resource.resourceName
              ? t('title_named', { name: resource.resourceName })
              : t('title')}
          </DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        <ShareWithWorkspacePanel {...resource} />
      </LocalizedDialogContent>
    </Dialog>
  );
}

function ShareWithWorkspacePanel({
  wsId,
  resourceType,
  resourceId,
}: ShareWithWorkspaceProps) {
  const t = useTranslations('share-with-workspace');
  const resource = useMemo(
    () => ({ resourceType, resourceId }),
    [resourceType, resourceId]
  );
  const { view, refetch } = useResourceGrantsView(wsId, resource);
  const mutations = useResourceGrantMutations(wsId, resource);
  const canManage = view.kind === 'ready' && view.canManage;
  const targets = useShareTargets(wsId, resourceType, canManage);
  const grantedWorkspaceIds = useMemo(
    () =>
      new Set<string>(
        view.kind === 'ready'
          ? view.grants
              .filter((grant) => grant.status !== 'revoked')
              .map((grant) => grant.granteeWsId)
          : []
      ),
    [view]
  );

  const list = (
    <ShareGrantList
      view={view}
      onRetry={() => void refetch()}
      mutations={mutations}
    />
  );

  if (view.kind !== 'ready') return <div className="pb-4">{list}</div>;

  return (
    <div className="pb-2">
      {canManage ? (
        <>
          <div className="px-4 pb-5 md:px-5">
            <ShareGrantForm
              wsId={wsId}
              resourceType={resourceType}
              targets={targets.data?.data ?? []}
              grantedWorkspaceIds={grantedWorkspaceIds}
              create={mutations.create}
            />
          </div>
          <Separator />
        </>
      ) : null}
      <h3 className="px-4 pt-4 pb-1 font-semibold text-sm md:px-5">
        {t('who_has_access')}
      </h3>
      {list}
    </div>
  );
}
