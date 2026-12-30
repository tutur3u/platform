'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import {
  listPlatformJobs,
  PLATFORM_JOB_FAILURE_STOP,
  PLATFORM_JOB_PAUSE,
  PLATFORM_JOBS_ON_HOLD,
  type PlatformJob,
  pausePlatformJob,
  resumePlatformJob,
} from '@tuturuuu/internal-api/infrastructure';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { LoadingRegion, SkeletonList } from '@tuturuuu/ui/skeleton';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Reauthenticate } from '@/app/[locale]/(auth)/sso/consent/reauthenticate';

const QUERY_KEY = ['platform-jobs'] as const;
// Stopping it also closes a database fence, so Cron Control refuses a pause.
const NOT_PAUSABLE = 'tasks-recurrence-generation';

const STATUS_BADGES = {
  stopped: 'error',
  failed: 'error',
  held: 'warning',
  paused: 'warning',
  degraded: 'warning',
  ok: 'success',
  waiting: 'outline',
  off: 'outline',
} as const;
type Status = keyof typeof STATUS_BADGES;
const STATUS_ORDER = Object.keys(STATUS_BADGES) as Status[];
type Change = { action: 'pause' | 'resume'; id: string; paused: boolean };

function statusOf({ enabled, state }: PlatformJob): Status {
  if (!enabled) return 'off';
  if (state.stopped) {
    if (state.stopReason === PLATFORM_JOB_FAILURE_STOP) return 'stopped';
    return state.stopReason === PLATFORM_JOB_PAUSE ? 'paused' : 'held';
  }
  // Resuming clears the count but keeps the last outcome.
  if (state.consecutiveFailures > 0) return 'failed';
  if (state.lastOutcome === 'ok' || state.lastOutcome === 'degraded')
    return state.lastOutcome;
  return 'waiting';
}

function actionFor(status: Status): Change['action'] | null {
  if (status === 'stopped' || status === 'paused') return 'resume';
  return status === 'off' || status === 'held' ? null : 'pause';
}

// Why the server would refuse the change that the state would allow.
function refusalFor(
  id: string,
  action: Change['action'] | null
): 'not_pausable' | 'on_hold' | null {
  if (action === 'resume' && PLATFORM_JOBS_ON_HOLD.includes(id))
    return 'on_hold';
  return action === 'pause' && id === NOT_PAUSABLE ? 'not_pausable' : null;
}

const needsCode = (error: Error | null) =>
  error instanceof InternalApiError && error.message === 'mfa_required';

function changeErrorKey(error: Error) {
  if (needsCode(error)) return 'code_needed';
  const status = error instanceof InternalApiError ? error.status : 0;
  if (status === 401) return 'signed_out';
  if (status === 403) return 'not_allowed';
  if (status === 404 || status === 409) return 'not_changed';
  if (status === 429) return 'too_many';
  // The answer was lost or refused behind Web: the job may have changed.
  return 'uncertain';
}

/**
 * The platform's scheduled jobs, for an operator of the root workspace. The
 * API checks the permission and the second factor again on every request.
 */
