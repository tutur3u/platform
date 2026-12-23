'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Clock, RotateCcw, UserX, X } from '@tuturuuu/icons';
import {
  listWorkspaceCourseAttendance,
  listWorkspaceCourseAttendanceMonth,
  listWorkspaceCourseMembers,
  listWorkspaceUserGroupSessions,
  type TeachAttendanceEntry,
  type TeachAttendanceStatus,
  updateWorkspaceCourseAttendance,
  type WorkspaceCourseListItem,
} from '@tuturuuu/internal-api';
import { Avatar, AvatarFallback, AvatarImage } from '@tuturuuu/ui/avatar';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@tuturuuu/ui/card';
import { LoadingRegion, SkeletonList } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { cn } from '@tuturuuu/utils/format';
import { resolveUserFullName } from '@tuturuuu/utils/name-helper';
import { useFormatter, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { AttendanceCalendar } from './attendance-calendar';
import { AttendanceLessonPicker } from './attendance-lesson-picker';
import { AttendanceSchedulePanel } from './attendance-schedule-panel';
import {
  ATTENDANCE_STATUSES,
  addMonthsToIsoDate,
  dateEndUtcIso,
  dateStartUtcIso,
  formatDateInTimezone,
  getAttendanceSummary,
  lessonsForDate,
  marksForLesson,
  parseIsoDate,
  pickInitialAttendanceDate,
  todayIsoDate,
  toMonthKey,
} from './attendance-utils';

const statusIcons = {
  ABSENT: UserX,
  LATE: Clock,
  PRESENT: Check,
} satisfies Record<(typeof ATTENDANCE_STATUSES)[number], typeof Check>;

export function AttendancePanel({
  course,
  wsId,
}: {
  course: WorkspaceCourseListItem;
  wsId: string;
}) {
  const t = useTranslations('teachOperations');
  const format = useFormatter();
  const queryClient = useQueryClient();
  const fallbackDate = course.starting_date ?? todayIsoDate();
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const [pickedMonth, setPickedMonth] = useState<Date | null>(null);
  const [chosenLessonId, setChosenLessonId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, TeachAttendanceEntry>>({});
  const sessionRange = useMemo(() => {
    const fromDate = course.starting_date ?? todayIsoDate();
    const toDate = course.ending_date ?? addMonthsToIsoDate(fromDate, 12);

    return {
      from: dateStartUtcIso(fromDate),
      to: dateEndUtcIso(toDate),
    };
  }, [course.ending_date, course.starting_date]);

  const membersQuery = useQuery({
    enabled: Boolean(course.id),
    queryFn: () => listWorkspaceCourseMembers(wsId, course.id),
    queryKey: ['teach-course-members', wsId, course.id],
  });
  const sessionsQuery = useQuery({
    enabled: Boolean(course.id),
    queryFn: () =>
      listWorkspaceUserGroupSessions(wsId, {
        from: sessionRange.from,
        groupId: course.id,
        to: sessionRange.to,
      }),
    queryKey: [
      'teach-course-sessions',
      wsId,
      course.id,
      sessionRange.from,
      sessionRange.to,
    ],
  });
  const sessionDates = useMemo(
    () =>
      (sessionsQuery.data?.data ?? []).map((session) =>
        formatDateInTimezone(session.startsAt, session.startTimezone)
      ),
    [sessionsQuery.data?.data]
  );
  // Until the teacher picks or marks a day, follow the most relevant lesson.
  const date =
    pickedDate ??
    (sessionDates.length
      ? pickInitialAttendanceDate(sessionDates)
      : fallbackDate);
  const monthDate = pickedMonth ?? parseIsoDate(date);
  const attendanceQuery = useQuery({
    enabled: Boolean(course.id && date),
    queryFn: () => listWorkspaceCourseAttendance(wsId, course.id, date),
    queryKey: ['teach-attendance', wsId, course.id, date],
  });
  const monthKey = toMonthKey(monthDate);
  const monthQuery = useQuery({
    enabled: Boolean(course.id && monthKey),
    queryFn: () =>
      listWorkspaceCourseAttendanceMonth(wsId, course.id, monthKey),
    queryKey: ['teach-attendance-month', wsId, course.id, monthKey],
  });

  const members = membersQuery.data?.data ?? [];
  const upcomingDates = [...new Set(sessionDates)]
    .filter((day) => day >= todayIsoDate())
    .sort()
    .slice(0, 7);
  const lessons = lessonsForDate(sessionsQuery.data?.data ?? [], date);
  const lessonId =
    lessons.length === 1
      ? lessons[0]!.id
      : (lessons.find(({ id }) => id === chosenLessonId)?.id ?? null);
  const marks = marksForLesson(
    attendanceQuery.data?.data ?? [],
    lessonId,
    lessons.length
  );
  const attendanceByUser = new Map(
    marks.map((entry) => [entry.user_id, entry])
  );
  const userIds = members.map((member) => member.id);
  const summary = getAttendanceSummary(marks, userIds, draft);

  const pendingCount = Object.keys(draft).length;

  const saveAttendance = useMutation({
    mutationFn: (saved: Record<string, TeachAttendanceEntry>) =>
      updateWorkspaceCourseAttendance(wsId, course.id, Object.values(saved)),
    onError: () => {
      toast.error(t('attendanceSaveError'));
    },
    onSuccess: (_, saved) => {
      // Marks changed while the save was running are still unsaved.
      setDraft((value) =>
        Object.fromEntries(
          Object.entries(value).filter(([id, entry]) => entry !== saved[id])
        )
      );
      toast.success(t('attendanceSaved'));
      queryClient.invalidateQueries({
        queryKey: ['teach-attendance', wsId, course.id, date],
      });
      queryClient.invalidateQueries({
        queryKey: ['teach-attendance-month', wsId, course.id, monthKey],
      });
    },
  });

  // Marks stay in the draft until a save succeeds, so this also covers a
  // running save.
  const hasUnsavedMarks = () => {
    if (pendingCount) {
      toast.warning(t('pendingChanges', { count: pendingCount }));
    }
    return pendingCount > 0;
  };

  const openDate = (nextDate: string) => {
    if (nextDate !== date) {
      if (hasUnsavedMarks()) return;
      setChosenLessonId(null);
    }
    setPickedDate(nextDate);
    setPickedMonth(parseIsoDate(nextDate));
  };

  const setDraftEntry = (
    userId: string,
    update: { notes?: string | null; status?: TeachAttendanceStatus }
  ) => {
    const base = attendanceByUser.get(userId);
    const current = draft[userId] ?? {
      date,
      notes: base?.notes ?? '',
      status: base?.status ?? 'NONE',
      user_id: userId,
    };
    setPickedDate(date);
    setDraft((value) => ({
      ...value,
      [userId]: {
        ...current,
        date,
        notes: update.notes ?? current.notes ?? '',
        session_id: lessonId,
        status: update.status ?? current.status,
      },
    }));
  };

  const getEffectiveEntry = (userId: string) =>
    draft[userId] ??
    attendanceByUser.get(userId) ?? {
      date,
      notes: '',
      status: 'NONE' as TeachAttendanceStatus,
      user_id: userId,
    };

  const resetDraft = () => setDraft({});
  const refreshCourses = () => {
    queryClient.invalidateQueries({ queryKey: ['teach-courses', wsId] });
    queryClient.invalidateQueries({
      queryKey: ['teach-course-sessions', wsId, course.id],
    });
  };

  return (
    <section className="grid gap-5 xl:grid-cols-[24rem_minmax(0,1fr)]">
      <div className="space-y-5">
        <Card>
          <CardHeader>
            <CardTitle>{t('upcomingLessons')}</CardTitle>
          </CardHeader>
          <CardContent>
            {sessionsQuery.isError && !sessionsQuery.data ? (
              <Button
                variant="outline"
                onClick={() => void sessionsQuery.refetch()}
              >
                {t('retrySchedule')}
              </Button>
            ) : sessionsQuery.isPending ? (
              <LoadingRegion srLabel={t('loading')}>
                <SkeletonList rows={3} withAvatar={false} />
              </LoadingRegion>
            ) : upcomingDates.length ? (
              <ul className="space-y-1">
                {upcomingDates.map((day) => (
                  <li key={day}>
                    <Button
                      className="w-full justify-start"
                      variant={day === date ? 'secondary' : 'ghost'}
                      aria-pressed={day === date}
                      onClick={() => openDate(day)}
                    >
                      {format.dateTime(parseIsoDate(day), {
                        dateStyle: 'full',
                      })}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">
                {t('noUpcomingLessons')}
              </p>
            )}
          </CardContent>
        </Card>
        <AttendanceCalendar
          date={date}
          endingDate={course.ending_date}
          memberCount={members.length}
          monthDate={monthDate}
          onDateChange={openDate}
          onMonthChange={setPickedMonth}
          sessions={sessionDates}
          startingDate={course.starting_date}
          summaries={monthQuery.data?.days ?? []}
        />
        <AttendanceSchedulePanel
          course={course}
          onSaved={refreshCourses}
          sessions={sessionDates}
          wsId={wsId}
        />
      </div>

      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <SummaryTile label={t('summaryTotal')} value={summary.total} />
          <SummaryTile
            className="border-dynamic-green/30 bg-dynamic-green/10 text-dynamic-green"
            label={t('attendanceStatus.PRESENT')}
            value={summary.present}
          />
          <SummaryTile
            className="border-dynamic-red/30 bg-dynamic-red/10 text-dynamic-red"
            label={t('attendanceStatus.ABSENT')}
            value={summary.absent}
          />
          <SummaryTile
            className="border-dynamic-orange/30 bg-dynamic-orange/10 text-dynamic-orange"
            label={t('attendanceStatus.LATE')}
            value={summary.late}
          />
          <SummaryTile label={t('summaryUnset')} value={summary.notMarked} />
        </div>

        {lessons.length > 1 ? (
          <AttendanceLessonPicker
            lessonId={lessonId}
            lessons={lessons}
            onSelect={(nextLessonId) => {
              if (!hasUnsavedMarks()) setChosenLessonId(nextLessonId);
            }}
          />
        ) : null}

        {lessonId ? (
          <div className="grid gap-3 lg:grid-cols-2">
            {members.map((member) => {
              const entry = getEffectiveEntry(member.id);
              const pending = Boolean(draft[member.id]);

              return (
                <article
                  className={cn(
                    'relative space-y-4 rounded-lg border border-border bg-card p-4',
                    pending && 'border-dynamic-blue/50 bg-dynamic-blue/5'
                  )}
                  key={member.id}
                >
                  {pending ? (
                    <Badge className="absolute top-3 right-3 bg-dynamic-blue text-white">
                      {t('pending')}
                    </Badge>
                  ) : null}
                  <div className="flex items-center gap-3">
                    <Avatar className="h-12 w-12 border border-border">
                      <AvatarImage src={member.avatar_url ?? undefined} />
                      <AvatarFallback>
                        {resolveUserFullName(member, { fallback: '?' })
                          .slice(0, 1)
                          .toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <p className="truncate font-semibold">
                        {resolveUserFullName(member)}
                      </p>
                      <p className="truncate text-muted-foreground text-xs">
                        {member.email}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {ATTENDANCE_STATUSES.map((status) => {
                      const Icon = statusIcons[status];
                      const active = entry.status === status;
                      return (
                        <Button
                          aria-pressed={active}
                          className={cn(
                            'h-auto flex-col gap-1 border py-3',
                            status === 'PRESENT' &&
                              'border-dynamic-green/30 text-dynamic-green',
                            status === 'ABSENT' &&
                              'border-dynamic-red/30 text-dynamic-red',
                            status === 'LATE' &&
                              'border-dynamic-orange/30 text-dynamic-orange',
                            active &&
                              status === 'PRESENT' &&
                              'bg-dynamic-green/15',
                            active &&
                              status === 'ABSENT' &&
                              'bg-dynamic-red/15',
                            active &&
                              status === 'LATE' &&
                              'bg-dynamic-orange/15'
                          )}
                          key={status}
                          onClick={() =>
                            setDraftEntry(member.id, {
                              status: active ? 'NONE' : status,
                            })
                          }
                          type="button"
                          variant="ghost"
                        >
                          <Icon className="h-4 w-4" />
                          <span className="font-semibold text-xs">
                            {t(`attendanceStatus.${status}`)}
                          </span>
                        </Button>
                      );
                    })}
                  </div>

                  {entry.status !== 'NONE' ? (
                    <Button
                      className="w-full"
                      onClick={() =>
                        setDraftEntry(member.id, { status: 'NONE' })
                      }
                      type="button"
                      variant="outline"
                    >
                      <X className="h-4 w-4" />
                      {t('clearStatus')}
                    </Button>
                  ) : null}

                  <Textarea
                    className="min-h-20 border border-border"
                    onChange={(event) =>
                      setDraftEntry(member.id, { notes: event.target.value })
                    }
                    placeholder={t('attendanceNotes')}
                    value={entry.notes ?? ''}
                  />
                </article>
              );
            })}
          </div>
        ) : lessons.length ? null : (
          <div className="rounded-lg border border-border border-dashed bg-muted/50 p-8 text-center">
            <p className="font-semibold text-2xl">{t('noSessionTitle')}</p>
            <p className="mx-auto mt-2 max-w-xl text-muted-foreground">
              {t('noSessionBody')}
            </p>
          </div>
        )}

        <div className="sticky bottom-4 flex flex-col gap-3 rounded-lg border border-border bg-background p-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-bold text-sm">
            {t('pendingChanges', { count: pendingCount })}
          </p>
          <div className="flex gap-2">
            <Button
              disabled={!pendingCount || saveAttendance.isPending}
              onClick={resetDraft}
              type="button"
              variant="outline"
            >
              <RotateCcw className="h-4 w-4" />
              {t('reset')}
            </Button>
            <Button
              disabled={!pendingCount || saveAttendance.isPending}
              onClick={() => saveAttendance.mutate(draft)}
              type="button"
            >
              <Check className="h-4 w-4" />
              {saveAttendance.isPending ? t('saving') : t('saveAttendance')}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

function SummaryTile({
  className,
  label,
  value,
}: {
  className?: string;
  label: string;
  value: number;
}) {
  return (
    <div
      className={cn(
        'rounded-lg border border-border bg-card p-3 text-center',
        className
      )}
    >
      <p className="font-bold text-xs">{label}</p>
      <p className="font-semibold text-2xl">{value}</p>
    </div>
  );
}
