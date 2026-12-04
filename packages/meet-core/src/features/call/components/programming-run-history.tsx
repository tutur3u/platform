'use client';
import { useQuery } from '@tanstack/react-query';
import { History } from '@tuturuuu/icons';
import type { PlaygroundExecutionResult } from '@tuturuuu/types/primitives/playgrounds';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { LoadingRegion, Skeleton, SkeletonLine } from '@tuturuuu/ui/skeleton';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';

export type CoprogrammingRun = { runId: string; startedAt: number };

/** The room's recent runs; picking one reads its result on demand. */
export function ProgrammingRunHistory({
  runs,
  read,
}: {
  runs: CoprogrammingRun[];
  read: (runId: string) => Promise<PlaygroundExecutionResult>;
}) {
  const t = useTranslations('meet.coprogramming');
  const format = useFormatter();
  const [picked, setPicked] = useState<string | null>(null);
  const result = useQuery({
    queryKey: ['meet-programming-run-history', picked],
    queryFn: () => read(picked!),
    enabled: !!picked,
    retry: false,
    staleTime: 30_000,
  });
  return (
    <Popover onOpenChange={(open) => !open && setPicked(null)}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-8"
          aria-label={t('run_history')}
        >
          <History className="size-4" />
          <span className="hidden @lg:inline">{t('run_history')}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-2">
        {runs.length === 0 ? (
          <p className="p-2 text-muted-foreground text-sm">
            {t('run_history_empty')}
          </p>
        ) : picked ? (
          <div className="space-y-2 p-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-7"
              onClick={() => setPicked(null)}
            >
              {t('run_history_back')}
            </Button>
            {result.isPending ? (
              <LoadingRegion srLabel={t('loading')}>
                <div className="space-y-2">
                  <SkeletonLine size="xs" barClassName="w-20" />
                  <Skeleton className="h-24" />
                </div>
              </LoadingRegion>
            ) : result.isError ? (
              <p role="alert" className="text-destructive text-sm">
                {t('run_history_failed')}
              </p>
            ) : (
              <>
                <p className="text-muted-foreground text-xs">
                  {result.data.exitCode === null
                    ? result.data.status
                    : t('exit_code', { code: result.data.exitCode })}
                </p>
                <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 font-mono text-xs">
                  {result.data.output || t('output_empty')}
                </pre>
              </>
            )}
          </div>
        ) : (
          <ul className="max-h-64 overflow-y-auto">
            {runs.map((run, index) => (
              <li key={run.runId}>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-between"
                  onClick={() => setPicked(run.runId)}
                >
                  <span>
                    {t('run_number', { number: runs.length - index })}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {format.dateTime(new Date(run.startedAt), {
                      timeStyle: 'medium',
                    })}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