export function PlatformJobs() {
  const t = useTranslations('ws-cron.platform_jobs');
  const format = useFormatter();
  const cache = useQueryClient();
  const [confirming, setConfirming] = useState<Change | null>(null);
  // Apart from the change, so its texts stay while the dialog fades out.
  const [asking, setAsking] = useState(false);
  const jobs = useQuery({
    queryKey: QUERY_KEY,
    queryFn: ({ signal }) => listPlatformJobs({ signal }),
    retry: false,
  });
  const change = useMutation({
    mutationFn: async ({ action, id }: Change) => {
      if (action === 'pause') await pausePlatformJob(id);
      else await resumePlatformJob(id);
    },
    // Without a connection it fails at once and is never sent later.
    networkMode: 'always',
    retry: false,
    // After any answer, also a lost one, the list shows what is true now.
    onSettled: () => {
      setAsking(false);
      void cache.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });
  const ask = (next: Change) => {
    change.reset();
    setConfirming(next);
    setAsking(true);
  };
  const time = (value: string) =>
    format.dateTime(new Date(value), {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  const rows = (jobs.data ?? [])
    .map((job) => {
      const status = statusOf(job);
      const action = actionFor(status);
      return { action, job, refusal: refusalFor(job.id, action), status };
    })
    .sort(
      (a, b) =>
        STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
        a.job.id.localeCompare(b.job.id)
    );
  const verifying = needsCode(change.error) || needsCode(jobs.error);
  const pausing = confirming?.action === 'pause';
  const confirmJob = { job: confirming?.id ?? '' };

  return (
    <section aria-labelledby="platform-jobs" className="mt-8 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <h2 className="font-semibold text-lg" id="platform-jobs">
            {t('title')}
          </h2>
          <p className="text-muted-foreground text-sm">{t('description')}</p>
        </div>
        <Button
          disabled={jobs.isFetching || change.isPending}
          onClick={() => void jobs.refetch()}
          size="sm"
          variant="outline"
        >
          {t('refresh')}
        </Button>
      </div>

      {change.isSuccess && (
        <p role="status" className="text-sm">
          {t(change.variables.action === 'pause' ? 'paused' : 'resumed', {
            job: change.variables.id,
          })}
        </p>
      )}
      {change.isError && (
        <p role="alert" className="text-destructive text-sm">
          {t(changeErrorKey(change.error))}
        </p>
      )}
      {jobs.isError && (
        <p role="alert" className="text-destructive text-sm">
          {t(needsCode(jobs.error) ? 'code_needed' : 'load_error')}
        </p>
      )}
      {verifying && (
        <div className="mx-auto max-w-md">
          <Reauthenticate
            loginPath={`/login?nextUrl=${encodeURIComponent(window.location.pathname)}`}
            onVerified={() => {
              if (needsCode(change.error) && change.variables)
                ask(change.variables);
              void jobs.refetch();
            }}
          />
        </div>
      )}

      {jobs.isPending ? (
        <LoadingRegion srLabel={t('loading')}>
          <SkeletonList rows={6} withAvatar={false} withTrailing />
        </LoadingRegion>
      ) : (
        rows.length > 0 && (
          <ul className="divide-y rounded-lg border">
            {rows.map(({ action, job, refusal, status }) => (
              <li
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                key={job.id}
              >
                <div className="min-w-0 space-y-1">
                  <p className="break-all font-medium text-sm">{job.id}</p>
                  <p className="text-muted-foreground text-xs">
                    {job.state.lastSlot
                      ? t('last_run', { time: time(job.state.lastSlot) })
                      : t('no_run')}
                    {job.state.consecutiveFailures > 0 &&
                      ` · ${t('failures', { count: job.state.consecutiveFailures })}`}
                  </p>
                  {status === 'paused' &&
                    job.state.leaseUntil > jobs.dataUpdatedAt && (
                      <p className="text-sm">{t('still_running')}</p>
                    )}
                  {refusal && (
                    <p className="text-sm" id={`${job.id}-refusal`}>
                      {t(refusal)}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={STATUS_BADGES[status]}>
                    {t(`status_${status}`)}
                  </Badge>
                  {action && (
                    <Button
                      aria-describedby={
                        refusal ? `${job.id}-refusal` : undefined
                      }
                      aria-label={t(`${action}_job`, { job: job.id })}
                      // Only a list that is known to be current offers a change.
                      disabled={
                        refusal !== null ||
                        change.isPending ||
                        jobs.isFetching ||
                        jobs.isPaused ||
                        jobs.isError
                      }
                      onClick={() =>
                        ask({ action, id: job.id, paused: status === 'paused' })
                      }
                      size="sm"
                      variant={action === 'pause' ? 'outline' : 'default'}
                    >
                      {t(action)}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )
      )}

      <Dialog
        onOpenChange={(open) => {
          if (!open && !change.isPending) setAsking(false);
        }}
        open={asking}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t(pausing ? 'confirm_pause_title' : 'confirm_title')}
            </DialogTitle>
            <DialogDescription>
              {pausing
                ? t('confirm_pause_description', confirmJob)
                : t(
                    confirming?.paused
                      ? 'confirm_resume_paused'
                      : 'confirm_description',
                    confirmJob
                  )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              disabled={change.isPending}
              onClick={() => setAsking(false)}
              variant="outline"
            >
              {t('cancel')}
            </Button>
            <Button
              disabled={change.isPending}
              onClick={() => {
                if (confirming) change.mutate(confirming);
              }}
            >
              {t(pausing ? 'pause' : 'resume')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
