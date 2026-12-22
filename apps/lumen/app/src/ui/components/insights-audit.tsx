import { useDebouncedValue } from '@tanstack/react-pacer';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useState } from 'react';
import type { AuditCheckpoint, AuditEvent } from '../../audit/store';
import { api } from '../api';
import { downloadRows } from '../lib/csv-download';
import { useI18n } from '../i18n';
import { VisualJson } from './visual-json';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

export function AuditView({ start, end, onData }: { start: number; end: number; onData: (data: unknown) => void }) {
  const { t, language, errorMessage } = useI18n();
  const [text, setText] = useState('');
  const [q] = useDebouncedValue(text, { wait: 250 });
  const [actor, setActor] = useState('all');
  const [selected, setSelected] = useState<AuditEvent>();
  const [verified, setVerified] = useState<{ valid: boolean; id: number }>();
  const query = useQuery({
    queryKey: ['audit', start, end, q, actor],
    queryFn: () => api<{ events: AuditEvent[]; checkpoint: AuditCheckpoint | null }>(`/api/audit?${new URLSearchParams({
      start: String(start), end: String(end), q, ...(actor === 'all' ? {} : { actor }),
    })}`), placeholderData: (before) => before,
  });
  const dates = new Intl.DateTimeFormat(language, { dateStyle: 'short', timeStyle: 'medium' });
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-56" aria-label={t('insights.auditSearch')} placeholder={t('insights.auditSearch')} value={text} onChange={(event) => setText(event.target.value)} />
        <Select value={actor} onValueChange={setActor}>
          <SelectTrigger className="w-36" aria-label={t('insights.actor')}><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">{t('insights.allActors')}</SelectItem>
            {(['user', 'model', 'import', 'system'] as const).map((item) => <SelectItem key={item} value={item}>{t(`history.actor.${item}`)}</SelectItem>)}
          </SelectContent>
        </Select>
        <Button size="sm" variant="outline" onClick={() => void api<{ valid: boolean; id: number }>('/api/audit/verify').then(setVerified)}>
          <ShieldCheck aria-hidden="true" />{t('insights.verify')}
        </Button>
        {verified && <Badge variant={verified.valid ? 'success' : 'error'}>{t(verified.valid ? 'insights.validChain' : 'insights.brokenChain', { id: verified.id })}</Badge>}
        <Button size="sm" variant="ghost" className="ml-auto" disabled={!query.data} onClick={() => onData(query.data)}>{t('records.exportJson')}</Button>
        <Button size="sm" variant="outline" disabled={!query.data?.events.length}
          onClick={() => downloadRows('lumen-audit.csv', query.data!.events)}>{t('records.exportCsv')}</Button>
      </div>
      {query.error && <p role="alert" className="text-destructive">{errorMessage(query.error)}</p>}
      {query.data?.checkpoint && <p className="text-muted-foreground text-xs">{t('insights.checkpoint', { id: query.data.checkpoint.id })}</p>}
      {query.data?.events.length === 0 && <p className="rounded-lg border p-4 text-muted-foreground text-sm">{t('insights.noEvents')}</p>}
      <ul className="divide-y rounded-xl border bg-card">
        {query.data?.events.map((event) => (
          <li key={event.id} className="break-words p-2">
            <button type="button" className="flex w-full flex-wrap items-center gap-2 rounded-md px-1 py-1 text-left hover:bg-accent"
              aria-expanded={selected?.id === event.id} onClick={() => setSelected(selected?.id === event.id ? undefined : event)}>
              <time className="text-muted-foreground text-xs tabular-nums" dateTime={new Date(event.ts).toISOString()}>{dates.format(event.ts)}</time>
              <Badge variant="outline">{t(`history.actor.${event.actor}`)}</Badge>
              <code className="min-w-0 flex-1 break-words text-xs">{event.action}</code>
              <Badge variant={event.outcome === 'accepted' ? 'secondary' : 'warning'}>{event.outcome === 'accepted' ? t('insights.accepted') : event.outcome}</Badge>
            </button>
            {selected?.id === event.id && <VisualJson value={event} />}
          </li>
        ))}
      </ul>
    </section>
  );
}
