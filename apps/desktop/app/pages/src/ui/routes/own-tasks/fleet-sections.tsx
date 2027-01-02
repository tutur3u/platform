import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { cn } from '@tuturuuu/utils/format';
import { useState } from 'react';
import type { FleetEntry, ThreadState } from '../../../../../src/shared/places/fleet';
import { useI18n } from '../../i18n';

function When({ at }: { at: number }) {
  const { language } = useI18n();
  const date = new Date(at);
  return <time dateTime={date.toISOString()}>{date.toLocaleString(language)}</time>;
}

const PAGE = 40;
export function Threads({ rows, filter, search, setSearch }: {
  rows: FleetEntry<'fleetThread'>[];
  filter: ThreadState | null;
  search: string;
  setSearch(value: string): void;
}) {
  const { t, language } = useI18n();
  const [limit, setLimit] = useState(PAGE);
  const term = search.trim().toLocaleLowerCase(language);
  const matches = rows.filter(({ fields: { title, project, machine, state } }) =>
    (!filter || state === filter) && [title, project, machine].some(
      word => word?.toLocaleLowerCase(language).includes(term)
    )
  ).sort((a, b) => b.fields.updated - a.fields.updated);
  return (
    <div className="space-y-3">
      <Input type="search" value={search} aria-label={t('fleet.activity.search')}
        placeholder={t('fleet.activity.search')} onChange={event => {
          setSearch(event.target.value);
          setLimit(PAGE);
        }} />
      {matches.length === 0 ? (
        <p role="status" className="text-sm">{t('fleet.activity.noThreads')}</p>
      ) : (
        <ul className="divide-y rounded-lg border text-sm">
          {matches.slice(0, limit).map(({ id, fields }) => (
            <li key={id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 p-3">
              <div className="min-w-40 flex-1 wrap-anywhere">
                <p className="font-medium">{fields.title}</p>
                <p className="text-muted-foreground text-xs">
                  {[fields.project, fields.machine || t('fleet.activity.noMachine')].filter(Boolean).join(' · ')}
                </p>
              </div>
              <span className={cn('text-xs', fields.state === 'failed' && 'text-destructive')}>
                {t(`fleet.activity.${fields.state}`)}
                {fields.resolution && ` · ${t(`fleet.activity.${fields.resolution}`)}`}
              </span>
              <span className="text-muted-foreground text-xs"><When at={fields.updated} /></span>
            </li>
          ))}
        </ul>
      )}
      {matches.length > limit && (
        <Button variant="outline" onClick={() => setLimit(limit + PAGE)}>
          {t('fleet.more', { n: matches.length - limit })}
        </Button>
      )}
    </div>
  );
}

const ORDER = { urgent: 0, high: 1, normal: 2, fyi: 3 };
export function Questions({ rows }: { rows: FleetEntry<'fleetQuestion'>[] }) {
  const { t } = useI18n();
  if (!rows.length) return <p role="status" className="text-sm">{t('fleet.activity.noQuestions')}</p>;
  const ordered = [...rows].sort(({ fields: a }, { fields: b }) =>
    Number(!!a.action) - Number(!!b.action) || ORDER[a.urgency] - ORDER[b.urgency] ||
    (a.deadline ?? Infinity) - (b.deadline ?? Infinity) || b.created - a.created
  );
  return (
    <div className="space-y-2">
      <p className="text-muted-foreground text-xs">{t('fleet.activity.readOnly')}</p>
      <ul className="divide-y rounded-lg border text-sm">
        {ordered.map(({ id, fields: q }) => (
          <li key={id} className="space-y-1 p-3 wrap-anywhere">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="min-w-40 flex-1 font-medium">{q.title}</span>
              <span className={cn('text-xs', q.urgency === 'urgent' && !q.action && 'text-destructive')}>
                {t(`fleet.activity.${q.urgency}`)}
              </span>
            </div>
            <p className="text-muted-foreground text-xs">
              {q.thread && `${q.thread} · `}<When at={q.created} />
              {q.deadline !== null && <> · {t('fleet.activity.due')} <When at={q.deadline} /></>}
            </p>
            <p className="text-xs">
              {q.action && q.answered !== null && q.revision !== null ? <>
                {t(`fleet.activity.${q.action}`)} · {t('fleet.activity.revision', { n: q.revision })} · <When at={q.answered} />
                {' · '}{t(q.pickedUp ? 'fleet.activity.pickedUp' : 'fleet.activity.sent')}
              </> : t('fleet.activity.awaiting')}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Machines({ rows }: { rows: FleetEntry<'fleetMachine'>[] }) {
  const { t } = useI18n();
  if (!rows.length) return <p className="text-sm">{t('fleet.activity.noMachines')}</p>;
  return (
    <ul className="divide-y rounded-lg border text-sm">
      {rows.map(({ id, fields: machine }) => (
        <li key={id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 p-3">
          <span className="min-w-24 flex-1 font-medium wrap-anywhere">{machine.name}</span>
          <span>{t(`fleet.activity.${machine.state}`)}</span>
          <span className="text-muted-foreground text-xs">
            {machine.coverage ? t(`fleet.activity.coverage.${machine.coverage}`) : t('fleet.activity.coverage.unknown')}
            {machine.seen !== null && <> · <When at={machine.seen} /></>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Releases({ release, incidents }: {
  release?: FleetEntry<'fleetRelease'>;
  incidents: FleetEntry<'fleetIncident'>[];
}) {
  const { t } = useI18n();
  if (!release) return <p className="text-sm">{t('fleet.activity.noRelease')}</p>;
  const row = release.fields;
  return (
    <div className="space-y-3 text-sm">
      <dl className="grid gap-3 rounded-lg border p-3 sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground text-xs">main</dt>
          <dd>{t(`fleet.activity.${row.main}`)} {row.head && <code>{row.head}</code>}</dd>
          {row.queued !== null && <dd>{t('fleet.activity.inQueue', { n: row.queued })}</dd>}
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">{t('fleet.activity.production')}</dt>
          <dd>{row.production ? t(`fleet.activity.${row.production}`) : t('fleet.unknown')}
            {row.deployed && <> <code>{row.deployed}</code></>}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">{t('fleet.activity.migrations')}</dt>
          <dd>{row.migrations ? t(`fleet.activity.${row.migrations}`) : t('fleet.unknown')}</dd>
          {row.pending !== null && <dd>{t('fleet.activity.pending', { n: row.pending })}</dd>}
        </div>
      </dl>
      {incidents.length === 0 ? <p>{t('fleet.activity.noIncidents')}</p> : (
        <ul className="divide-y rounded-lg border">
          {incidents.map(({ id, fields }) => (
            <li key={id} className="p-3 wrap-anywhere">
              <p className="font-medium">{fields.title}</p>
              <span className="text-muted-foreground text-xs">
                {t(`fleet.activity.severity.${fields.severity}`)} · <When at={fields.opened} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
