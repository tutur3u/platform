'use client';

import { useQuery } from '@tanstack/react-query';
import {
  hasTutoringTagExclusions,
  isTutoringGroupExcluded,
} from '@tuturuuu/internal-api/tutoring-policy';
import { Button } from '@tuturuuu/ui/button';
import { useDebounce } from '@tuturuuu/ui/hooks/use-debounce';
import { useWorkspaceActor } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { Input } from '@tuturuuu/ui/input';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@tuturuuu/ui/table';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useTutoringLabels } from './tutoring-badges';
import {
  loadSupportPage,
  loadSupportRoster,
  type SupportRow,
} from './tutoring-support';
import { DEFAULT_FORM, type TutoringFormValues } from './tutoring-types';

const PAGE_SIZE = 10;

function PendingNote({
  slot,
  overdue = false,
}: {
  slot: SupportRow['next'];
  overdue?: boolean;
}) {
  const format = useFormatter();
  const t = useTranslations('ws-tutoring');
  if (!slot) return null;
  const date = format.dateTime(new Date(slot.session_date), {
    dateStyle: 'medium',
    timeZone: 'UTC',
  });
  return (
    <p className="max-w-60 whitespace-normal text-dynamic-orange text-xs">
      {t(overdue ? 'support_overdue' : 'support_waiting', { date })}
    </p>
  );
}

function SessionDate({
  slot,
  fallback,
}: {
  slot: SupportRow['last'];
  fallback: string;
}) {
  const labels = useTutoringLabels();
  const format = useFormatter();
  if (!slot) return <span className="text-muted-foreground">{fallback}</span>;
  return (
    <div>
      <time dateTime={slot.session_date}>
        {format.dateTime(new Date(slot.session_date), {
          dateStyle: 'medium',
          timeZone: 'UTC',
        })}
      </time>
      <div className="text-muted-foreground text-xs">
        {labels.reason(slot.reason_type)}
      </div>
    </div>
  );
}

