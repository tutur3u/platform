import { DateText } from './date-text';
import { dateLocale } from '../lib/dates';
import {
  BookOpen, Brain, CircleAlert, FilePlus2, FileWarning, FileX2, FolderInput, FolderMinus, Lightbulb, Link2, MessageSquarePlus, RefreshCw, SkipForward, Sparkles, Unlink, UserRound,
} from '@tuturuuu/icons/lucide';
import { Link } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { isModelStep, timelineRows } from '../../mind/model-steps';
import { MAILS_NOW, type MindEvent, MOVED } from '../../mind/types';
import { ApiError } from '../api';
import { useI18n } from '../i18n';
import { SOURCE } from '../lib/explorer-query';
import { groupBy } from '../lib/older-browsers';
import { useModelName } from '../model-choice-api';
import { usd } from '../model-catalog-api';
import { LinksMade } from './links-made';
import { RecordLink } from './record-link';

const ICONS = {
  added: FilePlus2, updated: RefreshCw, cut: FileWarning, missing: FileX2, skipped: SkipForward, failed: CircleAlert, linked: Link2, unlinked: Unlink,
  captured: MessageSquarePlus, source: FolderInput, removed: FolderMinus, profile: UserRound, understood: Brain, suggested: Sparkles, advised: Lightbulb, compared: BookOpen, error: CircleAlert,
} satisfies Record<MindEvent['kind'], typeof BookOpen>;

