import { useQuery } from '@tanstack/react-query';
import { Pause, Play } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useEffect, useState } from 'react';
import type { RelationshipFrame } from '../../data/relationship-history';
import { relationshipQuery } from '../data-api';
import { useI18n } from '../i18n';

function asLocal(value: number) {
  const date = new Date(value);
  return new Date(value - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function useRelationshipFrame(filter?: { record?: string; collection?: string }) {
  const [present] = useState(Date.now);
  const [at, setAt] = useState<number>();
  const [since, setSince] = useState<number>();
  const query = useQuery(relationshipQuery(at ?? present, since, filter));
  return { query, present, at, since, setAt, setSince };
}

export function RelationshipTimeline({ history, compact, paused }: { paused?: boolean; history: ReturnType<typeof useRelationshipFrame>; compact?: boolean }) {
  const { t, language, errorMessage } = useI18n();
  const { query, present, at, since, setAt, setSince } = history;
  const [playing, setPlaying] = useState(false);
  const minimum = Math.min(query.data?.start ?? present, present);
  const value = at ?? present;
  const span = Math.max(1, present - minimum);
  useEffect(() => {
    if (!playing || paused) return;
    const timer = setInterval(() => {
      const next = Math.min(present, value + Math.max(1, Math.round(span / 14)));
      setAt(next);
      if (next >= present) setPlaying(false);
    }, 650);
    return () => clearInterval(timer);
  }, [playing, paused, present, setAt, span, value]);

  const changes = query.data?.edges ?? [];
  const active = changes.filter((edge) => edge.state !== 'removed').length;
  const added = changes.filter((edge) => edge.state === 'added').length;
  const removed = changes.filter((edge) => edge.state === 'removed').length;
  const time = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(value);
  const sizes = compact ? 'max-w-full' : 'w-full';
  return (
    <section className={`space-y-2 rounded-lg border bg-card px-3 py-2 ${sizes}`} aria-label={t('history.relationships')}>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="icon" className="size-8" disabled={span < 2} title={t(playing ? 'history.pause' : 'history.play')} aria-label={t(playing ? 'history.pause' : 'history.play')}
          onClick={() => { if (!playing && value === present) setAt(minimum); setPlaying(!playing); }}>
          {playing ? <Pause /> : <Play />}
        </Button>
        <input type="range" className="min-w-20 flex-1 accent-primary" min={minimum} max={present} step={Math.max(1, Math.round(span / 150))}
          value={Math.max(minimum, value)} aria-label={t('history.relationships')} aria-valuetext={time}
          onChange={(event) => { setPlaying(false); setAt(Number(event.target.value)); }} />
        <Badge variant="outline">{t('history.linksAt', { n: active })}</Badge>
        {since !== undefined && <>
          <Badge variant="success">{t('history.added', { n: added })}</Badge>
          <Badge variant="error">{t('history.removed', { n: removed })}</Badge>
        </>}
        <Button size="sm" variant="ghost" onClick={() => { setPlaying(false); setAt(undefined); setSince(undefined); }}>{t('history.today')}</Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <label className="text-muted-foreground text-xs">
          {t('data.asOf')}
          <Input className="h-7" type="datetime-local" value={asLocal(value)} onChange={(event) => {
            const next = Date.parse(event.target.value);
            if (Number.isFinite(next)) { setPlaying(false); setAt(Math.max(minimum, Math.min(next, present))); }
          }} />
        </label>
        <label className="text-muted-foreground text-xs">
          {t('history.compareFrom')}
          <Input className="h-7" type="datetime-local" value={since === undefined ? '' : asLocal(since)}
            onChange={(event) => {
              const next = Date.parse(event.target.value);
              setSince(Number.isFinite(next) ? Math.min(next, value) : undefined);
              if (at === undefined && Number.isFinite(next)) setAt(present);
            }} />
        </label>
      </div>
      {compact && <TimelineList frame={query.data} />}
      {query.error && <p role="alert" className="text-destructive text-xs">{errorMessage(query.error)}</p>}
    </section>
  );
}

function TimelineList({ frame }: { frame?: RelationshipFrame }) {
  const { t } = useI18n();
  if (!frame) return null;
  const names = new Map(frame.graph.nodes.map((node) => [node.id, node.title]));
  return <ul className="max-h-32 space-y-1 overflow-auto text-sm">
    {frame.edges.slice(0, 200).map((edge) => (
      <li key={JSON.stringify([edge.source, edge.target, edge.field, edge.label])} className="flex flex-wrap gap-1">
        {edge.state && <Badge variant={edge.state === 'added' ? 'success' : 'error'}>{t(`history.${edge.state}Link`)}</Badge>}
        <span>{names.get(edge.source)} → {names.get(edge.target)}</span>
      </li>
    ))}
  </ul>;
}

export function RecordRelationshipTimeline({ record }: { record: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-muted-foreground text-xs">{t('history.relationships')}</summary>
    {open && <RecordTimeline record={record} />}
  </details>;
}

function RecordTimeline({ record }: { record: string }) {
  const history = useRelationshipFrame({ record });
  return <RelationshipTimeline history={history} compact />;
}