export function TutoringSupportPanel({
  wsId,
  today,
  groupTags,
  onSchedule,
}: {
  wsId: string;
  today: string;
  groupTags?: Map<string, string[]>;
  onSchedule?: (draft: TutoringFormValues) => void;
}) {
  const actor = useWorkspaceActor();
  const t = useTranslations('ws-tutoring');
  const [input, setInput] = useState('');
  const normalized = input.trim().toLocaleLowerCase();
  const [search] = useDebounce(normalized, 300);
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const key = [wsId, actor?.actorId, revision];
  const assertActive = (signal: AbortSignal) => {
    signal.throwIfAborted();
    if (!actor) throw new Error('No signed-in user');
    actor.assertActive();
  };
  const roster = useQuery({
    queryKey: ['tutoring-support-roster', ...key],
    queryFn: ({ signal }) =>
      loadSupportRoster(wsId, () => assertActive(signal)),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const matches = (roster.data?.learners ?? []).filter((learner) =>
    learner.name.toLocaleLowerCase().includes(search)
  );
  const start =
    Math.min(page, Math.max(0, Math.ceil(matches.length / PAGE_SIZE) - 1)) *
    PAGE_SIZE;
  const visible = matches.slice(start, start + PAGE_SIZE);
  const searching = normalized !== search;
  const details = useQuery({
    queryKey: [
      'tutoring-support',
      ...key,
      today,
      Boolean(onSchedule),
      roster.dataUpdatedAt,
      visible.map((member) => member.id),
    ],
    enabled: roster.isSuccess && !searching && visible.length > 0,
    queryFn: ({ signal }) => {
      if (!roster.data) throw new Error('Missing support roster');
      return loadSupportPage(
        wsId,
        roster.data,
        visible,
        today,
        () => assertActive(signal),
        Boolean(onSchedule)
      );
    },
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const failed = roster.isError || details.isError;
  const denied =
    details.error && 'status' in details.error && details.error.status === 403;
  const loading = searching || roster.isFetching || details.isFetching;
  const { limited, restricted, selfId } = details.data ?? {};
  const policy = roster.data?.policy;
  const tagsMissing = policy && hasTutoringTagExclusions(policy) && !groupTags;
  const canBook =
    !!onSchedule && !restricted && (!limited || !!selfId) && !tagsMissing;
  const refresh = () => {
    setPage(0);
    setRevision((value) => value + 1);
  };

  return (
    <section className="space-y-4 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">{t('support_tab')}</h2>
          <p className="text-muted-foreground text-sm">
            {t('support_description')}
          </p>
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <Input
            aria-label={t('search_students')}
            placeholder={t('search_students')}
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
              setPage(0);
            }}
          />
          <Button
            size="sm"
            variant="outline"
            onClick={refresh}
            disabled={loading}
          >
            {failed ? t('retry') : t('support_refresh')}
          </Button>
        </div>
      </div>
      {failed ? (
        <p className="text-dynamic-red text-sm" role="alert">
          {t(denied ? 'support_denied' : 'support_failed')}
        </p>
      ) : loading ? (
        <div className="space-y-2" role="status">
          <span className="sr-only">{t('support_loading')}</span>
          <Skeleton className="h-9 w-full" />
          {Array.from({ length: visible.length || PAGE_SIZE }, (_, index) => (
            <Skeleton key={index} className="h-16 w-full" />
          ))}
        </div>
      ) : !visible.length ? (
        <p role="status">{t(search ? 'support_no_match' : 'support_empty')}</p>
      ) : details.data ? (
        <>
          {limited && (
            <p className="text-dynamic-orange text-sm">
              {t('support_limited')}
            </p>
          )}
          {onSchedule && restricted && (
            <p className="text-sm">{t('support_restricted')}</p>
          )}
          {onSchedule && !restricted && limited && (
            <p className="text-sm">
              {t(selfId ? 'support_self_only' : 'support_no_teacher')}
            </p>
          )}
          {onSchedule && tagsMissing && (
            <p className="text-sm">{t('support_check_rules')}</p>
          )}
          <Table aria-label={t('support_tab')}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('student')}</TableHead>
                <TableHead>{t('support_class')}</TableHead>
                <TableHead>{t('support_last')}</TableHead>
                <TableHead>{t('support_next')}</TableHead>
                {canBook && <TableHead>{t('actions')}</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {details.data.rows.map(
                ({ learner, group, last, next, overdue, hasHistory }) => (
                  <TableRow key={learner.id + ':' + group.id}>
                    <TableCell className="font-medium">
                      {learner.name || '—'}
                    </TableCell>
                    <TableCell>{group.name}</TableCell>
                    <TableCell>
                      <SessionDate
                        slot={last}
                        fallback={
                          limited
                            ? '—'
                            : t(
                                hasHistory
                                  ? 'support_no_completed'
                                  : 'support_no_sessions'
                              )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <SessionDate
                        slot={next}
                        fallback={limited ? '—' : t('support_no_upcoming')}
                      />
                      <PendingNote slot={next} />
                      <PendingNote slot={overdue} overdue />
                    </TableCell>
                    {canBook && (
                      <TableCell>
                        {policy &&
                          (isTutoringGroupExcluded(
                            policy,
                            group.name,
                            'weak_support',
                            group.id,
                            groupTags?.get(group.id)
                          ) ? (
                            <span className="text-muted-foreground text-xs">
                              {t('support_excluded')}
                            </span>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              onClick={() =>
                                onSchedule({
                                  ...DEFAULT_FORM,
                                  groupId: group.id,
                                  studentUserId: learner.id,
                                  studentLabel: learner.name,
                                  reasonType: 'WEAK_SUPPORT',
                                  sessionSlots: [
                                    {
                                      durationMinutes: policy.durationMinutes,
                                      sessionDate: '',
                                      startTime: '',
                                      teacherUserId: selfId ?? '',
                                    },
                                  ],
                                })
                              }
                            >
                              {t('schedule_support')}
                            </Button>
                          ))}
                      </TableCell>
                    )}
                  </TableRow>
                )
              )}
            </TableBody>
          </Table>
        </>
      ) : null}
      {!failed && visible.length > 0 && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto text-muted-foreground text-sm">
            {t('support_range', {
              first: start + 1,
              last: start + visible.length,
              total: matches.length,
            })}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
            aria-disabled={loading || !start}
            onClick={() => {
              if (!loading && start) setPage(start / PAGE_SIZE - 1);
            }}
          >
            {t('support_previous')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
            aria-disabled={loading || start + PAGE_SIZE >= matches.length}
            onClick={() => {
              if (!loading && start + PAGE_SIZE < matches.length)
                setPage(start / PAGE_SIZE + 1);
            }}
          >
            {t('support_more')}
          </Button>
        </div>
      )}
    </section>
  );
}
