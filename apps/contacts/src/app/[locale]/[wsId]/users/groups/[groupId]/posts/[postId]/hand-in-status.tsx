'use client';

import { useMutation } from '@tanstack/react-query';
import { ClipboardList, LoaderCircle } from '@tuturuuu/icons';
import {
  type UserGroupPostHomeworkItem,
  updateUserGroupPostChecks,
} from '@tuturuuu/internal-api/posts';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { HandedIn } from './data';

/** Whether the newest work was already returned. */
export const isMarked = (submittedAt: string, returnedAt?: string | null) =>
  Boolean(returnedAt) && new Date(returnedAt ?? 0) >= new Date(submittedAt);
export const isLate = (submittedAt: string, deadline: string | undefined) =>
  deadline !== undefined && new Date(submittedAt) > new Date(deadline);

export const formatMoment = (value: string, locale: string, timeZone: string) =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone,
  }).format(new Date(value));

/** Whether a family handed the work in and when, and what staff said of it. */
export function HandInStatus({
  children,
  deadline,
  items,
  returned,
  submittedAt,
  timeZone,
}: {
  /** Opens the work. */
  children?: ReactNode;
  deadline: string | undefined;
  /** The questions to hand in. */
  items: UserGroupPostHomeworkItem[];
  returned: HandedIn['returns'][string] | undefined;
  submittedAt: string | undefined;
  timeZone: string;
}) {
  const t = useTranslations('homework_hand_in');
  const locale = useLocale();
  if (!submittedAt) return <p className="mb-3 text-sm">{t('not_handed_in')}</p>;
  const marked = isMarked(submittedAt, returned?.at);
  const open = items.some(({ id }) => !returned?.review[id]?.passed);
  return (
    <div className="mb-3 space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span>
          {returned && marked
            ? t('returned_at', {
                time: formatMoment(returned.at, locale, timeZone),
              })
            : t(returned ? 'handed_in_again_at' : 'handed_in_at', {
                time: formatMoment(submittedAt, locale, timeZone),
              })}
        </span>
        {marked ? (
          <Badge variant={open ? 'warning' : 'success'}>
            {t(open ? 'redo' : 'passed')}
          </Badge>
        ) : (
          <Badge variant="secondary">{t('to_mark')}</Badge>
        )}
        {!returned && isLate(submittedAt, deadline) && (
          <Badge variant="warning">{t('late')}</Badge>
        )}
        {children && <span className="ml-auto">{children}</span>}
      </div>
      {returned && marked && (
        <ul className="divide-y border-y">
          {items.map(({ id, max_score, title }) => {
            const mark = returned.review[id];
            return (
              <li className="flex flex-wrap items-center gap-3 py-2" key={id}>
                <span className="min-w-0 flex-1 wrap-anywhere">{title}</span>
                {mark && max_score !== null && mark.score !== null && (
                  <span className="tabular-nums">
                    {mark.score} / {max_score}
                  </span>
                )}
                <span>{t(mark?.passed ? 'passed' : 'redo')}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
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
