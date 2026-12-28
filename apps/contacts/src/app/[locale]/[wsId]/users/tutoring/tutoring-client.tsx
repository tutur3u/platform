'use client';

import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { CalendarClock, LifeBuoy, Settings2 } from '@tuturuuu/icons';
import {
  listAllWorkspaceUserGroups,
  listTutoringSessions,
  listWorkspaceUserGroupSessions,
  markTutoringSession,
  type TutoringQueueItem,
} from '@tuturuuu/internal-api';
import { getTutoringPolicy } from '@tuturuuu/internal-api/tutoring';
import {
  hasTutoringTagExclusions,
  STANDARD_TUTORING_POLICY,
  tutoringExclusionReason,
} from '@tuturuuu/internal-api/tutoring-policy';
import { suggestTutoringSlots } from '@tuturuuu/internal-api/tutoring-suggestion';
import FeatureSummary from '@tuturuuu/ui/custom/feature-summary';
import { toast } from '@tuturuuu/ui/sonner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import type { MissedClassNotes } from '@tuturuuu/utils/tutoring-lesson-content';
import { useLocale, useTranslations } from 'next-intl';
import { parseAsInteger, parseAsString, useQueryState } from 'nuqs';
import { useEffect, useLayoutEffect, useState } from 'react';
import {
  buildQueueDraftContent,
  buildQueueSlotDrafts,
  getMissedLessonNotes,
  sortedMissedDates,
} from './tutoring-content';
import { TutoringCreateDialog } from './tutoring-create-dialog';
import {
  addDaysToIsoDate,
  buildTutoringSessionQuery,
  buildTutoringStatQuery,
  DEFAULT_SESSION_FILTERS,
  isTutoringDateRange,
  TUTORING_STAT_KEYS,
  type TutoringSessionFilters,
  toIsoDate,
} from './tutoring-filters';
import { loadTutoringGroupTags } from './tutoring-group-tags';
import { TutoringOverview } from './tutoring-overview';
import { TutoringPayroll } from './tutoring-payroll';
import { TutoringPolicyCard } from './tutoring-policy-card';
import { TutoringQueueCard } from './tutoring-queue-card';
import { TutoringSessionsCard } from './tutoring-sessions-card';
import { supportGroupHint } from './tutoring-support-group-hint';
import { TutoringSupportPanel } from './tutoring-support-panel';
import { DEFAULT_FORM, type TutoringFormValues } from './tutoring-types';
import { useTutoringCreate } from './use-tutoring-create';
import { oldestMissedDate, useTutoringHandoff } from './use-tutoring-handoff';
import { useTutoringSchedule } from './use-tutoring-schedule';

interface Props {
  wsId: string;
  canManage: boolean;
  canConfigure: boolean;
  canReassignTeacher: boolean;
}

