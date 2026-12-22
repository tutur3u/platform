import { Link } from '@tanstack/react-router';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Download, ScrollText, Search, Trash2 } from '@tuturuuu/icons/lucide';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useId, useState } from 'react';
import { LogRow } from './log-row';
import { api } from '../api';
import { useI18n } from '../i18n';
import { copyText } from '../lib/clipboard';
import { downloadText } from '../lib/download';
import { LOG_LEVELS, LOG_SOURCES, type LogEntry, type LogLevel, logsQuery } from '../settings-api';

const ALL = '__all__';

const line = (entry: LogEntry) => JSON.stringify({ ...entry, time: new Date(entry.ts).toISOString() });

/** Lumen's local log: AI calls, generations, imports, migrations, upgrades and errors. */
export function LogsView() {
  const { t, errorMessage } = useI18n();
  const ids = useId();
  const client = useQueryClient();
  const [level, setLevel] = useState<LogLevel | ''>('');
  const [source, setSource] = useState('');
  const [typed, setTyped] = useState('');
  const [live, setLive] = useState(true);
  const [q] = useDebouncedValue(typed, { wait: 250 });
  const logs = useQuery(logsQuery({ level, source, q }, live));
  const entries = logs.data?.entries ?? [];

  const clear = useMutation({
    mutationFn: () => api('/api/logs', { method: 'DELETE' }),
    onSuccess: () => {
      toast.success(t('logs.cleared'));
      void client.invalidateQueries({ queryKey: ['logs'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const exportLogs = async (format: 'jsonl' | 'csv') => {
    try {
      const file = await api<{ fileName: string; content: string }>(`/api/logs/export?format=${format}`);
      downloadText(file.fileName, file.content);
      toast.success(t('records.exported', { name: file.fileName }));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  const copy = (list: LogEntry[]) =>
    void copyText(list.map(line).join('\n')).then(
      () => toast.success(t('logs.copied', { n: list.length })),
      () => toast.error(t('error.clipboard'))
    );

  return (
    <div className="mx-auto flex min-h-full w-full max-w-6xl flex-col gap-3 px-4 pb-6 md:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3 pt-4 md:pt-6">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-semibold text-2xl tracking-tight">{t('logs.title')}</h1>
          <Button asChild variant="ghost" size="sm"><Link to="/insights" search={{ tab: 'audit' }}>{t('insights.tab.audit')}</Link></Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" disabled={!entries.length} onClick={() => copy(entries)}>
            <Copy />
            {t('logs.copyShown')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void exportLogs('jsonl')}>
            <Download />
            JSONL
          </Button>
          <Button variant="outline" size="sm" onClick={() => void exportLogs('csv')}>
            <Download />
            CSV
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" size="sm">
                <Trash2 />
                {t('logs.clear')}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('logs.clearTitle')}</AlertDialogTitle>
                <AlertDialogDescription>{t('logs.clearBody')}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
                <AlertDialogAction onClick={() => clear.mutate()}>{t('logs.clear')}</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>

      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-y bg-background py-2">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input className="pl-9" value={typed} placeholder={t('logs.search')} aria-label={t('logs.search')} onChange={(event) => setTyped(event.target.value)} />
        </div>
        <Select value={level || ALL} onValueChange={(next) => setLevel(next === ALL ? '' : next as LogLevel)}>
          <SelectTrigger className="w-36" aria-label={t('logs.level')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('logs.allLevels')}</SelectItem>
            {LOG_LEVELS.map((item) => (
              <SelectItem key={item} value={item}>
                {t(`logs.level.${item}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={source || ALL} onValueChange={(next) => setSource(next === ALL ? '' : next)}>
          <SelectTrigger className="w-40" aria-label={t('logs.source')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('logs.allSources')}</SelectItem>
            {LOG_SOURCES.map((item) => (
              <SelectItem key={item} value={item}>
                {t(`logs.source.${item}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2 pl-1">
          <Switch id={`${ids}-live`} checked={live} onCheckedChange={setLive} />
          <Label htmlFor={`${ids}-live`}>{t('logs.live')}</Label>
        </div>
      </div>

      <div className="min-w-0 rounded-xl border bg-card" aria-busy={logs.isPending}>
        {logs.isPending ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 8 }, (_, index) => (
              <Skeleton key={index} className="h-8 w-full" />
            ))}
          </div>
        ) : logs.isError ? (
          <p className="p-6 text-center text-muted-foreground text-sm">{errorMessage(logs.error)}</p>
        ) : !entries.length ? (
          <div className="grid justify-items-center gap-2 p-12 text-center text-muted-foreground">
            <ScrollText className="size-6" aria-hidden="true" />
            <p className="font-medium text-sm">{t('logs.empty')}</p>
          </div>
        ) : (
          <ul className="divide-y">
            {entries.map((entry) => <LogRow key={entry.id} entry={entry} now={Date.now()} onCopy={() => copy([entry])} />)}
          </ul>
        )}
      </div>
    </div>
  );
}
