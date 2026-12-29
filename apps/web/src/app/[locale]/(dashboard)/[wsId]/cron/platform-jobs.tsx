'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import {
  listPlatformJobs,
  PLATFORM_JOB_FAILURE_STOP,
  PLATFORM_JOBS_ON_HOLD,
  type PlatformJob,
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

const STATUS_BADGES = {
  stopped: 'error',
  failed: 'error',
  held: 'warning',
  degraded: 'warning',
  ok: 'success',
  waiting: 'outline',
  off: 'outline',
} as const;
type Status = keyof typeof STATUS_BADGES;
const STATUS_ORDER = Object.keys(STATUS_BADGES) as Status[];

function statusOf({ enabled, state }: PlatformJob): Status {
  if (!enabled) return 'off';
  if (state.stopped)
    return state.stopReason === PLATFORM_JOB_FAILURE_STOP ? 'stopped' : 'held';
  // Resuming clears the count but keeps the last outcome.
  if (state.consecutiveFailures > 0) return 'failed';
  if (state.lastOutcome === 'ok' || state.lastOutcome === 'degraded')
    return state.lastOutcome;
  return 'waiting';
}

const needsCode = (error: Error | null) =>
  error instanceof InternalApiError && error.message === 'mfa_required';

function resumeErrorKey(error: Error) {
  if (needsCode(error)) return 'code_needed';
  const status = error instanceof InternalApiError ? error.status : 0;
  if (status === 401) return 'signed_out';
  if (status === 403) return 'not_allowed';
  if (status === 404 || status === 409) return 'not_changed';
  if (status === 429) return 'too_many';
  // The answer was lost or refused behind Web: the job may have resumed.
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
  const [confirming, setConfirming] = useState<string | null>(null);
  const jobs = useQuery({
    queryKey: QUERY_KEY,
    queryFn: ({ signal }) => listPlatformJobs({ signal }),
    retry: false,
  });
  const resume = useMutation({
    mutationFn: (id: string) => resumePlatformJob(id),
    // Without a connection it fails at once and is never sent later.
    networkMode: 'always',
    retry: false,
    // After any answer, also a lost one, the list shows what is true now.
    onSettled: () => {
      setConfirming(null);
      void cache.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });
  const ask = (id: string) => {
    resume.reset();
    setConfirming(id);
  };
  const time = (value: string) =>
    format.dateTime(new Date(value), {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  const rows = (jobs.data ?? [])
    .map((job) => ({
      job,
      onHold: PLATFORM_JOBS_ON_HOLD.includes(job.id),
      status: statusOf(job),
    }))
    .sort(
      (a, b) =>
        STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
        a.job.id.localeCompare(b.job.id)
    );
  const verifying = needsCode(resume.error) || needsCode(jobs.error);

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
          disabled={jobs.isFetching || resume.isPending}
          onClick={() => void jobs.refetch()}
          size="sm"
          variant="outline"
        >
          {t('refresh')}
        </Button>
      </div>

      {resume.isSuccess && (
        <p role="status" className="text-sm">
          {t('resumed', { job: resume.variables })}
        </p>
      )}
      {resume.isError && (
        <p role="alert" className="text-destructive text-sm">
          {t(resumeErrorKey(resume.error))}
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
              if (needsCode(resume.error) && resume.variables)
                ask(resume.variables);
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
            {rows.map(({ job, onHold, status }) => (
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
                  {onHold && status === 'stopped' && (
                    <p className="text-sm" id={`${job.id}-hold`}>
                      {t('on_hold')}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={STATUS_BADGES[status]}>
                    {t(`status_${status}`)}
                  </Badge>
                  {status === 'stopped' && (
                    <Button
                      aria-describedby={onHold ? `${job.id}-hold` : undefined}
                      aria-label={t('resume_job', { job: job.id })}
                      // Only a current list offers a resume.
                      disabled={
                        onHold ||
                        resume.isPending ||
                        jobs.isFetching ||
                        jobs.isError
                      }
                      onClick={() => ask(job.id)}
                      size="sm"
                    >
                      {t('resume')}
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
          if (!open && !resume.isPending) setConfirming(null);
        }}
        open={confirming !== null}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('confirm_title')}</DialogTitle>
            <DialogDescription>
              {t('confirm_description', { job: confirming ?? '' })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              disabled={resume.isPending}
              onClick={() => setConfirming(null)}
              variant="outline"
            >
              {t('cancel')}
            </Button>
            <Button
              disabled={resume.isPending}
              onClick={() => {
                if (confirming) resume.mutate(confirming);
              }}
            >
              {t('resume')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