/** What Lumen did, grouped by day, with Undo next to every connection it made. */
export function MindTimeline({ events }: { events: MindEvent[] }) {
  const { t, language, errorMessage } = useI18n();
  const day = (ts: number) => new Date(ts).toDateString();
  const groups = groupBy(events, (event) => day(event.ts));
  return (
    <div className="space-y-5">
      {[...groups].map(([key, items]) => (
        <section key={key} className="space-y-1">
          <h3 className="font-medium text-muted-foreground text-xs"><DateText value={items[0]!.ts} /></h3>
          <ol className="relative">
            {timelineRows(items).map((steps) => {
              const event = steps[0]!;
              // The oldest one names the row, so it stays open while newer steps join it.
              if (isModelStep(event.kind)) return <Steps key={steps.at(-1)!.id} steps={steps} />;
              const time = <time dateTime={new Date(event.ts).toISOString()} className="mt-1 shrink-0 text-muted-foreground text-xs tabular-nums">
                {new Date(event.ts).toLocaleTimeString(dateLocale(language), { hour: '2-digit', minute: '2-digit' })}</time>;
              // More links may join the row while the run goes on.
              if (event.links) return <LinksMade key={event.links.run} event={event} links={event.links} time={time} />;
              const Icon = ICONS[event.kind];
              const why = event.kind === 'failed' || event.kind === 'skipped' || event.kind === 'error' ? event.detail : event.kind === 'cut' ? 'mind_long' : null;
              // Some name the files behind the reason, as in "data_code_key: config.py".
              const [, reason, names] = /^([a-z_]+)(?:: (.+))?$/s.exec(why ?? '') ?? [];
              const mails = event.kind === 'added' && event.detail?.startsWith(MAILS_NOW) ? event.detail.slice(MAILS_NOW.length) : null;
              return (
                <li key={event.id} className="relative flex items-start gap-3 py-2 text-sm">
                  <span className={`mt-0.5 grid size-6 shrink-0 place-content-center rounded-full bg-muted ${event.kind === 'failed' || event.kind === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}><Icon aria-hidden="true" className="size-3.5" /></span>
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                    <span>{t(event.kind === 'updated' && event.detail === MOVED ? 'event.moved' : `event.${event.kind}`, { n: event.count })}</span>
                    {event.record && <RecordLink record={event.record} />}
                    {event.other && <><span className="sr-only">{t('net.mentions')}</span><Link2 aria-hidden="true" className="size-3 text-muted-foreground" /><RecordLink record={event.other} /></>}
                    {event.source ? event.sourceId ? <Link to="/explorer/sources" search={{ source: event.sourceId }} className={`rounded-sm underline-offset-2 hover:underline ${event.kind === 'source' ? 'font-medium' : 'text-muted-foreground hover:text-foreground'}`}>
                        {event.kind === 'source' ? event.source : t('auto.from', { source: event.source })}</Link>
                      : <span className="text-muted-foreground">{t('auto.from', { source: event.source })}</span>
                      : (event.kind === 'source' || event.kind === 'removed') && event.detail && <span className="font-medium">{event.detail}</span>}
                    {event.sourceId && event.count > 1 && (event.kind === 'added' || event.kind === 'updated') &&
                      <Link to="/explorer" search={{ f: { [SOURCE]: { in: [event.sourceId] } } }} className="rounded-sm font-medium underline-offset-2 hover:underline">{t('ex.seeAll')}</Link>}
                    {reason && <span className="w-full text-muted-foreground [overflow-wrap:anywhere]">{names && `${names}: `}{errorMessage(new ApiError(reason))}</span>}
                    {mails && <span className="w-full text-muted-foreground">{t('auto.mailsNow', { n: mails })}</span>}
                  </div>
                  {time}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

/** What a step read, when, and what it cost. */
function useStepWords() {
  const { t, language } = useI18n();
  return {
    time: (ts: number) => new Date(ts).toLocaleTimeString(dateLocale(language), { hour: '2-digit', minute: '2-digit' }),
    read: ({ kind, count }: Pick<MindEvent, 'kind' | 'count'>) => {
      const key = kind === 'compared' ? 'steps.texts' : 'steps.read';
      return t(count === 1 ? `${key}One` : key, { n: count.toLocaleString(language) });
    },
    // Two figures are enough for an amount this small.
    cost: ({ costUsd }: Pick<MindEvent, 'costUsd'>) => costUsd === undefined ? '' : costUsd === null ? t('usage.unknownCost') : costUsd === 0 ? t('stats.free') : usd(Number(costUsd.toPrecision(2)), language),
  };
}

/** The steps of one work of a model as one row, each with its time, model and cost as far as they are kept. */
function Steps({ steps }: { steps: MindEvent[] }) {
  const { t, language } = useI18n();
  const [open, setOpen] = useState(false);
  const id = useId();
  const [last, first] = [steps[0]!, steps.at(-1)!];
  const { kind } = last;
  const Icon = ICONS[kind];
  const n = steps.reduce((sum, { count }) => sum + count, 0);
  const { time, read, cost } = useStepWords();
  const nameOf = useModelName();
  // A rewrite that took several requests names each of them.
  const all = steps.flatMap((step) => step.summary?.steps?.map((one, at) => ({ ...step, ...one, id: `${step.id}-${at}` })) ?? [{ ...step, id: String(step.id) }]);
  const why = last.summary?.why;
  const when = (ts: number) => <time dateTime={new Date(ts).toISOString()}>{time(ts)}</time>;
  return (
    <li className="relative flex items-start gap-3 py-2 text-sm">
      <span className="mt-0.5 grid size-6 shrink-0 place-content-center rounded-full bg-muted text-muted-foreground"><Icon aria-hidden="true" className="size-3.5" /></span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{t(`event.${kind}`, { n: n.toLocaleString(language) })}</span>
          {kind === 'understood' && <span className="text-muted-foreground tabular-nums">{read({ kind, count: n })}</span>}
          {why && <span className="text-muted-foreground">{t(`steps.why.${why}`)}</span>}
          <button type="button" aria-expanded={open} aria-controls={id} className="rounded-sm text-muted-foreground text-xs underline underline-offset-2 hover:text-foreground" onClick={() => setOpen(!open)}>
            {t(open ? 'steps.hide' : all.length === 1 ? 'steps.showOne' : 'steps.show', { n: all.length })}</button>
        </div>
        {open && <ol id={id} className="space-y-1 text-muted-foreground text-xs tabular-nums [overflow-wrap:anywhere]">
          {all.map((step) => <li key={step.id}>{when(step.ts)}{[read(step), step.detail && nameOf({ provider: '', model: step.detail }), cost(step)].filter(Boolean).map((part) => ` · ${part}`).join('')}</li>)}
        </ol>}
      </div>
      <span className="mt-1 shrink-0 text-muted-foreground text-xs tabular-nums">
        {time(first.ts) !== time(last.ts) && <>{when(first.ts)}–</>}{when(last.ts)}
      </span>
    </li>
  );
}
