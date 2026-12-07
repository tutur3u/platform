'use client';

import { InternalApiError } from '@tuturuuu/internal-api';
import { Lock, Play, Search } from '@tuturuuu/icons';
import type { LiveParleyScenario } from '@tuturuuu/realtime/meet';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import {
  FadeIn,
  LoadingRegion,
  Skeleton,
  SkeletonList,
} from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ToolAction } from '../../tool-ui';
import { ActivityEmpty } from '../activity-kit';
import { ParleyRoles } from './parley-roles';
import { useParleyScenarios } from './use-parley-scenarios';
import { presentableScenario } from './use-scenario-card';

/**
 * A refused list: without Parley access (403) the person cannot present at
 * all, while a lapsed session (401) or an outage may load on retry.
 */
function loadErrorKey(error: unknown) {
  return error instanceof InternalApiError && error.status === 403
    ? 'scenarios_unavailable'
    : 'load_failed';
}

/**
 * A host searches the published scenarios and presents one to the room. The
 * meeting's host may also lock one as the session's scenario, which presents
 * the server's immutable card.
 */
export function ScenarioPicker({
  meetingId,
  enabled,
  onPresent,
  lock,
}: {
  meetingId: string;
  enabled: boolean;
  onPresent: (scenario: LiveParleyScenario) => void;
  lock?: {
    pending: boolean;
    error: string | null;
    onLock: (scenarioId: string) => void;
  };
}) {
  const t = useTranslations('meet.call.live_activities.parley');
  const query = useParleyScenarios(meetingId, enabled);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (query.isPending)
    return (
      // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
      <LoadingRegion srLabel={t('loading_scenarios')} className="space-y-3">
        <Skeleton className="h-9 w-full" />
        <SkeletonList
          rows={3}
          withAvatar={false}
          // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
          className="gap-1.5"
          // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
          rowClassName="rounded-2xl border px-4"
        />
      </LoadingRegion>
    );
  if (query.isError) {
    const key = loadErrorKey(query.error);
    return (
      <div className="space-y-2">
        <ActivityEmpty>{t(key)}</ActivityEmpty>
        {key === 'load_failed' && (
          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={() => void query.refetch()}
          >
            {t('retry')}
          </Button>
        )}
      </div>
    );
  }
  const scenarios = query.data.scenarios;
  if (!scenarios.length)
    return <ActivityEmpty>{t('no_scenarios')}</ActivityEmpty>;
  const needle = search.trim().toLowerCase();
  const shown = needle
    ? scenarios.filter((scenario) =>
        `${scenario.title} ${scenario.category ?? ''}`
          .toLowerCase()
          .includes(needle)
      )
    : scenarios;
  const selected = scenarios.find(({ id }) => id === selectedId) ?? null;
  return (
    // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
    <FadeIn className="space-y-3">
      <div className="relative">
        <Search className="-translate-y-1/2 absolute top-1/2 left-3 size-4 text-muted-foreground" />
        <Input
          value={search}
          maxLength={120}
          // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
          className="pl-9"
          aria-label={t('search')}
          placeholder={t('search_placeholder')}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {shown.length ? (
        <ul className="grid max-h-64 gap-1.5 overflow-y-auto">
          {shown.map((scenario) => (
            <li key={scenario.id}>
              <Button
                type="button"
                variant="outline"
                aria-pressed={scenario.id === selectedId}
                className={cn(
                  // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                  'h-auto min-h-11 w-full flex-col items-start gap-0.5 whitespace-normal rounded-2xl px-4 py-2 text-left',
                  // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                  scenario.id === selectedId && 'border-primary bg-primary/5'
                )}
                onClick={() => setSelectedId(scenario.id)}
              >
                <span className="font-semibold text-sm">{scenario.title}</span>
                {scenario.category && (
                  <span className="text-muted-foreground text-xs">
                    {scenario.category}
                  </span>
                )}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <ActivityEmpty>{t('no_matches')}</ActivityEmpty>
      )}
      {selected && (
        <div className="space-y-3 rounded-2xl border bg-card p-3">
          {selected.briefing && (
            <p className="max-h-40 overflow-y-auto whitespace-pre-wrap text-sm">
              {selected.briefing}
            </p>
          )}
          <ParleyRoles roles={selected.roles} claims={[]} />
          <div className="flex flex-wrap gap-2">
            <ToolAction
              icon={Play}
              label={t('present')}
              variant={lock ? 'outline' : 'default'}
              disabled={lock?.pending}
              onClick={() => onPresent(presentableScenario(selected))}
            />
            {lock && (
              <ToolAction
                icon={Lock}
                label={t('lock_and_present')}
                variant="default"
                busy={lock.pending}
                onClick={() => lock.onLock(selected.id)}
              />
            )}
          </div>
          {lock?.error && (
            <p role="alert" className="text-destructive text-sm">
              {lock.error}
            </p>
          )}
        </div>
      )}
    </FadeIn>
  );
}
