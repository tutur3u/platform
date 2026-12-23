'use client';

import { useQueryClient } from '@tanstack/react-query';
import type { WorkspaceUserGroupSessionMutationResponse } from '@tuturuuu/internal-api';
import { restoreWorkspaceUserGroupSession } from '@tuturuuu/internal-api';
import { toast } from '@tuturuuu/ui/sonner';
import { useLocale, useTranslations } from 'next-intl';
import { CancelledDaysPicker } from './cancelled-days-picker';

/**
 * Says that a change is saved. When days of the new schedule are still cancelled or
 * were cancelled before, or when sessions that staff moved on their own did not follow,
 * the message stays open and lists them. Only its button restores days, and only those
 * that staff ticked.
 */
export function useSessionSavedToast(wsId: string) {
  const locale = useLocale();
  const t = useTranslations('ws-user-group-schedule');
  const queryClient = useQueryClient();

  const restore = async (
    message: number | string,
    days: { id: string; updatedAt: string }[]
  ) => {
    const [first] = days;
    if (!first) return;
    try {
      const { data } = await restoreWorkspaceUserGroupSession(wsId, first.id, {
        days: days.map(({ id, updatedAt }) => ({ id, updatedAt })),
      });
      toast.dismiss(message);
      const count = Array.isArray(data) ? data.length : 0;
      if (count === days.length) toast.success(t('days_restored', { count }));
      else {
        toast.warning(
          t('days_restored_partly', { count, total: days.length }),
          {
            duration: Number.POSITIVE_INFINITY,
          }
        );
      }
    } catch {
      toast.error(t('failed_to_restore_session'));
    } finally {
      for (const key of [
        'workspace-user-group-sessions',
        'workspace-user-group-schedule-group-summaries',
      ]) {
        void queryClient.invalidateQueries({ queryKey: [key, wsId] });
      }
      void queryClient.invalidateQueries({ queryKey: ['group-schedule'] });
    }
  };

  return (
    message: string,
    {
      cancelledBefore = [],
      cancelledDays,
      data,
      movedSessions = [],
    }: WorkspaceUserGroupSessionMutationResponse
  ) => {
    const { oneByOne = [], restorable = [] } = cancelledDays ?? {};
    const named = [cancelledBefore, movedSessions, oneByOne, restorable];
    if (named.every((days) => days.length === 0)) {
      toast.success(message);
      return;
    }

    const day = new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
      weekday: 'short',
      year: 'numeric',
    });
    const formatDate = (date: string) => day.format(new Date(date));
    const formatMove = ({
      date,
      startsAt,
      startTimezone,
    }: (typeof movedSessions)[number]) =>
      `${formatDate(date)} → ${new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        month: 'short',
        timeZone: startTimezone,
        weekday: 'short',
      }).format(new Date(startsAt))}`;
    const groupName = Array.isArray(data) ? data[0]?.groupName : null;

    const id = toast.warning(groupName ? `${groupName}: ${message}` : message, {
      description: (
        <div className="space-y-3">
          {restorable.length > 0 && (
            <CancelledDaysPicker
              days={restorable}
              formatDate={formatDate}
              onRestore={(days) => restore(id, days)}
              texts={{
                intro: t('days_still_cancelled'),
                restore: t('restore_these_sessions'),
                selectAll: t('days_select_all'),
              }}
            />
          )}
          {oneByOne.length > 0 && (
            <p className="max-h-40 touch-pan-y overflow-y-auto">
              {t('days_restore_one_by_one')}{' '}
              {oneByOne.map(formatDate).join(' · ')}
            </p>
          )}
          {movedSessions.length > 0 && (
            <p className="max-h-40 touch-pan-y overflow-y-auto">
              {t('days_moved_alone')}{' '}
              {movedSessions.map(formatMove).join(' · ')}
            </p>
          )}
          {cancelledBefore.length > 0 && (
            <p className="max-h-40 touch-pan-y overflow-y-auto">
              {t('days_cancelled_before')}{' '}
              {cancelledBefore.map(formatDate).join(' · ')}
            </p>
          )}
        </div>
      ),
      duration: Number.POSITIVE_INFINITY,
    });
  };
}
