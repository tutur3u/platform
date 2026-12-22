import { Loading } from './loading';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@tuturuuu/ui/dialog';
import { useState } from 'react';
import type { RecordVersion } from '../../data/history-types';
import { api } from '../api';
import { historyQuery } from '../data-api';
import { useI18n } from '../i18n';
import { useInvalidate } from '../queries';
import { VisualJson } from './visual-json';

export function RecordHistory({ id, open, close }: { id: string; open: boolean; close: () => void }) {
  const { t, language, errorMessage } = useI18n();
  const client = useQueryClient();
  const refresh = useInvalidate();
  const history = useQuery({ ...historyQuery(id), enabled: open });
  const [extra, setExtra] = useState<RecordVersion[]>([]);
  const [next, setNext] = useState<number | null>();
  const [selection, choose] = useState<number>();
  const [confirm, setConfirm] = useState(false);
  const versions = [...(history.data?.versions ?? []), ...extra];
  const index = Math.max(0, versions.findIndex((row) => row.id === selection));
  const current = versions[index];
  const previous = versions[index + 1];
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' });
  const restore = useMutation({
    mutationFn: (version: number) => api(`/api/records/${id}/history/restore`, { method: 'POST', body: { id: version } }),
    onSuccess: () => {
      void refresh();
      void client.invalidateQueries({ queryKey: ['record-history', id] });
      void client.invalidateQueries({ queryKey: ['relationship-history'] });
      close();
    },
  });
  const more = useMutation({
    mutationFn: (cursor: number) => api<{ versions: RecordVersion[]; next: number | null }>(`/api/records/${id}/history?before=${cursor}`),
    onSuccess: (page) => { setExtra((before) => [...before, ...page.versions]); setNext(page.next); },
  });
  const cursor = next === undefined ? history.data?.next : next;
  const keys = current ? [...new Set([...Object.keys(current.data), ...Object.keys(previous?.data ?? {})])] : [];
  const diff = keys.filter((key) => current?.data[key] !== previous?.data[key]).map((field) => ({
    field, before: previous?.data[field] ?? null, after: current?.data[field] ?? null,
  }));
  return (
    <Dialog open={open} onOpenChange={(value) => !value && close()}>
      <DialogContent className="flex max-h-[88dvh] flex-col sm:max-w-3xl">
        <DialogTitle>{t('history.title')}</DialogTitle>
        <DialogDescription>{t('history.hint')}</DialogDescription>
        <div className="grid min-h-0 gap-3 overflow-y-auto md:grid-cols-[14rem_minmax(0,1fr)]">
          <div className="space-y-1">
            {versions.map((row) => (
              <Button variant={row.id === current?.id ? 'secondary' : 'ghost'} key={row.id} className="h-auto w-full justify-start px-2 py-1.5 text-left"
                title={date.format(row.ts)} onClick={() => { choose(row.id); setConfirm(false); }}>
                <span className="min-w-0 truncate">{date.format(row.ts)} · {t(`history.actor.${row.actor}`)}</span>
              </Button>
            ))}
            {cursor && <Button variant="outline" size="sm" disabled={more.isPending} onClick={() => more.mutate(cursor)}>{t('records.more')}</Button>}
          </div>
          <section className="min-w-0 space-y-2">
            {current && <>
              <div className="flex flex-wrap gap-2 text-muted-foreground text-xs">
                <span>{t(`history.actor.${current.actor}`)}</span>
                {current.model && <span>{current.model}</span>}
                {current.lens && <span>{t('lens.version', { name: current.lens.name, n: current.lens.version })}</span>}
              </div>
              <VisualJson value={diff} />
              <p className="text-muted-foreground text-xs">{t('history.changed', { n: diff.length })}</p>
              <RelevanceTrend versions={versions} />
            </>}
            {history.isPending && <Loading />}
            {(restore.error || more.error) && <p role="alert" className="text-destructive text-sm">{errorMessage(restore.error ?? more.error)}</p>}
          </section>
        </div>
        <DialogFooter>
          {confirm && <p className="self-center text-muted-foreground text-xs">{t('history.restoreHint')}</p>}
          <Button variant="outline" onClick={close}>{t('app.close')}</Button>
          <Button disabled={!current || current.deleted || !index || restore.isPending} onClick={() => {
            if (confirm && current) restore.mutate(current.id);
            else setConfirm(true);
          }}>{t(confirm ? 'history.confirmRestore' : 'history.restore')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RelevanceTrend({ versions, field }: { versions: RecordVersion[]; field?: string }) {
  const { t, language } = useI18n();
  const points = versions.slice(0, 30).reverse().flatMap((version) => {
    const value = field ? version.fields?.[field]?.relevance : version.score;
    return value == null ? [] : [value];
  });
  if (points.length < 2) return null;
  const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 });
  const label = t('history.relevanceTrend', { first: percent.format(points[0]!), last: percent.format(points.at(-1)!) });
  return <svg role="img" aria-label={label} viewBox="0 0 120 24" className="h-6 w-24 text-info">
    <title>{label}</title>
    <polyline fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" points={points.map((value, i) => `${2 + i * 116 / (points.length - 1)},${22 - value * 20}`).join(' ')} />
  </svg>;
}
