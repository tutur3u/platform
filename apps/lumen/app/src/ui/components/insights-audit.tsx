import { DateText } from './date-text';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useQuery } from '@tanstack/react-query';
import { Check, CircleCheck, Cog, Import, ShieldCheck, Sparkles, TriangleAlert, UserRound } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { type ReactNode, useState } from 'react';
import { savedPlansQuery } from '../chat-changes-api';
import { SavedPlanRow } from './saved-plan';
import type { AuditCheckpoint, AuditEvent } from '../../audit/store';
import { api } from '../api';
import { downloadRows } from '../lib/csv-download';
import { AUDIT_WORDS, OUTCOME_WORDS } from '../lib/audit-words';
import { settingName } from '../../preference-key';
import { useI18n } from '../i18n';
import { ExportMenu } from './setting-parts';
import { VisualJson } from './visual-json';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const ACTORS = { user: UserRound, model: Sparkles, import: Import, system: Cog };

/** `source` is where the lines come from: this project, or the changes to all projects. `days` chooses from `start` to `end`. */
export function AuditView({ start, end, valid, days, onData, source = '/api/audit' }: {
  start: number; end: number; valid: boolean; days: ReactNode; onData: (data: unknown) => void; source?: string;
}) {
  const { t, errorMessage } = useI18n();
  const [text, setText] = useState('');
  const [q] = useDebouncedValue(text, { wait: 250 });
  const [actor, setActor] = useState('all');
  const [selected, setSelected] = useState<AuditEvent>();
  const [verified, setVerified] = useState<{ valid: boolean; id: number }>();
  const query = useQuery({
    queryKey: ['audit', source, start, end, q, actor], enabled: valid,
    queryFn: () => api<{ events: AuditEvent[]; checkpoint: AuditCheckpoint | null }>(`${source}?${new URLSearchParams({
      start: String(start), end: String(end), q, ...(actor === 'all' ? {} : { actor }),
    })}`), placeholderData: (before) => before,
  });
  // A change with several steps can be taken back here too, long after and without its chat.
  const plans = useQuery({ ...savedPlansQuery, enabled: source === '/api/audit' && Boolean(query.data?.events.some(({ action }) => action === 'chat.change.saved')) });
  const saved = new Map(plans.data?.map((plan) => [plan.id, plan]));
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input type="search" className="min-w-48 flex-1" aria-label={t('insights.auditSearch')} placeholder={t('app.find')} value={text} onChange={(event) => setText(event.target.value)} />
        <Select value={actor} onValueChange={setActor}>
          <SelectTrigger className="w-36" aria-label={t('insights.actor')}><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">{t('insights.allActors')}</SelectItem>
            {(Object.keys(ACTORS) as (keyof typeof ACTORS)[]).map((item) => <SelectItem key={item} value={item}>{t(`history.actor.${item}`)}</SelectItem>)}
          </SelectContent>
        </Select>
        {days}
        <Button size="sm" variant="outline" onClick={() => void api<{ valid: boolean; id: number }>(`${source}/verify`).then(setVerified)}>
          <ShieldCheck aria-hidden="true" />{t('insights.verify')}
        </Button>
        {verified && <Badge role="status" className="h-auto max-w-full whitespace-normal text-start" variant={verified.valid ? 'success' : 'error'}>{verified.valid ? <CircleCheck aria-hidden="true" /> : <TriangleAlert aria-hidden="true" />}{t(verified.valid ? 'insights.validChain' : 'insights.brokenChain', { id: verified.id })}</Badge>}
        <div className="sm:ml-auto"><ExportMenu items={[
          { label: 'JSON', disabled: !query.data, run: () => onData(query.data) },
          { label: 'CSV', disabled: !query.data?.events.length, run: () => downloadRows('lumen-audit.csv', query.data!.events) },
        ]} /></div>
      </div>
      {!valid && <p role="alert" className="text-destructive text-sm">{t('insights.invalidRange')}</p>}
      {query.error && <p role="alert" className="text-destructive">{errorMessage(query.error)}</p>}
      {query.data?.checkpoint && <p className="text-muted-foreground text-xs">{t('insights.checkpoint', { id: query.data.checkpoint.id })}</p>}
      {query.data?.events.length === 0 && <p className="rounded-lg border p-4 text-muted-foreground text-sm">{t('insights.noEvents')}</p>}
      {Boolean(query.data?.events.length) && <ul className="divide-y rounded-xl border bg-card">
        {query.data?.events.map((event) => {
          const Actor = ACTORS[event.actor];
          const done = event.outcome === 'accepted';
          const known = AUDIT_WORDS[event.action];
          const outcome = OUTCOME_WORDS[event.outcome];
          return <li key={event.id} className="break-words p-2">
            <button type="button" className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-1 py-1 text-left hover:bg-accent"
              aria-expanded={selected?.id === event.id} onClick={() => setSelected(selected?.id === event.id ? undefined : event)}>
              <span className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:min-w-76">
                <DateText className="text-muted-foreground text-xs tabular-nums" value={event.ts} clock="seconds" />
                <Badge variant="outline"><Actor aria-hidden="true" />{t(`history.actor.${event.actor}`)}</Badge>
              </span>
              <span className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:flex-1">
                <span className="min-w-0 flex-1 wrap-anywhere">
                  {known && <span className="block text-sm">{done ? t(known) : t('audit.attempt', { action: t(known) })}</span>}
                  <code className={known ? 'block text-muted-foreground text-xs' : 'block text-xs'}>{event.action}{event.entity && event.action.endsWith('/api/preferences') && ` · ${settingName(event.entity)}`}</code>
                </span>
                <Badge variant={done ? 'secondary' : 'warning'}>{done ? <Check aria-hidden="true" /> : <TriangleAlert aria-hidden="true" />}{outcome ? t(outcome) : event.outcome}</Badge>
              </span>
            </button>
            {done && event.action === 'chat.change.saved' && saved.get(event.entity ?? '') && <SavedPlanRow plan={saved.get(event.entity!)!} />}
            {selected?.id === event.id && <VisualJson value={event} />}
          </li>;
        })}
      </ul>}
    </section>
  );
}
