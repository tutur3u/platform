import { Segmented } from '@tuturuuu/roadmap-core/components/ds/segmented.tsx';
import {
  fill,
  formatDuration,
  formatNumber,
} from '@tuturuuu/roadmap-core/components/insights/format.ts';
import type { Lang } from '@tuturuuu/roadmap-core/components/shared.tsx';
import { APP_NAMES } from '@tuturuuu/roadmap-core/live/host-probe.ts';
import en from '@tuturuuu/roadmap-core/messages/en.json';
import vi from '@tuturuuu/roadmap-core/messages/vi.json';
import { BUILD_STACK_LIVE } from '@tuturuuu/roadmap-core/build-tech-stack.ts';
import {
  type AppTechStack,
  assessAppStack,
  selectStackObservation,
  type StackObservation,
  summarizeAssessedStack,
  TARGET_TECH_STACK,
} from '@tuturuuu/roadmap-core/tech-stack.ts';
import { Badge } from '@tuturuuu/ui/badge';
import { Card, CardContent } from '@tuturuuu/ui/card';
import { Progress } from '@tuturuuu/ui/progress';
import { useState } from 'react';
import { PulseTechStackRow, stackLine } from './pulse-tech-stack-row';

const ORDER: Record<AppTechStack['status'], number> = {
  cutOver: 0,
  candidate: 1,
  held: 2,
  paused: 3,
  outside: 4,
};

type Show = 'migrating' | 'outside' | 'all';
const OUTSIDE = new Set<AppTechStack['status']>(['paused', 'outside']);

/**
 * How far the move to TanStack Start on Cloudflare has come: checked-in config
 * alongside live `/api/build-info` verification, highlighting disagreements and
 * commits lagging main by more than 24 hours.
 */
export function PulseTechStack({
  apps,
  lang,
  buildStack = BUILD_STACK_LIVE,
  runtimeStack = null,
  now,
}: {
  apps: readonly AppTechStack[];
  lang: Lang;
  buildStack?: StackObservation | null;
  runtimeStack?: StackObservation | null;
  now?: number;
}) {
  const t = lang === 'en' ? en : vi;
  const copy = t.techStack;
  const clock = now ?? Date.now();
  const observationState = selectStackObservation(
    buildStack,
    runtimeStack,
    clock
  );
  const assessed = apps.map((app) => assessAppStack(app, observationState));
  const migratingRows = assessed.filter((row) => Boolean(row.app.targetUrl));
  const total = migratingRows.length;
  const cutOver = migratingRows.filter(
    (row) => row.app.status === 'cutOver'
  ).length;
  const summary = summarizeAssessedStack(migratingRows);
  const progress = copy.progress
    .replace('{done}', String(cutOver))
    .replace('{total}', String(total));
  const [show, setShow] = useState<Show>('migrating');
  const shown = assessed.filter((row) =>
    show === 'all' ? true : OUTSIDE.has(row.app.status) === (show === 'outside')
  );
  const sorted = [...shown].sort(
    (a, b) =>
      ORDER[a.app.status] - ORDER[b.app.status] ||
      (APP_NAMES[a.app.id] ?? a.app.id).localeCompare(
        APP_NAMES[b.app.id] ?? b.app.id
      )
  );
  const n = (value: number) => formatNumber(value, lang);

  return (
    <section
      className="grid gap-4"
      aria-labelledby="pulse-tech-stack-title"
      id="tech-stack"
    >
      <header className="grid gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="pulse-tech-stack-title"
            className="font-semibold text-xl tracking-tight"
          >
            {copy.title}
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {observationState.kind === 'fresh' &&
              observationState.observation.checkedAt && (
                <>
                  <Badge variant="success" size="sm">
                    {copy.liveVerified}
                  </Badge>
                  <time
                    className="text-muted-foreground"
                    dateTime={observationState.observation.checkedAt}
                    title={observationState.observation.checkedAt}
                  >
                    {fill(copy.lastVerified, {
                      age: formatDuration(observationState.ageMs, t, lang),
                    })}
                  </time>
                </>
              )}
            {observationState.kind === 'stale' &&
              observationState.observation.checkedAt && (
                <>
                  <Badge variant="warning" size="sm">
                    {copy.observationStale}
                  </Badge>
                  <time
                    className="text-muted-foreground"
                    dateTime={observationState.observation.checkedAt}
                    title={observationState.observation.checkedAt}
                  >
                    {fill(copy.lastVerified, {
                      age: formatDuration(observationState.ageMs, t, lang),
                    })}
                  </time>
                </>
              )}
            {observationState.kind === 'unverified' && (
              <Badge variant="secondary" size="sm">
                {copy.notVerified}
              </Badge>
            )}
          </div>
        </div>
        <p className="text-muted-foreground text-sm">{copy.source}</p>
      </header>
      {total > 0 && (
        <Card>
          <CardContent className="grid gap-3 p-4 sm:p-5">
            <p className="font-medium">{progress}</p>
            <p className="text-muted-foreground text-sm">
              {copy.target}: {stackLine(copy, TARGET_TECH_STACK)}
            </p>
            <Progress
              aria-label={progress}
              aria-valuenow={cutOver}
              value={cutOver}
              max={total}
              className="h-2.5"
              indicatorStyle={{
                transform: `translateX(-${100 - (cutOver * 100) / total}%)`,
              }}
            />
            {observationState.kind === 'fresh' && (
              <div className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
                <span>
                  {fill(copy.summaryLive, {
                    verified: n(summary.liveVerified),
                    workers: n(summary.workers),
                    unreachable: n(summary.unreachable),
                  })}
                </span>
                {summary.vercel > 0 && (
                  <Badge variant="warning" size="sm">
                    {fill(copy.summaryVercel, {
                      count: n(summary.vercel),
                    })}
                  </Badge>
                )}
                {summary.disagreements > 0 && (
                  <Badge variant="destructive" size="sm">
                    {fill(copy.summaryDisagreements, {
                      count: n(summary.disagreements),
                    })}
                  </Badge>
                )}
                {summary.laggingOver24h > 0 && (
                  <Badge variant="warning" size="sm">
                    {fill(copy.summaryLagging, {
                      count: n(summary.laggingOver24h),
                    })}
                  </Badge>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}
      {apps.length > 0 && (
        <Segmented
          label={copy.filterLabel}
          value={show}
          onChange={setShow}
          options={[
            { value: 'migrating', label: copy.filterMigrating },
            { value: 'outside', label: copy.status.outside },
            { value: 'all', label: copy.filterAll },
          ]}
        />
      )}
      {apps.length > 0 ? (
        <Card>
          <ul className="divide-y">
            {sorted.map((row) => (
              <PulseTechStackRow key={row.app.id} row={row} t={t} lang={lang} />
            ))}
          </ul>
        </Card>
      ) : (
        <p>{copy.unavailable}</p>
      )}
    </section>
  );
}
