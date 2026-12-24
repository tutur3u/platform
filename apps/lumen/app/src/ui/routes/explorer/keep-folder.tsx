import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Square } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef } from 'react';
import { filesize } from '../../components/local-job-progress';
import { changeFolderCopy, folderCopyQuery } from '../../import-page-api';
import { useImportWords } from './import-parts';

/** Copies the originals of all files of a folder or zip into Lumen. The space they need stands there before anything is copied. */
export function KeepFolderCopy({ source, reading }: { source: string; /** Files are still being read, so the space is not known yet. */ reading: boolean }) {
  const { t, language, number, files, errorMessage } = useImportWords();
  const client = useQueryClient();
  const { queryKey: key } = folderCopyQuery(source, !reading);
  const copy = useQuery(folderCopyQuery(source, !reading)).data;
  const action = useMutation({
    mutationFn: (what: 'start' | 'stop') => changeFolderCopy(source, what),
    onSuccess: (now) => client.setQueryData(key, now),
    onError: (error) => { toast.error(errorMessage(error)); void client.invalidateQueries({ queryKey: key }); },
  });
  const running = Boolean(copy?.running);
  const before = useRef(running);
  useEffect(() => {
    // The records name their originals from now on, and Explorer lists them.
    if (before.current && !running) for (const part of ['chat-file', 'records', 'raw-list', 'record-history']) void client.invalidateQueries({ queryKey: [part] });
    before.current = running;
  }, [client, running]);
  if (reading || !copy || (!copy.files && !copy.running && !copy.ended)) return null;
  const { bytes, free, fits, busy, ended } = copy;
  const size = (value: number) => filesize(value, language);
  const said = copy.running ? t('preview.folderRunning', { n: number(copy.running.done), all: number(copy.running.of) })
    : !copy.files ? t('preview.folderAll')
    : !fits ? t('preview.folderFull', { size: size(bytes), free: size(free ?? 0) })
    : t('preview.folderHint', { files: files(copy.files), size: size(bytes) });
  const last = !copy.running && ended && [ended.why === 'full' && t('preview.folderFilled'), ended.why === 'stopped' && t('preview.folderStopped'), ended.failed > 0 && t('preview.folderFailed', { n: number(ended.failed) })].filter(Boolean).join(' ');
  // The button stands on the left: on the right the round button of the small chat window would lie on it.
  return (
    <section aria-label={t('preview.folder')} className="flex flex-col items-start gap-3 rounded-lg border bg-card p-4 text-sm">
      <div className="space-y-0.5">
        <p role="status">{said}</p>
        {last && <p className="text-muted-foreground">{last}</p>}
      </div>
      {copy.running
        ? <Button type="button" size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate('stop')}><Square aria-hidden="true" />{t('preview.folderStop')}</Button>
        : copy.files > 0 && <Button type="button" size="sm" variant="outline" disabled={action.isPending || busy || !fits} title={busy ? t('error.keep_busy') : undefined} onClick={() => action.mutate('start')}><Copy aria-hidden="true" />{t('preview.keep', { size: size(bytes) })}</Button>}
    </section>
  );
}
