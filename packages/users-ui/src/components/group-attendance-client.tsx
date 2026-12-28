'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, RefreshCw, RotateCcw } from '@tuturuuu/icons';
import {
  getWorkspaceUserGroupAttendanceShowManagers,
  listWorkspaceUserGroupAttendance,
  listWorkspaceUserGroupAttendanceMembers,
  listWorkspaceUserGroupSessions,
  saveWorkspaceUserGroupAttendance,
  type WorkspaceUserGroupSession,
} from '@tuturuuu/internal-api';
import {
  filterWorkspaceUserGroupAttendanceMembers,
  workspaceUserGroupAttendanceShowManagersQueryKey,
} from '@tuturuuu/internal-api/user-group-attendance';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { StickyBottomBar } from '@tuturuuu/ui/sticky-bottom-bar';
import { cn } from '@tuturuuu/utils/format';
import { format, parse } from 'date-fns';
import { useLocale, useTranslations } from 'next-intl';
import { parseAsString, useQueryState } from 'nuqs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GroupAttendanceCalendar } from './group-attendance-calendar';
import {
  type AttendanceEntry,
  type AttendanceMember,
  type AttendanceStatus,
  GroupAttendanceMemberCard,
} from './group-attendance-member-card';
import { GroupAttendanceOverview } from './group-attendance-overview';
import {
  attendanceSessionRange,
  attendanceSessionsByDate,
  attendanceSessionsQueryKey,
  buildAttendanceMap,
  filterAttendanceSessions,
  getAttendanceMonth,
  keepInitialPhones,
  localIsoDate,
  pickClearLesson,
  sessionAttendanceDate,
} from './group-attendance-utils';

export type InitialAttendanceProps = {
  wsId: string;
  groupId: string;
  initialSessions: WorkspaceUserGroupSession[];
  initialSessionRange: { from: string; to: string };
  initialSessionsUpdatedAt?: number;
  initialMembers: AttendanceMember[];
  initialDate?: string; // yyyy-MM-dd
  initialSessionId?: string | null;
  initialAttendance?: Record<string, AttendanceEntry> | null;
  initialShowManagers?: boolean;
  canUpdateAttendance: boolean;
  startingDate?: string | null;
  endingDate?: string | null;
  workspaceTimezone?: string;
  onUnsavedMarksChange?: (hasUnsavedMarks: boolean) => void;
};