export function TutoringClient({
  wsId,
  canManage,
  canConfigure,
  canReassignTeacher,
}: Props) {
  const t = useTranslations('ws-tutoring');
  const locale = useLocale();
  const queryClient = useQueryClient();

  // One shared "today" so every range preset, stat window, and export agrees.
  // A dashboard is routinely left open overnight, so roll it over at the next
  // local midnight instead of pinning it until the component remounts.
  const [today, setToday] = useState(() => toIsoDate(new Date()));

  useEffect(() => {
    const now = new Date();
    const current = toIsoDate(now);

    // Re-runs on every rollover so the *next* midnight gets armed too. Reading
    // the current date here also corrects the state when a suspended tab wakes
    // up on a later day than the one the timer was scheduled for.
    if (current !== today) {
      setToday(current);
      return;
    }

    const nextMidnight = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 1
    );
    const timer = setTimeout(
      () => setToday(toIsoDate(new Date())),
      // +1s of slack so the timer never fires a hair before the day flips.
      nextMidnight.getTime() - now.getTime() + 1000
    );

    return () => clearTimeout(timer);
  }, [today]);

  const [tab, setTab] = useQueryState(
    'tab',
    parseAsString.withDefault('sessions').withOptions({ shallow: true })
  );
  const [customFrom, setCustomFrom] = useState(today);
  const [customTo, setCustomTo] = useState(today);
  const [dateRange, setDateRange] = useQueryState(
    'range',
    parseAsString
      .withDefault(DEFAULT_SESSION_FILTERS.dateRange)
      .withOptions({ shallow: true })
  );
  const [sessionReasonType, setSessionReasonType] = useQueryState(
    'sessionReasonType',
    parseAsString.withDefault('all').withOptions({ shallow: true })
  );
  const [sessionAttendance, setSessionAttendance] = useQueryState(
    'sessionAttendance',
    parseAsString.withDefault('all').withOptions({ shallow: true })
  );
  const [sessionCampus, setSessionCampus] = useQueryState(
    'sessionCampus',
    parseAsString.withDefault('').withOptions({ shallow: true })
  );
  const [sessionGroupId, setSessionGroupId] = useQueryState(
    'sessionGroupId',
    parseAsString.withDefault('all').withOptions({ shallow: true })
  );
  const [sessionStudentId, setSessionStudentId] = useQueryState(
    'sessionStudentId',
    parseAsString.withDefault('all').withOptions({ shallow: true })
  );
  const [sessionTeacherId, setSessionTeacherId] = useQueryState(
    'sessionTeacherId',
    parseAsString.withDefault('all').withOptions({ shallow: true })
  );
  const [sessionPage, setSessionPage] = useQueryState(
    'sessionPage',
    parseAsInteger.withDefault(1).withOptions({ shallow: true })
  );
  const [requestedSize, setSessionPageSize] = useQueryState(
    'sessionPageSize',
    parseAsInteger.withDefault(20).withOptions({ shallow: true })
  );
  const sessionPageSize = [10, 20, 50, 100].includes(requestedSize)
    ? requestedSize
    : 20;
  const [queueReasonType, setQueueReasonType] = useQueryState(
    'queueReasonType',
    parseAsString.withDefault('all').withOptions({ shallow: true })
  );
  const [queueGroupId, setQueueGroupId] = useQueryState(
    'queueGroupId',
    parseAsString.withDefault('all').withOptions({ shallow: true })
  );
  const [queueStudentId, setQueueStudentId] = useQueryState(
    'queueStudentId',
    parseAsString.withDefault('all').withOptions({ shallow: true })
  );
  const [queueSearch, setQueueSearch] = useQueryState(
    'queueSearch',
    parseAsString
      .withDefault('')
      .withOptions({ shallow: true, throttleMs: 300 })
  );
  const [queuePage, setQueuePage] = useQueryState(
    'queuePage',
    parseAsInteger.withDefault(1).withOptions({ shallow: true })
  );
  const [queuePageSize, setQueuePageSize] = useQueryState(
    'queuePageSize',
    parseAsInteger.withDefault(20).withOptions({ shallow: true })
  );
  const handoff = useTutoringHandoff(wsId, canManage);
  const [form, setForm] = useState<TutoringFormValues>(DEFAULT_FORM);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [schedulingKey, setSchedulingKey] = useState<string | null>(null);
  const handoffScope = handoff.scope;
  useLayoutEffect(() => {
    setForm(DEFAULT_FORM);
    setCreateDialogOpen(false);
    setSchedulingKey(null);
  }, [handoffScope]);
  const changeForm = (next: TutoringFormValues) => {
    handoff.cancel();
    setSchedulingKey(null);
    setForm(next);
  };
  const changeDialogOpen = (open: boolean) => {
    handoff.cancel();
    setSchedulingKey(null);
    setCreateDialogOpen(open);
  };
  const policyQuery = useQuery({
    queryKey: ['tutoring-policy', wsId],
    queryFn: () => getTutoringPolicy(wsId),
    staleTime: 5 * 60_000,
  });
  const policy = policyQuery.data?.policy ?? STANDARD_TUTORING_POLICY;

  const filters: TutoringSessionFilters = {
    attendanceStatus: sessionAttendance,
    campus: sessionCampus.trim(),
    dateRange: isTutoringDateRange(dateRange)
      ? dateRange
      : DEFAULT_SESSION_FILTERS.dateRange,
    groupId: sessionGroupId,
    reasonType: sessionReasonType,
    studentUserId: sessionStudentId,
    teacherUserId: sessionTeacherId,
    fromDate: customFrom,
    toDate: customTo,
  };
  // Rebuilt each render on purpose: TanStack hashes query keys structurally, so
  // a fresh object with the same values does not refetch.
  const sessionQuery = buildTutoringSessionQuery(filters, today);

  const campus = filters.campus ?? '';
  const schedule = useTutoringSchedule(
    wsId,
    sessionQuery,
    campus,
    sessionPage,
    sessionPageSize,
    policyQuery
  );
  const sessionsQuery = schedule.result;

  const statQueries = useQueries({
    queries: TUTORING_STAT_KEYS.map((key) => ({
      enabled: sessionsQuery.isSuccess,
      queryKey: ['tutoring-session-stats', wsId, key, today],
      queryFn: () =>
        listTutoringSessions(wsId, {
          ...buildTutoringStatQuery(key, today),
          page: 1,
          pageSize: 1,
        }),
      staleTime: 60_000,
    })),
  });

  const groupsQuery = useQuery({
    enabled: createDialogOpen || tab === 'queue' || sessionsQuery.isFetched,
    queryKey: ['tutoring-groups', wsId],
    queryFn: () => listAllWorkspaceUserGroups(wsId, { status: 'active' }),
    staleTime: 5 * 60_000,
  });

  // Archived groups are offered only as needs-tutoring groups in Settings.
  const archivedGroupsQuery = useQuery({
    enabled: tab === 'policy',
    queryKey: ['tutoring-groups', wsId, 'archived'],
    queryFn: () => listAllWorkspaceUserGroups(wsId, { status: 'archived' }),
    staleTime: 5 * 60_000,
  });
  // Explains an empty needs-tutoring setup once policy and groups are known.
  const queueSupportHint = supportGroupHint(
    policy.supportGroupIds,
    policyQuery.isSuccess && groupsQuery.isSuccess
      ? groupsQuery.data.map((group) => group.id)
      : null
  );

  // Tag exclusion rules read class tags; load them only when such a rule
  // exists, so the class picker and queue filter match what the server refuses.
  const groupTagsQuery = useQuery({
    enabled:
      hasTutoringTagExclusions(policy) &&
      (createDialogOpen || tab === 'queue' || sessionsQuery.isFetched),
    queryKey: ['tutoring-group-tags', wsId],
    queryFn: () => loadTutoringGroupTags(wsId),
    staleTime: 5 * 60_000,
  });
  const groupTags = hasTutoringTagExclusions(policy)
    ? groupTagsQuery.data
    : undefined;

  const invalidateTutoring = () => {
    for (const key of [
      'tutoring-sessions',
      'tutoring-session-stats',
      'tutoring-queue',
      'tutoring-support',
      'tutoring-payroll',
    ]) {
      void queryClient.invalidateQueries({ queryKey: [key, wsId] });
    }
  };

  const createMutation = useTutoringCreate({
    form,
    handoff,
    onSaved: () => {
      setForm(DEFAULT_FORM);
      setCreateDialogOpen(false);
      invalidateTutoring();
    },
  });

  const markMutation = useMutation({
    mutationFn: ({
      id,
      status,
    }: {
      id: string;
      status: Parameters<typeof markTutoringSession>[2];
    }) => markTutoringSession(wsId, id, status),
    onSuccess: (result) => {
      toast.success(t('marked'));
      // A completion stands even when its lesson notes were not stored.
      if (
        (result as { warning?: string } | undefined)?.warning ===
        'LINKED_CONTENT_NOT_STORED'
      )
        toast.warning(t('linked_content_not_stored'));
      invalidateTutoring();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : t('mark_failed'));
    },
  });

  const sessions = schedule.sessions;

  const prefillFromQueue = async (item: TutoringQueueItem) => {
    const current = handoff.begin();
    if (!current()) return;
    const key = `${item.group_id}:${item.student_user_id}`;
    setSchedulingKey(key);
    // The tutoring teacher is independent of the class's homeroom teacher.
    const teacherUserId = '';

    const count = Math.min(
      50,
      Math.max(
        1,
        item.absence_deficit,
        item.reason_type !== 'ABSENT_RECOVERY' ? policy.weakSupportSessions : 1
      )
    );
    let suggestions: ReturnType<typeof suggestTutoringSlots> = [];
    // The queue already carries the notes for the missed dates; an older
    // response without them falls back to reading the class sessions here.
    let notes: MissedClassNotes = {
      content: item.missed_lesson_content ?? '',
      contentByDate: item.missed_lesson_by_date,
      postContent: item.missed_post_content ?? '',
      postContentByDate: item.missed_post_by_date,
      missingDates: item.missing_lesson_dates ?? [],
    };
    const [futureSchedule, missedLessons] = await Promise.allSettled([
      queryClient.fetchQuery({
        queryKey: [
          'tutoring-class-schedule',
          wsId,
          item.group_id,
          today,
          policy.schedulingHorizonDays,
        ],
        queryFn: () =>
          listWorkspaceUserGroupSessions(wsId, {
            from: today,
            groupId: item.group_id,
            to: addDaysToIsoDate(today, policy.schedulingHorizonDays),
          }),
        staleTime: 5 * 60_000,
      }),
      item.missed_class_dates.length && item.missed_lesson_content === undefined
        ? queryClient.fetchQuery({
            queryKey: [
              'tutoring-missed-lessons',
              wsId,
              item.group_id,
              item.missed_class_dates,
            ],
            queryFn: () =>
              listWorkspaceUserGroupSessions(wsId, {
                from: item.missed_class_dates[0] ?? today,
                groupId: item.group_id,
                to: today,
              }),
            staleTime: 5 * 60_000,
          })
        : Promise.resolve(null),
    ]);
    if (!current()) return;
    if (futureSchedule.status === 'fulfilled') {
      // The queue already leaves out excluded classes; the suggestion reads the
      // same rules so a stale row can never be offered times.
      suggestions = suggestTutoringSlots(
        futureSchedule.value.data ?? [],
        addDaysToIsoDate(today, -1),
        count,
        policy,
        item.reason_type === 'WEAK_SUPPORT' ? 'consecutive' : 'separate',
        new Date(),
        {
          availableWeekdays: item.available_weekdays,
          groupName: item.group_name,
          reason: tutoringExclusionReason(
            item.reason_type === 'WEAK_SUPPORT'
              ? 'WEAK_SUPPORT'
              : 'ABSENT_RECOVERY'
          ),
        }
      );
    }
    if (missedLessons.status === 'fulfilled' && missedLessons.value) {
      notes = {
        ...getMissedLessonNotes(
          missedLessons.value.data ?? [],
          item.missed_class_dates
        ),
        postContent: '',
      };
    }
    const labels = {
      absent: t('content_section_absent'),
      lessonNotes: t('content_label_lesson_notes'),
      posts: t('content_label_posts'),
      weak: t('content_section_weak'),
    };
    const draft = buildQueueDraftContent(item, notes, labels);
    // Several sessions each teach their own missed day; one keeps the combined
    // draft in the form-level field.
    const slotDrafts =
      count > 1 ? buildQueueSlotDrafts(item, notes, labels, count) : [];
    setForm((current) => ({
      ...current,
      content: count > 1 ? '' : draft.content,
      groupId: item.group_id,
      linkedContent: count > 1 ? undefined : draft.linkedContent,
      missedClassDates:
        count > 1 ? sortedMissedDates(item.missed_class_dates) : undefined,
      missingLessonDates: draft.missingLessonDates,
      missedClassDate: oldestMissedDate(item.missed_class_dates),
      reasonDetail: item.feedback_content,
      reasonType:
        item.reason_type === 'WEAK_SUPPORT'
          ? 'WEAK_SUPPORT'
          : 'ABSENT_RECOVERY',
      sessionSlots: Array.from({ length: count }, (_, index) => ({
        durationMinutes:
          suggestions[index]?.durationMinutes ?? policy.durationMinutes,
        sessionDate: suggestions[index]?.sessionDate ?? '',
        startTime: suggestions[index]?.startTime ?? '',
        teacherUserId,
        ...(slotDrafts[index] ?? {}),
      })),
      sourceFeedbackId: item.source_feedback_id,
      studentLabel: item.student_name,
      studentUserId: item.student_user_id,
    }));
    // Stay on this tab: a new address can reload the page and drop the draft.
    setCreateDialogOpen(true);
    setSchedulingKey(null);
  };

  return (
    <main className="mx-auto max-w-[1440px] space-y-6 px-3 py-5 md:px-8 md:py-8">
      <FeatureSummary
        description={t('page_description')}
        pluralTitle={t('page_title')}
        singularTitle={t('page_title')}
      />

      <TutoringOverview
        counts={{
          completed: statQueries[2]?.data?.count,
          missed: statQueries[3]?.data?.count,
          pending: statQueries[1]?.data?.count,
          today: statQueries[0]?.data?.count,
        }}
        isLoading={
          sessionsQuery.isLoading ||
          (sessionsQuery.isSuccess &&
            statQueries.some((query) => query.isLoading))
        }
      />

      <Tabs
        className="space-y-4"
        onValueChange={(value) => void setTab(value)}
        value={
          tab === 'queue' || tab === 'policy' || tab === 'payroll'
            ? tab
            : 'sessions'
        }
      >
        <TabsList className="h-auto">
          <TabsTrigger className="gap-2" value="sessions">
            <CalendarClock className="h-4 w-4" />
            {t('sessions_tab')}
          </TabsTrigger>
          <TabsTrigger className="gap-2" value="queue">
            <LifeBuoy className="h-4 w-4" />
            {t('queue_tab')}
          </TabsTrigger>
          <TabsTrigger value="payroll">{t('payroll_tab')}</TabsTrigger>
          <TabsTrigger className="gap-2" value="policy">
            <Settings2 className="h-4 w-4" />
            {t('policy_tab')}
          </TabsTrigger>
        </TabsList>

        <TabsContent className="space-y-4" value="sessions">
          <TutoringSessionsCard
            actions={{
              onCreate: () => changeDialogOpen(true),
              onFiltersChange: (next) => {
                if (next.fromDate !== undefined) setCustomFrom(next.fromDate);
                if (next.toDate !== undefined) setCustomTo(next.toDate);
                if (next.dateRange !== undefined)
                  void setDateRange(next.dateRange);
                if (next.attendanceStatus !== undefined) {
                  void setSessionAttendance(next.attendanceStatus);
                }
                if (next.campus !== undefined)
                  void setSessionCampus(next.campus);
                if (next.groupId !== undefined)
                  void setSessionGroupId(next.groupId);
                if (next.reasonType !== undefined) {
                  void setSessionReasonType(next.reasonType);
                }
                if (next.studentUserId !== undefined) {
                  void setSessionStudentId(next.studentUserId);
                }
                if (next.teacherUserId !== undefined) {
                  void setSessionTeacherId(next.teacherUserId);
                }
                void setSessionPage(1);
              },
              onMark: (id, status) => markMutation.mutate({ id, status }),
              onParamsChange: ({ page, pageSize }) => {
                if (page) void setSessionPage(page);
                if (pageSize) void setSessionPageSize(Number(pageSize));
              },
              onResetFilters: () => {
                void setDateRange(DEFAULT_SESSION_FILTERS.dateRange);
                void setSessionAttendance('all');
                void setSessionCampus('');
                void setSessionGroupId('all');
                void setSessionReasonType('all');
                void setSessionStudentId('all');
                void setSessionTeacherId('all');
                void setSessionPage(1);
              },
            }}
            canManage={canManage}
            canReassignTeacher={canReassignTeacher}
            campusRows={schedule.rows}
            exportQuery={sessionQuery}
            filters={filters}
            groups={groupsQuery.data ?? []}
            isLoading={schedule.loading}
            isRefreshing={sessionsQuery.isFetching && !sessionsQuery.isLoading}
            error={schedule.failed ? t('sessions_load_failed') : null}
            onRetry={schedule.retry}
            isMarking={markMutation.isPending}
            locale={locale}
            pagination={schedule.pagination}
            policy={policy}
            sessions={sessions}
            wsId={wsId}
          />
        </TabsContent>

        <TabsContent className="space-y-4" value="queue">
          {tab === 'queue' &&
            (policy.supportGroupIds.length > 0 || policyQuery.isError) && (
              <TutoringSupportPanel
                key={wsId}
                wsId={wsId}
                today={today}
                groupTags={groupTags}
                onSchedule={
                  canManage
                    ? (draft) => {
                        changeForm(draft);
                        changeDialogOpen(true);
                      }
                    : undefined
                }
              />
            )}
          <TutoringQueueCard
            actions={{
              onGroupIdChange: (value) => {
                void setQueueGroupId(value);
                void setQueueStudentId('all');
                void setQueuePage(1);
              },
              onParamsChange: ({ page, pageSize }) => {
                if (page) void setQueuePage(page);
                if (pageSize) void setQueuePageSize(Number(pageSize));
              },
              onReasonTypeChange: (value) => {
                void setQueueReasonType(value);
                void setQueuePage(1);
              },
              onResetFilters: () => {
                void setQueueReasonType('all');
                void setQueueGroupId('all');
                void setQueueStudentId('all');
                void setQueueSearch('');
                void setQueuePage(1);
              },
              onSchedule: prefillFromQueue,
              onSearchChange: (value) => {
                void setQueueSearch(value);
                void setQueuePage(1);
              },
              onStudentUserIdChange: (value) => {
                void setQueueStudentId(value);
                void setQueuePage(1);
              },
            }}
            canManage={canManage}
            enabled={tab === 'queue'}
            schedulingKey={schedulingKey}
            filters={{
              groupId: queueGroupId,
              reasonType: queueReasonType,
              search: queueSearch,
              studentUserId: queueStudentId,
            }}
            groups={groupsQuery.data ?? []}
            groupTags={groupTags}
            pagination={{ page: queuePage, pageSize: queuePageSize }}
            policy={policy}
            supportGroupHint={queueSupportHint}
            wsId={wsId}
          />
        </TabsContent>
        <TabsContent value="payroll">
          <TutoringPayroll wsId={wsId} today={today} />
        </TabsContent>
        <TabsContent className="space-y-4" value="policy">
          {policyQuery.isLoading ? (
            <div className="space-y-3">
              <div className="h-12 animate-pulse rounded-xl bg-muted" />
              <div className="h-48 animate-pulse rounded-xl bg-muted" />
            </div>
          ) : policyQuery.isError ? (
            <div className="rounded-xl border p-5">
              <p className="text-sm">{t('policy_load_failed')}</p>
              <button
                className="mt-2 text-sm underline"
                onClick={() => void policyQuery.refetch()}
                type="button"
              >
                {t('retry')}
              </button>
            </div>
          ) : (
            <TutoringPolicyCard
              archivedGroups={archivedGroupsQuery.data ?? []}
              canConfigure={canConfigure}
              groups={groupsQuery.data ?? []}
              policy={policy}
              wsId={wsId}
            />
          )}
        </TabsContent>
      </Tabs>

      <TutoringCreateDialog
        form={form}
        groups={groupsQuery.data ?? []}
        groupTags={groupTags}
        isSubmitting={createMutation.isPending}
        onChange={changeForm}
        onOpenChange={changeDialogOpen}
        onSubmit={createMutation.submit}
        open={createDialogOpen}
        policy={policy}
        students={sessions
          .map((session) => session.student)
          .filter((student) => student !== null)}
        wsId={wsId}
      />
    </main>
  );
}
