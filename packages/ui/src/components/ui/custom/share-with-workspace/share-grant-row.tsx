'use client';

import { Trash2 } from '@tuturuuu/icons';
import {
  isPartnerGrantee,
  isResourceGrantExpiringSoon,
  type ResourceGrant,
  type ResourceGrantStatus,
  resourceGrantExpiryIssue,
} from '@tuturuuu/internal-api/resource-grants';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../alert-dialog';
import { Badge } from '../../badge';
import { Button } from '../../button';
import { toast } from '../../sonner';
import { ShareExpiryField } from './share-expiry-field';
import { dayFromExpiryIso, expiryIsoFromDay } from './share-grant-helpers';
import {
  expiryIssueMessage,
  roleLabel,
  statusLabel,
} from './share-grant-labels';
import { ShareRoleSelect } from './share-role-select';
import { WorkspaceAvatar } from './share-workspace-picker';
import type { ResourceGrantMutations } from './use-resource-grants';

const STATUS_BADGE = {
  active: 'success',
  expired: 'secondary',
  revoked: 'outline',
} as const satisfies Record<ResourceGrantStatus, string>;

interface ShareGrantRowProps {
  grant: ResourceGrant;
  /** Manager controls; omitted for read-only viewers. */
  mutations?: ResourceGrantMutations;
}

export function ShareGrantRow({ grant, mutations }: ShareGrantRowProps) {
  const t = useTranslations('share-with-workspace');
  const format = useFormatter();
  const [confirming, setConfirming] = useState(false);
  const name = grant.grantee?.name?.trim() || t('unknown_workspace');
  const partner = isPartnerGrantee(grant.granteeWsId);
  const pending = Boolean(
    mutations &&
    ((mutations.update.isPending &&
      mutations.update.variables?.grantId === grant.id) ||
      (mutations.revoke.isPending && mutations.revoke.variables === grant.id))
  );
  const expiry = grant.expiresAt
    ? t(grant.status === 'expired' ? 'expired_on' : 'until', {
        date: format.dateTime(new Date(grant.expiresAt), {
          dateStyle: 'medium',
        }),
      })
    : t('no_expiry');
  const manageable = Boolean(mutations) && grant.status !== 'revoked';
  // Managers see an active grant nearing its end so they can extend it.
  const expiringSoon = Boolean(mutations) && isResourceGrantExpiringSoon(grant);

  const changeExpiry = (day: Date | undefined) => {
    const expiresAt = expiryIsoFromDay(day);
    const issue = resourceGrantExpiryIssue(grant.granteeWsId, expiresAt);
    if (issue) {
      toast.error(expiryIssueMessage(t, issue));
      return;
    }
    mutations?.update.mutate({ grantId: grant.id, input: { expiresAt } });
  };

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 md:px-5">
      <WorkspaceAvatar
        workspace={grant.grantee}
        fallbackName={name}
        className="size-8"
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <p className="truncate font-medium text-sm">{name}</p>
          {expiringSoon ? (
            <Badge size="sm" variant="warning">
              {t('expires_soon')}
            </Badge>
          ) : (
            <Badge
              size="sm"
              variant={STATUS_BADGE[grant.status as keyof typeof STATUS_BADGE]}
            >
              {statusLabel(t, grant.status)}
            </Badge>
          )}
        </div>
        <p className="truncate text-muted-foreground text-xs">
          {manageable ? expiry : `${roleLabel(t, grant.role)} · ${expiry}`}
        </p>
      </div>
      {manageable && mutations ? (
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <ShareRoleSelect
            value={grant.role}
            onChange={(role) =>
              role !== grant.role &&
              mutations.update.mutate({ grantId: grant.id, input: { role } })
            }
            ariaLabel={t('change_role_label', { name })}
            disabled={pending}
            className="min-w-0 flex-1 sm:w-32 sm:flex-none"
          />
          <div className="min-w-0 flex-1 sm:w-40 sm:flex-none">
            <ShareExpiryField
              value={dayFromExpiryIso(grant.expiresAt)}
              onChange={changeExpiry}
              allowClear={!partner}
              ariaLabel={t('change_expiry_label', { name })}
              disabled={pending}
            />
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t('revoke_label', { name })}
            disabled={pending}
            onClick={() => setConfirming(true)}
          >
            <Trash2 className="size-4" />
          </Button>
          <AlertDialog
            open={confirming}
            onOpenChange={(open) =>
              !mutations.revoke.isPending && setConfirming(open)
            }
          >
            <AlertDialogContent className="max-w-md">
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t('revoke_title', { name })}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {t('revoke_description')}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  onClick={(event) => {
                    event.preventDefault();
                    mutations.revoke.mutate(grant.id, {
                      onSettled: () => setConfirming(false),
                    });
                  }}
                >
                  {t('revoke_confirm')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      ) : null}
    </li>
  );
}
