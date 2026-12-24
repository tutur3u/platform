import { useMutation, useQuery } from '@tanstack/react-query';
import { FolderDown, FolderSearch } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useEffect, useRef } from 'react';
import type { SampleList, SampleSaved } from '../../../samples/types';
import { SWITCHES } from '../../../switches';
import { api, apiBlob, ApiError } from '../../api';
import { useI18n } from '../../i18n';
import { downloadBlob } from '../../lib/download';
import { samplesQuery } from '../../samples-api';

type Pack = SampleList['packs'][number];
type Result = SampleSaved | { downloaded: number };

/** Asks the system where to, and saves the files there as they are. Where no such window is, the zips are downloaded. */
export function useSavePacks(packs: readonly Pack[], all = false) {
  const { language } = useI18n();
  const save = useMutation({
    mutationFn: async (): Promise<Result> => {
      try {
        return await api<SampleSaved>('/api/samples/save', { method: 'POST', body: { locale: language, ...(!all && { id: packs[0]!.id }) } });
      } catch (error) {
        if (!(error instanceof ApiError && error.code === 'mind_no_picker')) throw error;
        for (const { id, name } of packs) downloadBlob(`${name[language]}.zip`, await apiBlob(`/api/samples/${id}/zip`));
        return { downloaded: packs.length };
      }
    },
  });
  // What is not here yet comes first, and the list says how far it is.
  useQuery({ ...samplesQuery, enabled: save.isPending && packs.some(({ here }) => !here), refetchInterval: 500 });
  return save;
}
export type Saving = ReturnType<typeof useSavePacks>;

export function SaveButton({ save, all, className }: { save: Saving; all?: boolean; className?: string }) {
  const { t } = useI18n();
  if (!SWITCHES.packSave) return null;
  return <Button type="button" size={all ? 'sm' : 'default'} variant="ghost" className={className} disabled={save.isPending} onClick={() => save.mutate()}><FolderDown aria-hidden="true" />{t(all ? 'samples.pack.saveAll' : 'samples.pack.save')}</Button>;
}

/** What came of it, with the way to the folder. */
export function SaveResult({ save }: { save: Saving }) {
  const { t, errorMessage } = useI18n();
  const show = useMutation({ mutationFn: (saved: string) => api('/api/samples/show', { method: 'POST', body: { saved } }) });
  const result = save.isPending ? undefined : save.data;
  // An error of the folder that was saved before says nothing about this one.
  const error = save.error ?? (result && 'saved' in result && show.variables === result.saved ? show.error : null);
  const box = useRef<HTMLDivElement>(null);
  // Below the last button of a long list it would be out of sight.
  useEffect(() => { box.current?.lastElementChild?.scrollIntoView({ block: 'nearest' }); }, [save.status, show.status]);
  if (save.isIdle) return null;
  return (
    <div ref={box} className="space-y-2 empty:hidden">
      {save.isPending && <p role="status" className="text-muted-foreground text-sm">{t('samples.pack.saving')}</p>}
      {result && 'saved' in result && (
        <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
          <p className="min-w-0 basis-60 flex-1 break-words">{t('samples.pack.saved', { path: result.path })}</p>
          <Button type="button" size="sm" variant="outline" disabled={show.isPending} onClick={() => show.mutate(result.saved)}><FolderSearch aria-hidden="true" />{t(result.finder ? 'samples.pack.finder' : 'samples.pack.showFolder')}</Button>
        </div>
      )}
      {result && 'downloaded' in result && <p role="status" className="text-sm">{t('samples.pack.downloaded')}</p>}
      {error && <p role="alert" className="text-destructive text-sm">{errorMessage(error)}</p>}
    </div>
  );
}
