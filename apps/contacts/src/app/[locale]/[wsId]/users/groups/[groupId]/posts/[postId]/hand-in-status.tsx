'use client';

import { useMutation } from '@tanstack/react-query';
import { ClipboardList, LoaderCircle } from '@tuturuuu/icons';
import { updateUserGroupPostChecks } from '@tuturuuu/internal-api/posts';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';

export const formatMoment = (value: string, locale: string, timeZone: string) =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone,
  }).format(new Date(value));

/** Whether a family handed the work in, and when. */
export function HandInStatus({
  deadline,
  submittedAt,
  timeZone,
}: {
  deadline: string | undefined;
  submittedAt: string | undefined;
  timeZone: string;
}) {
  const t = useTranslations('homework_hand_in');
  const locale = useLocale();
  return (
    <p className="mb-3 flex flex-wrap items-center gap-2 text-sm">
      {submittedAt
        ? t('handed_in_at', {
            time: formatMoment(submittedAt, locale, timeZone),
          })
        : t('not_handed_in')}
      {submittedAt && deadline && new Date(submittedAt) > new Date(deadline) ? (
        <Badge variant="warning">{t('late')}</Badge>
      ) : null}
    </p>
  );
}

/**
 * Families get the homework with the daily report, which needs a result for
 * the student. This starts one, with nothing marked yet.
 */
export function StartReports({
  groupId,
  postId,
  userIds,
  wsId,
}: {
  groupId: string;
  postId: string;
  userIds: string[];
  wsId: string;
}) {
  const t = useTranslations('homework_hand_in');
  const router = useRouter();
  const start = useMutation({
    mutationFn: () =>
      updateUserGroupPostChecks(
        wsId,
        groupId,
        postId,
        userIds.map((id) => ({
          homework_results: {},
          is_completed: false,
          user_id: id,
        }))
      ),
    onSuccess: () => {
      toast.success(t('started'));
      router.refresh();
    },
    onError: () => {
      toast.error(t('start_failed'));
    },
  });
  return (
    <Button
      disabled={start.isPending}
      onClick={() => start.mutate()}
      size="sm"
      variant="outline"
    >
      {start.isPending ? (
        <LoaderCircle className="h-4 w-4 animate-spin" />
      ) : (
        <ClipboardList className="h-4 w-4" />
      )}
      {t('start', { count: userIds.length })}
    </Button>
  );
}
