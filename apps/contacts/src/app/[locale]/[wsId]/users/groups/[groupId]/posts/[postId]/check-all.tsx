'use client';

import { CONTACTS_EDUCATION_EXTRAS } from '@/lib/education-extras';

import { useMutation } from '@tanstack/react-query';
import { CheckCheck, RotateCcw } from '@tuturuuu/icons';
import {
  clearUserGroupPostChecks,
  type UserGroupPostHomeworkItem,
  type UserGroupPostHomeworkResults,
  updateUserGroupPostChecks,
} from '@tuturuuu/internal-api/posts';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';

export function CheckAll({
  wsId,
  groupId,
  postId,
  users,
  completed,
  homework,
  results,
  canApprovePosts = false,
  canUpdateUserGroupsPosts = false,
}: {
  wsId: string;
  groupId: string;
  postId: string;
  users: WorkspaceUser[];
  completed: boolean;
  homework: UserGroupPostHomeworkItem[];
  results: Record<string, UserGroupPostHomeworkResults>;
  canApprovePosts?: boolean;
  canUpdateUserGroupsPosts?: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();

  const mutation = useMutation({
    mutationFn: (action: 'check' | 'clear') =>
      action === 'check'
        ? updateUserGroupPostChecks(
            wsId,
            groupId,
            postId,
            users.map((user) => ({
              is_completed: true,
              // Marks already given stay with their items.
              ...(homework.length > 0 && {
                homework_results: Object.fromEntries(
                  homework.map((item) => [
                    item.id,
                    {
                      completed: true,
                      score: results[user.id]?.[item.id]?.score ?? null,
                    },
                  ])
                ),
              }),
              user_id: user.id,
            }))
          )
        : clearUserGroupPostChecks(
            wsId,
            groupId,
            postId,
            users.map((user) => user.id)
          ),
    onSuccess: (_, action) => {
      toast.success(
        t(
          action === 'check'
            ? 'ws_post_details.check_all_success'
            : 'ws_post_details.uncheck_all_success'
        )
      );
      router.refresh();
    },
    onError: (error) => {
      toast.error(
        error instanceof Error
          ? error.message
          : t('ws_post_details.bulk_update_error')
      );
    },
  });

  const loading = mutation.isPending;

  return (
    <div className="flex flex-wrap gap-2">
      {CONTACTS_EDUCATION_EXTRAS &&
        canUpdateUserGroupsPosts &&
        !canApprovePosts && (
          <p className="w-full px-4 pb-2 text-dynamic-orange text-sm">
            {t('ws_post_details.result_approval_warning')}
          </p>
        )}
      <Button
        onClick={() => mutation.mutate('check')}
        disabled={loading || completed || !canUpdateUserGroupsPosts}
      >
        <CheckCheck />
        {completed
          ? t('ws_post_details.completed')
          : t('ws_post_details.check_all')}
      </Button>
      <Button
        onClick={() => mutation.mutate('clear')}
        disabled={loading || !canUpdateUserGroupsPosts}
        variant="outline"
        title={t('ws_post_details.uncheck_all_description')}
      >
        <RotateCcw />
        {t('ws_post_details.uncheck_all')}
      </Button>
    </div>
  );
}
