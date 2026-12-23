'use client';

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { learnerProgressRoutesEnabled } from '@tuturuuu/education-core/education/lms-rollout';
import { ArrowUpRight, Search, UserMinus, UserPlus } from '@tuturuuu/icons';
import {
  addWorkspaceCourseMembers,
  listWorkspaceCourseMembers,
  listWorkspaceUsers,
  removeWorkspaceCourseMember,
} from '@tuturuuu/internal-api';
import { getClassTuition } from '@tuturuuu/internal-api/finance-class-tuition';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { resolveUserFullName } from '@tuturuuu/utils/name-helper';
import { describePeople } from '@tuturuuu/utils/person-names';
import { useNow, useTranslations } from 'next-intl';
import { useState } from 'react';
import { courseContactsLinks } from './course-contacts-links';

export function CourseMembersPanel({
  courseId,
  wsId,
}: {
  courseId: string;
  wsId: string;
}) {
  const t = useTranslations('teachMembers');
  const common = useTranslations('common');
  const accountText = useTranslations('settings-account');
  const tuitionText = useTranslations('classTuition');
  const tuitionEnabled = learnerProgressRoutesEnabled();
  const [showTuition, setShowTuition] = useState(false);
  const now = useNow();
  const month = new Intl.DateTimeFormat('sv-SE', {
    month: '2-digit',
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
  }).format(now);
  const tuition = useInfiniteQuery({
    enabled: tuitionEnabled && showTuition,
    queryKey: ['class-tuition', wsId, courseId, 'staff', month],
    queryFn: ({ pageParam }) =>
      getClassTuition(wsId, courseId, {
        month,
        view: 'staff',
        after: pageParam,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const tuitionStatuses = new Map(
    tuition.data?.pages.flatMap(({ data }) =>
      data.map(({ contact_id, status }) => [contact_id, status] as const)
    )
  );
  const queryClient = useQueryClient();
  const [q, setQ] = useState('');
  const contactsLinks = courseContactsLinks(wsId, courseId);
  const membersQuery = useQuery({
    queryFn: () => listWorkspaceCourseMembers(wsId, courseId),
    queryKey: ['teach-course-members', wsId, courseId],
  });
  const usersQuery = useQuery({
    queryFn: () => listWorkspaceUsers(wsId, { limit: 8, q }),
    queryKey: ['teach-workspace-users', wsId, q],
  });
  const invalidateMembers = () =>
    queryClient.invalidateQueries({
      queryKey: ['teach-course-members', wsId, courseId],
    });
  const showError = () =>
    toast.error(accountText('error-occurred'), {
      description: accountText('please-try-again'),
    });
  const addMember = useMutation({
    mutationFn: (memberId: string) =>
      addWorkspaceCourseMembers(wsId, courseId, { memberIds: [memberId] }),
    onError: showError,
    onSuccess: invalidateMembers,
  });
  const removeMember = useMutation({
    mutationFn: (memberId: string) =>
      removeWorkspaceCourseMember(wsId, courseId, memberId),
    onError: showError,
    onSuccess: invalidateMembers,
  });
  const memberIds = new Set(
    (membersQuery.data?.data ?? []).map((member) => member.id)
  );
  const foundUsers = (usersQuery.data?.data ?? []).filter(
    (user) => !memberIds.has(user.id)
  );
  const userDescriptions = describePeople(
    foundUsers.map((user) => ({
      id: user.id,
      name: resolveUserFullName(user),
      nickname: user.display_name,
    }))
  );

  return (
    <section className="grid gap-4 rounded-lg border border-border bg-background p-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)]">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold text-xl">{t('title')}</h2>
          {contactsLinks && membersQuery.isSuccess && (
            <Button asChild size="sm" variant="outline">
              <a href={contactsLinks.group}>
                {t('openContacts')}
                <ArrowUpRight aria-hidden />
              </a>
            </Button>
          )}
        </div>
        {tuitionEnabled && membersQuery.isSuccess && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              aria-expanded={showTuition}
              onClick={() => setShowTuition(!showTuition)}
              size="sm"
              type="button"
              variant="outline"
            >
              {tuitionText('title')}
            </Button>
            {showTuition && (
              <span className="text-muted-foreground text-sm">
                {tuitionText('month', { month })}
              </span>
            )}
            {showTuition && tuition.isPending && (
              <Skeleton className="h-5 w-24" />
            )}
            {showTuition && tuition.isError && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void tuition.refetch()}
              >
                {tuitionText('retry')}
              </Button>
            )}
          </div>
        )}
        <div className="mt-3 grid gap-2">
          {membersQuery.isPending && (
            <div aria-label={common('loading')} role="status">
              <Skeleton className="h-12 w-full" />
            </div>
          )}
          {membersQuery.isError && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-muted-foreground text-sm" role="status">
                {t('loadError')}
              </p>
              <Button
                onClick={() => void membersQuery.refetch()}
                size="sm"
                variant="outline"
              >
                {common('retry')}
              </Button>
            </div>
          )}
          {membersQuery.isSuccess && memberIds.size === 0 && (
            <p className="text-muted-foreground text-sm">{t('empty')}</p>
          )}
          {(membersQuery.data?.data ?? []).map((member) => {
            const status = tuition.isSuccess
              ? tuitionStatuses.get(member.id)
              : undefined;
            return (
              <div
                className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2"
                key={member.id}
              >
                <span className="min-w-0">
                  {contactsLinks ? (
                    <a
                      className="block truncate rounded-sm font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                      href={contactsLinks.profile(member.id)}
                    >
                      {resolveUserFullName(member, { fallback: member.id })}
                    </a>
                  ) : (
                    <span className="block truncate font-medium">
                      {resolveUserFullName(member, { fallback: member.id })}
                    </span>
                  )}
                  <span className="block truncate text-muted-foreground text-xs">
                    {member.email}
                  </span>
                </span>
                <span className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                  {showTuition && status && (
                    <Badge variant="outline">{tuitionText(status)}</Badge>
                  )}
                  {(member.role === 'TEACHER' || member.role === 'STUDENT') && (
                    <Badge variant="secondary">
                      {member.role === 'TEACHER' ? t('teacher') : t('student')}
                    </Badge>
                  )}
                  <Button
                    disabled={removeMember.isPending}
                    onClick={() => removeMember.mutate(member.id)}
                    size="icon"
                    type="button"
                    variant="outline"
                  >
                    <UserMinus aria-hidden />
                    <span className="sr-only">{t('remove')}</span>
                  </Button>
                </span>
              </div>
            );
          })}
          {showTuition && tuition.hasNextPage && (
            <Button
              className="justify-self-start"
              disabled={tuition.isFetchingNextPage}
              onClick={() => void tuition.fetchNextPage()}
              size="sm"
              type="button"
              variant="outline"
            >
              {tuitionText('more')}
            </Button>
          )}
        </div>
      </div>
      <div>
        <label className="flex h-11 items-center gap-2 rounded-lg border border-border bg-card px-3">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input
            aria-label={t('searchPlaceholder')}
            className="min-w-0 flex-1 bg-transparent outline-none"
            onChange={(event) => setQ(event.target.value)}
            placeholder={t('searchPlaceholder')}
            value={q}
          />
        </label>
        <div className="mt-3 grid gap-2">
          {foundUsers.map((user) => (
            <button
              className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2 text-left"
              key={user.id}
              onClick={() => addMember.mutate(user.id)}
              type="button"
            >
              <span className="min-w-0">
                <span className="block truncate font-bold">
                  {resolveUserFullName(user, { fallback: user.id })}
                </span>
                <span className="block truncate text-muted-foreground text-xs">
                  {/* No email field means the viewer may not see it. */}
                  {user.email === undefined
                    ? userDescriptions.get(user.id)
                    : user.email}
                </span>
              </span>
              <UserPlus className="h-4 w-4 shrink-0" />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
