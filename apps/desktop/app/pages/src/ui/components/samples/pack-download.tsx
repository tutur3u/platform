import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, RotateCcw, Trash2, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { useEffect } from 'react';
import type { SampleList } from '../../../samples/types';
import { api } from '../../api';
import { useI18n } from '../../i18n';
import { samplesQuery } from '../../samples-api';
import { filesize } from '../local-job-progress';

type Pack = SampleList['packs'][number];

/** Starts, stops and removes downloads. The list says how far each one is, so every window shows the same. */
export function useDownload() {
  const client = useQueryClient();
  const options = { onSettled: () => client.invalidateQueries({ queryKey: samplesQuery.queryKey, exact: true }) };
  const start = useMutation({ ...options, mutationFn: (id?: string) => api('/api/samples/download', { method: 'POST', body: { ...(id && { id }) } }) });
  const stop = useMutation({ ...options, mutationFn: (id: string) => api(`/api/samples/${id}/stop`, { method: 'POST' }) });
  const remove = useMutation({ ...options, mutationFn: (id: string) => api(`/api/samples/${id}/download`, { method: 'DELETE' }) });
  return { start, stop, remove, error: start.error ?? stop.error ?? remove.error };
}

/** How far the files of a pack are, for as long as they are not all here. */
export function DownloadState({ pack, again }: { pack: Pack; /** What "Try again" does when it is more than the download. */ again?: () => void }) {
  const { t, language, errorMessage } = useI18n();
  const { start, stop, error } = useDownload();
  const { here, download } = pack;
  if (here || !download) return error && <p role="alert" className="text-destructive text-sm">{errorMessage(error)}</p>;
  const { state, done } = download;
  const size = { done: filesize(done, language), all: filesize(pack.bytes, language) };
  const running = state === 'loading' || state === 'waiting';
  const more = again ?? (() => start.mutate(pack.id));
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <p role={state === 'failed' ? 'alert' : 'status'} className={`min-w-0 flex-1 basis-48 text-sm tabular-nums ${state === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`}>
          {state === 'failed' ? t(`error.${download.error}` as Parameters<typeof t>[0]) : t(state === 'waiting' ? 'samples.get.waiting' : state === 'stopped' ? 'samples.get.stopped' : 'samples.get.loading', size)}
        </p>
        {running ? <Button type="button" size="sm" variant="ghost" onClick={() => stop.mutate(pack.id)}><X aria-hidden="true" />{t('samples.get.stop')}</Button>
          : <Button type="button" size="sm" variant="outline" onClick={more}><RotateCcw aria-hidden="true" />{t(state === 'failed' ? 'samples.get.again' : 'samples.get.continue')}</Button>}
      </div>
      {state !== 'failed' && <Progress value={done / pack.bytes * 100} aria-label={t('samples.get.loading', size)} className="h-1.5" />}
    </div>
  );
}

/** Gets the files without opening them, or removes them again. */
export function DownloadButton({ pack }: { pack: Pack }) {
  const { t } = useI18n();
  const { start, remove } = useDownload();
  if (pack.downloaded) return <Button type="button" variant="ghost" className="max-sm:w-full" disabled={remove.isPending} onClick={() => remove.mutate(pack.id)}><Trash2 aria-hidden="true" />{t('samples.get.remove')}</Button>;
  if (pack.here || pack.download) return null;
  return <Button type="button" variant="ghost" className="max-sm:w-full" disabled={start.isPending} onClick={() => start.mutate(pack.id)}><Download aria-hidden="true" />{t('samples.get.one')}</Button>;
}

/** Everything that is not here yet, one after the other. */
export function DownloadAll({ packs }: { packs: Pack[] }) {
  const { t, language, errorMessage } = useI18n();
  const { start, stop, error } = useDownload();
  const away = packs.filter(({ here }) => !here);
  if (!away.length) return null;
  const running = away.filter(({ download }) => download?.state === 'loading' || download?.state === 'waiting');
  const left = away.reduce((sum, { bytes, download }) => sum + bytes - (download?.done ?? 0), 0);
  return (
    <div className="space-y-1">
      {running.length === away.length ? <Button type="button" size="sm" variant="ghost" className="-ml-2" onClick={() => { for (const { id } of running) stop.mutate(id); }}><X aria-hidden="true" />{t('samples.get.stopAll')}</Button>
        : <Button type="button" size="sm" variant="ghost" className="-ml-2" disabled={start.isPending} onClick={() => start.mutate(undefined)}><Download aria-hidden="true" />{t('samples.get.all', { size: filesize(left, language) })}</Button>}
      <p className="text-muted-foreground text-xs">{t('samples.get.from')}</p>
      {error && <p role="alert" className="text-destructive text-sm">{errorMessage(error)}</p>}
    </div>
  );
}

/** In the place of the files while they are not here. Whoever wants to look at them wants them downloaded. */
export function DownloadFirst({ pack, ask }: { pack: Pack; /** They were here a moment ago, so it is asked first. */ ask: boolean }) {
  const { t } = useI18n();
  const { start } = useDownload();
  const state = pack.download?.state;
  useEffect(() => { if (!ask && state !== 'failed') start.mutate(pack.id); }, []);
  return (
    <div className="grid min-h-0 flex-1 place-items-center p-6">
      <div className="w-full max-w-md space-y-3">
        {ask && !state && <p role="alert" className="text-sm">{t('error.sample_away')}</p>}
        <DownloadState pack={pack} />
        {ask && <DownloadButton pack={pack} />}
      </div>
    </div>
  );
}