export default function GroupAttendanceClient({
  wsId,
  groupId,
  initialSessions,
  initialSessionRange,
  initialSessionsUpdatedAt,
  initialMembers,
  initialDate,
  initialSessionId,
  initialAttendance = {},
  initialShowManagers,
  onUnsavedMarksChange,
  canUpdateAttendance,
  startingDate,
  endingDate,
  workspaceTimezone,
}: InitialAttendanceProps) {
  const locale = useLocale();
  const queryClient = useQueryClient();
  const tCommon = useTranslations('common');
  const tAtt = useTranslations('ws-user-group-attendance');

  const [openedOn] = useState(
    () => initialDate || localIsoDate(new Date(), workspaceTimezone)
  );
  const [dateStr, setDateStr] = useQueryState(
    'date',
    parseAsString.withDefault(openedOn)
  );
  const [sessionId, setSessionId] = useQueryState(
    'session',
    parseAsString.withDefault('')
  );

  const currentDate = useMemo(
    () => parse(dateStr, 'yyyy-MM-dd', new Date()),
    [dateStr]
  );

  const [calendarMonth, setCalendarMonth] = useState<Date>(() =>
    getAttendanceMonth(currentDate)
  );

  function sessionOptions(date: Date) {
    const range = attendanceSessionRange(date);
    const matchesSeed =
      range.from === initialSessionRange.from &&
      range.to === initialSessionRange.to;
    return {
      queryKey: attendanceSessionsQueryKey(wsId, groupId, range),
      queryFn: async () => {
        const response = await listWorkspaceUserGroupSessions(wsId, {
          ...range,
          groupId,
          includeCancelled: true,
        });
        return filterAttendanceSessions(response.data);
      },
      select: attendanceSessionsByDate,
      initialData: matchesSeed
        ? () => filterAttendanceSessions(initialSessions)
        : undefined,
      initialDataUpdatedAt: matchesSeed ? initialSessionsUpdatedAt : undefined,
      staleTime: 60 * 1000,
    };
  }

  // Paging the calendar must not change the schedule used to authorize marks.
  const selectedMonth = useQuery(sessionOptions(currentDate));
  const browsing =
    calendarMonth.getTime() !== getAttendanceMonth(currentDate).getTime();
  const preview = useQuery({
    ...sessionOptions(calendarMonth),
    enabled: browsing,
  });
  const calendar = browsing ? preview : selectedMonth;
  const sessionsByDate =
    calendar.data ?? new Map<string, WorkspaceUserGroupSession[]>();
  const isSessionsError = selectedMonth.isError || calendar.isError;
  const sessionsReady =
    selectedMonth.isSuccess &&
    !selectedMonth.isPlaceholderData &&
    !isSessionsError;

  const effectiveStartingDate = startingDate ?? null;
  const effectiveEndingDate = endingDate ?? null;

  type PendingAttendance = {
    user_id: string;
    status?: AttendanceStatus;
    note?: string | null;
  };
  const [pendingMap, setPendingMap] = useState<Map<string, PendingAttendance>>(
    new Map()
  );

  const [markedSession, setMarkedSession] =
    useState<WorkspaceUserGroupSession | null>(null);
  const loadedDateSessions = selectedMonth.data?.get(dateStr) ?? [];
  const currentDateSessions =
    pendingMap.size > 0 &&
    markedSession &&
    sessionAttendanceDate(markedSession) === dateStr &&
    !loadedDateSessions.some((session) => session.id === markedSession.id)
      ? [...loadedDateSessions, markedSession]
      : loadedDateSessions;
  // A stale link can become valid again while a day draft is open.
  const selection = pendingMap.size ? markedSession?.id : sessionId;
  const selectedSession =
    currentDateSessions.find((session) => session.id === selection) ?? null;
  const activeSessionId = selectedSession?.id ?? null;

  const {
    data: allMembers = [],
    isError: isMembersError,
    refetch: refetchMembers,
  } = useQuery<AttendanceMember[]>({
    queryKey: ['workspaces', wsId, 'users', 'groups', groupId, 'members'],
    queryFn: async () => {
      const response = await listWorkspaceUserGroupAttendanceMembers(
        wsId,
        groupId,
        { limit: 1000 }
      );
      return response.data as AttendanceMember[];
    },
    initialData: initialMembers,
    staleTime: 60 * 1000,
  });

  const {
    data: showManagersConfig,
    isError: isManagersConfigError,
    isFetching: isRefreshingManagersConfig,
  } = useQuery({
    queryKey: workspaceUserGroupAttendanceShowManagersQueryKey(wsId),
    queryFn: () => getWorkspaceUserGroupAttendanceShowManagers(wsId),
    initialData: initialShowManagers,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
  });

  const showManagers =
    showManagersConfig === true &&
    !isRefreshingManagersConfig &&
    !isManagersConfigError;
  const members = useMemo(() => {
    return filterWorkspaceUserGroupAttendanceMembers(
      keepInitialPhones(allMembers, initialMembers),
      showManagers
    );
  }, [allMembers, initialMembers, showManagers]);

  // Server attendance is cached independently from pending edits.
  const attendanceKey = [
    'workspaces',
    wsId,
    'users',
    'groups',
    groupId,
    'attendance',
    format(currentDate, 'yyyy-MM-dd'),
    activeSessionId ?? 'legacy',
  ];

  const {
    data: attendance = {},
    isError: isAttendanceError,
    isPending: isAttendancePending,
    refetch: refetchAttendance,
  } = useQuery({
    queryKey: attendanceKey,
    queryFn: async () => {
      const data = await listWorkspaceUserGroupAttendance(wsId, groupId, {
        date: format(currentDate, 'yyyy-MM-dd'),
        sessionId: activeSessionId,
      });

      return buildAttendanceMap(data, activeSessionId);
    },
    initialData:
      initialDate &&
      format(currentDate, 'yyyy-MM-dd') === initialDate &&
      (activeSessionId ?? null) === (initialSessionId ?? null)
        ? (initialAttendance ?? undefined)
        : undefined,
    staleTime: 60 * 1000,
  });

  const attendanceScope = `${wsId}:${groupId}:${dateStr}:${activeSessionId ?? 'legacy'}`;
  useEffect(() => {
    void attendanceScope;
    setPendingMap(new Map());
    setCalendarMonth(getAttendanceMonth(currentDate));
  }, [attendanceScope, currentDate]);

  const getEffectiveEntry = useCallback(
    (userId: string): AttendanceEntry => {
      const base = attendance[userId] || {
        status: 'NONE' as AttendanceStatus,
        note: '',
      };
      const pending = pendingMap.get(userId);
      return {
        status: pending?.status ?? base.status,
        note: (pending?.note ?? base.note) || '',
      };
    },
    [attendance, pendingMap]
  );

  const setLocalAttendance = (
    userId: string,
    update: { status?: AttendanceStatus; note?: string | null }
  ) => {
    if (!canEditSelectedAttendance) return;
    setMarkedSession(selectedSession);
    setPendingMap((prev) => {
      const draft = new Map(prev);
      const existing = draft.get(userId) || { user_id: userId };
      const merged: PendingAttendance = { ...existing };
      if (update.status !== undefined) merged.status = update.status;
      if (update.note !== undefined) merged.note = update.note ?? '';

      draft.set(userId, { ...merged, user_id: userId });
      return draft;
    });
  };

  const toggleStatus = (userId: string, next: AttendanceStatus) => {
    const current = getEffectiveEntry(userId).status;
    const newStatus: AttendanceStatus = current === next ? 'NONE' : next;
    setLocalAttendance(userId, { status: newStatus });
  };

  // Acknowledge only the submitted snapshot after the transport succeeds.
  const saveAttendanceMutation = useMutation({
    mutationFn: async ({
      payload,
      date,
      sessionId: savedSessionId,
      workspaceId,
      savedGroupId,
    }: {
      payload: Array<{
        user_id: string;
        status: AttendanceStatus;
        note: string;
      }>;
      submitted: Map<string, PendingAttendance>;
      date: string;
      sessionId: string | null;
      queryKey: typeof attendanceKey;
      scope: string;
      workspaceId: string;
      savedGroupId: string;
    }) => {
      await saveWorkspaceUserGroupAttendance(
        workspaceId,
        savedGroupId,
        payload.map((entry) => ({
          user_id: entry.user_id,
          status: entry.status,
          date,
          notes: entry.note,
          session_id: savedSessionId,
        }))
      );
    },
    onSuccess: async (_, { submitted, queryKey, scope }) => {
      if (scope === attendanceScope)
        setPendingMap((current) => {
          const remaining = new Map(current);
          for (const [userId, entry] of submitted) {
            if (remaining.get(userId) === entry) remaining.delete(userId);
          }
          return remaining;
        });
      await queryClient.invalidateQueries({ queryKey });
      toast.success(tAtt('save_success'));
    },
    onError: (e) => {
      console.error('Error saving attendance:', e);
      toast.error(tAtt('save_error'));
    },
  });

  const handleReset = async () => {
    setPendingMap(new Map());
    await queryClient.invalidateQueries({ queryKey: attendanceKey });
  };

  const handleSave = () => {
    if (!canSave) return;
    if (pendingMap.size === 0) {
      toast.info(tAtt('no_changes'));
      return;
    }
    const payload: Array<{
      user_id: string;
      status: AttendanceStatus;
      note: string;
    }> = [];
    pendingMap.forEach((pending, user_id) => {
      const base = attendance[user_id] || {
        status: 'NONE' as AttendanceStatus,
        note: '',
      };
      const finalStatus = pending.status ?? base.status;
      const finalNote = (pending.note ?? base.note ?? '') as string;
      payload.push({ user_id, status: finalStatus, note: finalNote });
    });
    saveAttendanceMutation.mutate({
      payload,
      submitted: new Map(pendingMap),
      date: dateStr,
      sessionId: activeSessionId,
      queryKey: attendanceKey,
      scope: attendanceScope,
      workspaceId: wsId,
      savedGroupId: groupId,
    });
  };

  // Another day or lesson has its own marks, so unsaved ones must be saved or
  // reset first.
  const hasUnsavedMarks =
    pendingMap.size > 0 || saveAttendanceMutation.isPending;
  const warnUnsavedMarks = () => toast.warning(tAtt('unsaved_changes_message'));
  useEffect(() => {
    onUnsavedMarksChange?.(hasUnsavedMarks);
    return () => onUnsavedMarksChange?.(false);
  }, [hasUnsavedMarks, onUnsavedMarksChange]);

  // A lesson is opened automatically at most once while a class and day stay
  // open; opening the day again starts afresh. After any choice, even one that
  // is no longer in the list, only a person chooses.
  const lessonDay = `${wsId}:${groupId}:${dateStr}`;
  const lessonChoice = useRef({ day: lessonDay, made: false });
  // The day on which no lesson was clear, known only once the page has looked.
  const [unclearDay, setUnclearDay] = useState<string | null>(null);
  useEffect(() => {
    if (lessonChoice.current.day !== lessonDay)
      lessonChoice.current = { day: lessonDay, made: false };
    if (hasUnsavedMarks || currentDateSessions.length === 0) return;

    if (sessionId) {
      lessonChoice.current.made = true;
      if (!selectedSession) void setSessionId('');
      return;
    }
    const lesson = lessonChoice.current.made
      ? null
      : pickClearLesson(currentDateSessions, {
          date: dateStr,
          now: new Date(),
          workspaceTimezone,
        });
    if (lesson) void setSessionId(lesson.id);
    else setUnclearDay(lessonDay);
  }, [
    currentDateSessions,
    dateStr,
    hasUnsavedMarks,
    lessonDay,
    selectedSession,
    sessionId,
    setSessionId,
    workspaceTimezone,
  ]);

  const localeStr = useLocale();

  const days = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const newDay = new Date(calendarMonth);
      newDay.setDate(
        calendarMonth.getDate() -
          (calendarMonth.getDay() === 0 ? 6 : calendarMonth.getDay() - 1) +
          i
      );
      return newDay.toLocaleString(localeStr, { weekday: 'narrow' });
    });
  }, [calendarMonth, localeStr]);

  const daysInMonth = useMemo(() => {
    return Array.from({ length: 42 }, (_, i) => {
      const first = new Date(
        calendarMonth.getFullYear(),
        calendarMonth.getMonth(),
        1
      );
      const dayOfWeek = first.getDay();
      const adjustment = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
      first.setDate(first.getDate() - adjustment + i);
      return first;
    });
  }, [calendarMonth]);

  const isPrevDisabled = useMemo(() => {
    if (!effectiveStartingDate) return false;

    const start = new Date(effectiveStartingDate);
    const prevMonth = new Date(
      calendarMonth.getFullYear(),
      calendarMonth.getMonth() - 1,
      1
    );

    return (
      prevMonth.getFullYear() < start.getFullYear() ||
      (prevMonth.getFullYear() === start.getFullYear() &&
        prevMonth.getMonth() < start.getMonth())
    );
  }, [effectiveStartingDate, calendarMonth]);

  const isNextDisabled = useMemo(() => {
    if (!effectiveEndingDate) return false;

    const end = new Date(effectiveEndingDate);
    const nextMonth = new Date(
      calendarMonth.getFullYear(),
      calendarMonth.getMonth() + 1,
      1
    );

    return (
      nextMonth.getFullYear() > end.getFullYear() ||
      (nextMonth.getFullYear() === end.getFullYear() &&
        nextMonth.getMonth() > end.getMonth())
    );
  }, [effectiveEndingDate, calendarMonth]);

  const summary = useMemo(() => {
    const total = members.length;
    let present = 0;
    let absent = 0;
    let late = 0;
    members.forEach((m) => {
      const v = getEffectiveEntry(m.id);
      if (v.status === 'PRESENT') present += 1;
      else if (v.status === 'ABSENT') absent += 1;
      else if (v.status === 'LATE') late += 1;
    });
    const notAttended = total - present - absent - late;
    return { total, present, absent, late, notAttended };
  }, [members, getEffectiveEntry]);

  const needsLesson = currentDateSessions.length > 0 && !selectedSession;
  const isCancelledLesson = selectedSession?.status === 'cancelled';
  const readsReady =
    canUpdateAttendance &&
    sessionsReady &&
    !isMembersError &&
    !isAttendanceError &&
    !isAttendancePending;
  // The retained lesson is for displaying the draft, never proof it still exists.
  const draftConflict =
    pendingMap.size > 0 &&
    sessionsReady &&
    (markedSession
      ? isCancelledLesson ||
        !loadedDateSessions.some((lesson) => lesson.id === markedSession.id)
      : loadedDateSessions.length > 0);
  const canEditSelectedAttendance =
    readsReady && !needsLesson && !isCancelledLesson && !draftConflict;
  const canSave =
    canEditSelectedAttendance &&
    !selectedMonth.isFetching &&
    !saveAttendanceMutation.isPending;
  const lockedReason = !canUpdateAttendance
    ? undefined
    : isCancelledLesson
      ? tAtt('cancelled_lesson_locked')
      : needsLesson && unclearDay === lessonDay
        ? tAtt('choose_lesson_first')
        : undefined;

  return (
    <div className="@container grid min-w-0 @min-[72rem]:grid-cols-[minmax(18rem,22rem)_minmax(0,1fr)] @min-[72rem]:items-start gap-4">
      <StickyBottomBar
        show={pendingMap.size > 0}
        message={
          draftConflict
            ? tAtt('schedule_changed_draft')
            : `${tAtt('unsaved_changes_message')} (${pendingMap.size})`
        }
        actions={
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={handleReset}
              disabled={saveAttendanceMutation.isPending}
            >
              <RotateCcw className="h-4 w-4" />
              {tCommon('reset')}
            </Button>
            <Button
              size="sm"
              onClick={handleSave}
              disabled={!canSave}
              className={cn(
                'border border-dynamic-blue/20 bg-dynamic-blue/10 text-dynamic-blue hover:bg-dynamic-blue/20'
              )}
            >
              <Check className="h-4 w-4" />
              {saveAttendanceMutation.isPending
                ? tCommon('saving')
                : tCommon('save')}
            </Button>
          </>
        }
      />
      <GroupAttendanceCalendar
        calendarMonth={calendarMonth}
        currentDate={currentDate}
        days={days}
        daysInMonth={daysInMonth}
        isNextDisabled={isNextDisabled}
        isPrevDisabled={isPrevDisabled}
        locale={locale}
        sessionsByDate={sessionsByDate}
        onMonthChange={setCalendarMonth}
        onDateSelect={(day, daySessions) => {
          const nextDate = format(day, 'yyyy-MM-dd');
          // The same day keeps its lesson.
          if (nextDate === dateStr) {
            setCalendarMonth(getAttendanceMonth(day));
            return;
          }
          if (hasUnsavedMarks) {
            warnUnsavedMarks();
            return;
          }
          setCalendarMonth(new Date(day.getFullYear(), day.getMonth(), 1));
          void setDateStr(nextDate);
          void setSessionId(daySessions.length === 1 ? daySessions[0]!.id : '');
        }}
      />

      {/* Attendance List / Empty State */}
      <div className="min-w-0 space-y-4">
        <GroupAttendanceOverview
          activeSessionId={activeSessionId}
          groupId={groupId}
          isSessionsError={isSessionsError}
          locale={locale}
          onRetrySessions={() => {
            if (selectedMonth.isError) void selectedMonth.refetch();
            if (browsing && preview.isError) void preview.refetch();
          }}
          onSelectSession={(nextSessionId) => {
            if (nextSessionId === activeSessionId) return;
            if (hasUnsavedMarks) warnUnsavedMarks();
            else void setSessionId(nextSessionId);
          }}
          selectedSession={selectedSession}
          sessions={currentDateSessions}
          summary={summary}
          wsId={wsId}
        />
        <div className="grid @min-[64rem]:grid-cols-2 grid-cols-1 @min-[64rem]:gap-4 gap-3">
          {isMembersError || isAttendanceError ? (
            <div className="rounded-lg border border-dynamic-red/30 bg-dynamic-red/5 p-5 2xl:col-span-2">
              <p className="font-medium text-sm">{tAtt('load_error')}</p>
              <Button
                className="mt-3"
                size="sm"
                variant="outline"
                onClick={() => {
                  void refetchMembers();
                  void refetchAttendance();
                }}
              >
                <RefreshCw className="h-4 w-4" />
                {tAtt('retry')}
              </Button>
            </div>
          ) : isAttendancePending ? (
            Array.from({ length: 4 }).map((_, i) => (
              <div
                key={`skeleton-${i}`}
                className="flex flex-col gap-4 rounded-lg border border-foreground/10 bg-foreground/5 p-4"
              >
                <div className="flex flex-col gap-4">
                  <div className="flex items-center gap-3">
                    <Skeleton className="h-12 w-12 shrink-0 rounded-full" />
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-4 w-32" />
                      <Skeleton className="h-3 w-24" />
                    </div>
                  </div>
                  <div className="flex flex-col gap-2">
                    <Skeleton className="h-5 w-32 self-center" />
                    <div className="grid grid-cols-3 gap-2">
                      <Skeleton className="h-16 rounded" />
                      <Skeleton className="h-16 rounded" />
                      <Skeleton className="h-16 rounded" />
                    </div>
                  </div>
                </div>
                <Skeleton className="h-px w-full" />
                <div className="space-y-2">
                  <Skeleton className="h-4 w-16" />
                  <Skeleton className="h-10 w-full rounded" />
                </div>
              </div>
            ))
          ) : (
            members.map((member) => {
              const entry = getEffectiveEntry(member.id);
              return (
                <GroupAttendanceMemberCard
                  key={member.id}
                  canEdit={canEditSelectedAttendance}
                  entry={entry}
                  hasPendingChanges={pendingMap.has(member.id)}
                  lockedReason={lockedReason}
                  member={member}
                  onClear={() =>
                    setLocalAttendance(member.id, { status: 'NONE' })
                  }
                  onNoteChange={(note) =>
                    setLocalAttendance(member.id, { note })
                  }
                  onStatusChange={(status) => toggleStatus(member.id, status)}
                />
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
