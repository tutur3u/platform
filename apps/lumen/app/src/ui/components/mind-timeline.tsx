import { DateText } from './date-text';
import { dateLocale } from '../lib/dates';
import {
  BookOpen, Brain, CircleAlert, FilePlus2, FileWarning, FileX2, FolderInput, FolderMinus, Lightbulb, Link2, MessageSquarePlus, RefreshCw, SkipForward, Sparkles, Unlink, UserRound,
} from '@tuturuuu/icons/lucide';
import { Link } from '@tanstack/react-router';
import { Button } from '@tuturuuu/ui/button';
import type { MindEvent } from '../../mind/types';
import { ApiError } from '../api';
import { useI18n } from '../i18n';
import { SOURCE } from '../lib/explorer-query';
import { useMindAction } from '../mind-api';
import { RecordLink } from './record-link';

const ICONS = {
  added: FilePlus2, updated: RefreshCw, cut: FileWarning, missing: FileX2, skipped: SkipForward, failed: CircleAlert, linked: Link2, unlinked: Unlink,
  captured: MessageSquarePlus, source: FolderInput, removed: FolderMinus, profile: UserRound, understood: Brain, suggested: Sparkles, advised: Lightbulb, compared: BookOpen, error: CircleAlert,
} satisfies Record<MindEvent['kind'], typeof BookOpen>;

/** What Lumen did, grouped by day, with Undo next to every connection it made. */
export function MindTimeline({ events }: { events: MindEvent[] }) {
  const { t, language, errorMessage } = useI18n();
  const action = useMindAction();
  const day = (ts: number) => new Date(ts).toDateString();
  const groups = Map.groupBy(events, (event) => day(event.ts));
  return (
    <div className="space-y-5">
      {[...groups].map(([key, items]) => (
        <section key={key} className="space-y-1">
          <h3 className="font-medium text-muted-foreground text-xs"><DateText value={items[0]!.ts} /></h3>
          <ol className="relative">
            {items.map((event) => {
              const Icon = ICONS[event.kind];
              const reason = event.kind === 'failed' || event.kind === 'skipped' || event.kind === 'error' ? event.detail : event.kind === 'cut' ? 'mind_long' : null;
              return (
                <li key={event.id} className="relative flex items-start gap-3 py-2 text-sm">
                  <span className={`mt-0.5 grid size-6 shrink-0 place-content-center rounded-full bg-muted ${event.kind === 'failed' || event.kind === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}><Icon aria-hidden="true" className="size-3.5" /></span>
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                    <span>{t(`event.${event.kind}`, { n: event.count })}</span>
                    {event.record && <RecordLink record={event.record} />}
                    {event.other && <><span className="sr-only">{t('net.mentions')}</span><Link2 aria-hidden="true" className="size-3 text-muted-foreground" /><RecordLink record={event.other} /></>}
                    {event.source ? event.sourceId ? <Link to="/explorer/sources" search={{ source: event.sourceId }} className={`rounded-sm underline-offset-2 hover:underline ${event.kind === 'source' ? 'font-medium' : 'text-muted-foreground hover:text-foreground'}`}>
                        {event.kind === 'source' ? event.source : t('auto.from', { source: event.source })}</Link>
                      : <span className="text-muted-foreground">{t('auto.from', { source: event.source })}</span>
                      : (event.kind === 'source' || event.kind === 'removed') && event.detail && <span className="font-medium">{event.detail}</span>}
                    {event.sourceId && event.count > 1 && (event.kind === 'added' || event.kind === 'updated') &&
                      <Link to="/explorer" search={{ f: { [SOURCE]: { in: [event.sourceId] } } }} className="rounded-sm font-medium underline-offset-2 hover:underline">{t('ex.seeAll')}</Link>}
                    {reason && /^[a-z_]+$/.test(reason) && <span className="w-full text-muted-foreground">{errorMessage(new ApiError(reason))}</span>}
                  </div>
                  {event.undoable && <Button size="sm" variant="ghost" className="h-7" disabled={action.isPending}
                    onClick={() => action.mutate({ path: `timeline/${event.id}/undo` })}>{t('mind.undo')}</Button>}
                  <time dateTime={new Date(event.ts).toISOString()} className="mt-1 shrink-0 text-muted-foreground text-xs tabular-nums">
                    {new Date(event.ts).toLocaleTimeString(dateLocale(language), { hour: '2-digit', minute: '2-digit' })}
                  </time>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}
