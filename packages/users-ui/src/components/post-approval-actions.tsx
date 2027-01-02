'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, LoaderCircle, RotateCcw, X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { contactsApiPath } from '../lib/contacts-api';
import { ClassPostApprovalNotice } from './class-post-approval-notice';

type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SKIPPED';

interface Props {
  wsId: string;
  itemId: string;
  approvalStatus: ApprovalStatus;
  queueStatus?: string;
  canRemoveApproval?: boolean;
  compact?: boolean;
  disabled?: boolean;
  /** Identifies the content shown, so a changed post is not approved unseen. */
  reviewed?: string;
  onCompleted?: () => void | Promise<void>;
  onStatusChange?: (status: ApprovalStatus) => void;
}

export function PostApprovalActions({
  wsId,
  itemId,
  approvalStatus,
  queueStatus,
  canRemoveApproval = false,
  compact = false,
  disabled = false,
  reviewed,
  onCompleted,
  onStatusChange,
}: Props) {
  const isSentOrProcessing =
    queueStatus === 'sent' || queueStatus === 'processing';
  const t = useTranslations('approvals');
  const tCommon = useTranslations('common');
  const router = useRouter();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [displayStatus, setDisplayStatus] = useState(approvalStatus);
  const [displayCanRemoveApproval, setDisplayCanRemoveApproval] =
    useState(canRemoveApproval);

  useEffect(() => {
    if (!itemId) return;
    setDisplayStatus(approvalStatus);
    setDisplayCanRemoveApproval(canRemoveApproval);
  }, [approvalStatus, canRemoveApproval, itemId]);

  const refresh = async () => {
    await queryClient.invalidateQueries({
      queryKey: ['ws', wsId, 'approvals', 'posts'],
    });
    await queryClient.invalidateQueries({
      queryKey: ['group-post-checks'],
    });
    await queryClient.invalidateQueries({
      queryKey: ['workspace-posts', wsId],
    });
    // Approving a result can approve its class post too, which changes what
    // parents can receive for every student of that post.
    await queryClient.invalidateQueries({
      queryKey: ['parent-app', wsId],
    });
    if (onCompleted) {
      await onCompleted();
    } else {
      router.refresh();
    }
  };

  const mutation = useMutation({
    mutationFn: async ({
      action,
      reason,
    }: {
      action: 'approve' | 'reject' | 'unapprove';
      reason?: string;
    }) => {
      const response = await fetch(
        contactsApiPath(`/api/v1/workspaces/${wsId}/users/approvals`),
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            action,
            kind: 'posts',
            itemId,
            reason,
            reviewed: action === 'unapprove' ? undefined : reviewed,
          }),
        }
      );

      const data = await response.json().catch(() => ({}));
      if (data.code === 'post_changed') {
        await refresh();
        throw new Error(t('actions.postChanged'));
      }
      if (!response.ok) {
        throw new Error(data.message || tCommon('error'));
      }
    },
    onSuccess: async (_, variables) => {
      const nextStatus =
        variables.action === 'approve'
          ? 'APPROVED'
          : variables.action === 'reject'
            ? 'REJECTED'
            : 'PENDING';
      setDisplayStatus(nextStatus);
      setDisplayCanRemoveApproval(variables.action === 'approve');
      onStatusChange?.(nextStatus);

      if (variables.action === 'approve') {
        toast.success(t('actions.approved'));
      } else if (variables.action === 'reject') {
        toast.success(t('actions.rejected'));
      } else {
        toast.success(t('actions.unapproved'));
      }

      setRejectOpen(false);
      setReason('');
      await refresh();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : tCommon('error'));
    },
  });

  const buttonSize = compact ? 'sm' : 'default';

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {displayStatus !== 'APPROVED' && (
          <Button
            size={buttonSize}
            onClick={() => mutation.mutate({ action: 'approve' })}
            disabled={disabled || mutation.isPending}
          >
            {mutation.isPending ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <Check className="h-4 w-4" />
            )}
            {t('actions.approve')}
          </Button>
        )}

        {displayStatus !== 'REJECTED' &&
          !(displayStatus === 'APPROVED' && isSentOrProcessing) && (
            <Button
              size={buttonSize}
              variant="destructive"
              onClick={() => setRejectOpen(true)}
              disabled={disabled || mutation.isPending}
            >
              <X className="h-4 w-4" />
              {t('actions.reject')}
            </Button>
          )}

        {displayStatus === 'APPROVED' && displayCanRemoveApproval && (
          <Button
            size={buttonSize}
            variant="outline"
            onClick={() => mutation.mutate({ action: 'unapprove' })}
            disabled={disabled || mutation.isPending}
          >
            <RotateCcw className="h-4 w-4" />
            {t('actions.unapprove')}
          </Button>
        )}
        {displayStatus !== 'APPROVED' && <ClassPostApprovalNotice />}
      </div>

      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('actions.reject')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="post-approval-reason">
              {t('labels.rejection_reason')}
            </Label>
            <Textarea
              id="post-approval-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={t('detail.rejectionReasonPlaceholder')}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectOpen(false)}>
              {t('actions.cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={() =>
                mutation.mutate({
                  action: 'reject',
                  reason: reason.trim(),
                })
              }
              disabled={disabled || mutation.isPending || !reason.trim()}
            >
              {mutation.isPending ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <X className="h-4 w-4" />
              )}
              {t('actions.reject')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
