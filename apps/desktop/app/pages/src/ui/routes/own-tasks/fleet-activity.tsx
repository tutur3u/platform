import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useState } from 'react';
import type { FleetEntry, FleetRows, ThreadState } from '../../../../../src/shared/places/fleet';
import { Loading } from '../../components/loading';
import { useI18n } from '../../i18n';
import { activityKey, ask } from './calls';
import { Machines, Questions, Releases, Threads } from './fleet-sections';

const STATES = ['running', 'waiting', 'queued', 'failed', 'idle'] as const;
const PANES = ['threads', 'questions', 'machines', 'release'] as const;
type Pane = typeof PANES[number];

/** Match the two-minute snapshot window used by Mastermind, on the website's clock. */
function outdated(summary: FleetRows['fleetSummary'], readAt: number) {
  const { checkedAt, receivedAt, generatedAt } = summary;
  const elapsed = Date.now() - readAt;
  return summary.state === 'offline' || elapsed < 0 ||
    generatedAt > checkedAt + 120_000 || receivedAt > checkedAt + 120_000 ||
    checkedAt + elapsed - generatedAt > 120_000;
}

export function FleetActivity({ place, stale }: { place: string; stale: boolean }) {
  const { t } = useI18n();
  const request = useQuery({
    queryKey: activityKey(place),
    queryFn: () => ask<FleetEntry[]>(place, 'fleetActivity'),
    gcTime: 0, staleTime: Infinity, retry: false, networkMode: 'always',
    refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  if (stale) return <p role="status" className="text-sm">{t('fleet.activity.unavailable')}</p>;
  if (request.isPending) return <Loading srLabel={t('ownHome.loading')} />;
  const first = request.data?.[0];
  if (request.isError || !request.data || first?.kind !== 'fleetSummary') {
    const denied = !request.isError && first?.kind === 'fleetUnavailable' &&
      first.fields.reason === 'access';
    return (
      <p role="status" className="rounded-md border border-dashed p-5 text-sm">
        {t(denied ? 'fleet.activity.access' : 'fleet.activity.unavailable')}
      </p>
    );
  }
  return (
    <div aria-busy={request.isFetching}>
      <Snapshot summary={first.fields} rows={request.data} readAt={request.dataUpdatedAt} />
    </div>
  );
}

function Snapshot({ summary, rows, readAt }: {
  summary: FleetRows['fleetSummary'];
  rows: FleetEntry[];
  readAt: number;
}) {
  const { language, t } = useI18n();
  const questions = rows.filter(row => row.kind === 'fleetQuestion');
  const threads = rows.filter(row => row.kind === 'fleetThread');
  const machines = rows.filter(row => row.kind === 'fleetMachine');
  const incidents = rows.filter(row => row.kind === 'fleetIncident');
  const release = rows.find(row => row.kind === 'fleetRelease');
  const pending = questions.filter(row => !row.fields.action).length;
  const [pane, show] = useState<Pane>(pending ? 'questions' : 'threads');
  const [filter, choose] = useState<ThreadState | null>(null);
  const [search, setSearch] = useState('');
  const reported = STATES.reduce((sum, key) => sum + summary[key], 0);
  const incomplete = machines.some(row => row.fields.coverage !== 'complete') ||
    (threads.length > 0 && machines.length === 0) ||
    threads.some(row => !row.fields.machine) || threads.length !== reported;
  return (
    <section className="space-y-3" aria-label={t('fleet.activity.title')}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="font-medium wrap-anywhere">
          {summary.name} · {t(`fleet.activity.${summary.state}`)}
        </span>
        {outdated(summary, readAt) && (
          <span role="status" className="font-medium text-destructive">{t('fleet.activity.stale')}</span>
        )}
        <span className="ml-auto text-muted-foreground text-xs"
          title={t('fleet.activity.received', { when: new Date(summary.receivedAt).toLocaleString(language) })}>
          {t('fleet.activity.snapshot', { when: new Date(summary.generatedAt).toLocaleString(language) })}
        </span>
      </div>
      <div role="group" aria-label={t('fleet.activity.states')} className="flex flex-wrap gap-1 rounded-lg border p-1">
        {STATES.map(state => {
          const active = pane === 'threads' && filter === state;
          return (
            <Button key={state} size="sm" aria-pressed={active} variant={active ? 'secondary' : 'ghost'}
              className="h-auto min-w-22 flex-1"
              onClick={() => { show('threads'); choose(active ? null : state); setSearch(''); }}
            >
              <span className="flex flex-col py-1">
                <span className={cn('text-lg tabular-nums',
                  state === 'failed' && summary.failed > 0 && 'text-destructive')}>
                  {summary[state]}
                </span>
                <span className="text-xs">{t(`fleet.activity.${state}`)}</span>
              </span>
            </Button>
          );
        })}
      </div>
      {incomplete && (
        <p className="text-muted-foreground text-xs">{t('fleet.activity.partial', { n: threads.length })}</p>
      )}
      <div className="flex flex-wrap gap-1" role="group" aria-label={t('fleet.activity.sections')}>
        {PANES.map(name => {
          const count = name === 'questions' ? pending : name === 'release' ? incidents.length : 0;
          return (
            <Button key={name} size="sm" aria-pressed={pane === name}
              variant={pane === name ? 'secondary' : 'ghost'}
              onClick={() => { show(name); choose(null); setSearch(''); }}>
              {t(`fleet.activity.${name}`)}
              {count > 0 && <span className="rounded bg-primary px-1.5 text-primary-foreground tabular-nums">
                {count}
              </span>}
            </Button>
          );
        })}
      </div>
      {pane === 'threads' && <Threads rows={threads} {...{ filter, search, setSearch }} />}
      {pane === 'questions' && <Questions rows={questions} />}
      {pane === 'machines' && <Machines rows={machines} />}
      {pane === 'release' && <Releases {...{ release, incidents }} />}
    </section>
  );
}
