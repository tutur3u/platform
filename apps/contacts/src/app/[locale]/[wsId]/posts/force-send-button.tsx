'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, Send } from '@tuturuuu/icons';
import { forceSendWorkspacePostEmail } from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';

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
    mutationFn: async () =>
      forceSendWorkspacePostEmail(wsId, {
        postId,
        userId,
      }),
    onSuccess: async (result) => {
      if (result.status === 'queued') {
        toast.info(
          t(
            result.rateWindow === 'workspace_minute'
              ? 'force_send_queued_workspace'
              : 'force_send_queued_sender',
            { seconds: result.retryAfter }
          )
        );
      } else if (result.status === 'processing') {
        toast.info(t('processing'));
      } else {
        toast.success(t('force_send_success'));
      }
      await queryClient.invalidateQueries({
        queryKey: ['workspace-posts', wsId],
      });
      router.refresh();
      onCompleted?.();
    },
    onError: (error) => {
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
