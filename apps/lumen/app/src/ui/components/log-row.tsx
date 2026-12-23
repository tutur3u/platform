import { useDates } from './date-text';
import { Bug, ChevronRight, CircleX, Copy, Info, TriangleAlert } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import { useI18n } from '../i18n';
import { LOG_SOURCES, type LogEntry, type LogLevel } from '../settings-api';
import { VisualJson } from './visual-json';

const LEVEL_BADGE: Record<LogLevel, 'outline' | 'secondary' | 'warning' | 'error'> = {
  debug: 'outline', info: 'secondary', warn: 'warning', error: 'error',
};

const LEVEL_ICONS = { debug: Bug, info: Info, warn: TriangleAlert, error: CircleX };

function relativeTime(ts: number, now: number, language: string) {
  const seconds = Math.trunc((ts - now) / 1000);
  const elapsed = Math.abs(seconds);
  const format = new Intl.RelativeTimeFormat(language, { numeric: 'auto', style: 'short' });
  if (elapsed < 60) return format.format(seconds, 'second');
  if (elapsed < 3600) return format.format(Math.trunc(seconds / 60), 'minute');
  if (elapsed < 86400) return format.format(Math.trunc(seconds / 3600), 'hour');
  return format.format(Math.trunc(seconds / 86400), 'day');
}

export function LogRow({ entry, now, onCopy }: { entry: LogEntry; now: number; onCopy: () => void }) {
  const { t, language } = useI18n();
  const dates = useDates();
  const [open, setOpen] = useState(false);
  const source = LOG_SOURCES.find((item) => item === entry.source);
  const date = new Date(entry.ts);
  const Level = LEVEL_ICONS[entry.level];
  const absolute = dates.exact(entry.ts, 'seconds');
  return (
    <li className="px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
        <time dateTime={date.toISOString()} className="flex grow basis-[calc(100%-5.5rem)] flex-wrap gap-x-2 text-xs tabular-nums sm:block sm:w-36 sm:shrink-0 sm:grow-0 sm:basis-auto" title={absolute}>
          {dates.relative && <span className="block font-medium">{relativeTime(entry.ts, now, language)}</span>}
          <span className="block text-muted-foreground">{absolute}</span>
        </time>
        <Badge variant={LEVEL_BADGE[entry.level]} className="order-1 shrink-0 sm:order-none"><Level aria-hidden="true" />{t(`logs.is.${entry.level}`)}</Badge>
        <Badge variant="outline" className="order-1 max-w-36 shrink-0 sm:order-none" title={source ? t(`logs.source.${source}`) : entry.source}>
          <span className="truncate">{source ? t(`logs.source.${source}`) : entry.source}</span>
        </Badge>
        <p className="order-last min-w-0 basis-full break-words text-sm sm:order-none sm:flex-1">
          {entry.message}
        </p>
        <span className="flex shrink-0 gap-1">{entry.data != null && (
          <Button
            variant="ghost" size="icon" className="size-8"
            aria-expanded={open} aria-controls={`log-json-${entry.id}`}
            aria-label={t(open ? 'logs.hidePayload' : 'logs.showPayload')}
            title={t(open ? 'logs.hidePayload' : 'logs.showPayload')}
            onClick={() => setOpen((value) => !value)}
          >
            <ChevronRight className={open ? 'rotate-90' : undefined} aria-hidden="true" />
          </Button>
        )}
        <Button variant="ghost" size="icon" className="size-8" aria-label={t('logs.copyOne')} title={t('logs.copyOne')} onClick={onCopy}>
          <Copy aria-hidden="true" />
        </Button></span>
      </div>
      {open && (
        <div id={`log-json-${entry.id}`} className="mt-2 space-y-1 sm:ml-36">
          <p className="font-mono text-muted-foreground text-xs">{entry.event}</p>
          <VisualJson value={entry.data} />
        </div>
      )}
    </li>
  );
}
