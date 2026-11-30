'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, Send } from '@tuturuuu/icons';
import {
  forceSendWorkspacePostEmail,
  InternalApiError,
} from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { postDeliveryMutationKey } from './post-delivery-window';

interface ForceSendPostButtonProps {
  wsId: string;
  postId: string;
  userId: string;
  disabled?: boolean;
  compact?: boolean;
  onCompleted?: () => void;
}

export function ForceSendPostButton({
  wsId,
  postId,
  userId,
  disabled = false,
  compact = false,
  onCompleted,
}: ForceSendPostButtonProps) {
  const t = useTranslations('post-email-data-table');
  const tCommon = useTranslations('common');
  const router = useRouter();
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationKey: postDeliveryMutationKey(wsId),
    mutationFn: async () => {
      const result = await forceSendWorkspacePostEmail(wsId, {
        postId,
        userId,
      });
      return result.status === 'queued'
        ? { ...result, resetsAt: Date.now() + result.retryAfter * 1000 }
        : result;
    },
    onSuccess: async (result) => {
      if (result.status === 'sent') {
        toast.success(t('force_send_success'));
      }
      await queryClient.invalidateQueries({
        queryKey: ['workspace-posts', wsId],
      });
      router.refresh();
      onCompleted?.();
    },
    onError: (error) => {
      if (error instanceof InternalApiError && 'code' in error) {
        switch (error.code) {
          case 'post_email_backlog_full':
          case 'post_email_reconciliation_required':
          case 'post_email_attempt_limit':
            toast.error(t(error.code));
            return;
        }
      }
      toast.error(error instanceof Error ? error.message : tCommon('error'));
    },
  });

  return (
    <Button
      size={compact ? 'sm' : 'default'}
      variant="outline"
      onClick={() => mutation.mutate()}
      disabled={disabled || mutation.isPending}
    >
      {mutation.isPending ? (
        <LoaderCircle className="h-4 w-4 animate-spin" />
      ) : (
        <Send className="h-4 w-4" />
      )}
      {t('force_send')}
    </Button>
  );
}
