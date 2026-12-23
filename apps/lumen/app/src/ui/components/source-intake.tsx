import { useMutation } from '@tanstack/react-query';
import { FolderPlus, FileArchive, Upload } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { cn } from '@tuturuuu/utils/format';
import { useRef, useState } from 'react';
import { ApiError } from '../api';
import { useI18n } from '../i18n';
import { droppedFiles } from '../lib/import-files';
import { addFile, useMindAction, useMindChanged } from '../mind-api';

/** Opens the system's own folder or zip chooser, on the computer Lumen runs on. */
export function usePickSource() {
  const { t } = useI18n();
  const action = useMindAction();
  const [typing, setTyping] = useState(false);
  return {
    busy: action.isPending, typing, setTyping,
    pick: (kind: 'folder' | 'zip', connected?: () => void) => action.mutate({ path: 'sources/pick', body: { kind, prompt: t(kind === 'folder' ? 'auto.pickFolder' : 'auto.pickZip') } }, {
      onSuccess: (reply) => { if (!(reply as { cancelled: boolean }).cancelled) connected?.(); },
      onError: (error) => { if (error instanceof ApiError && error.code === 'mind_no_picker') setTyping(true); },
    }),
  };
}

export function useAddFiles() {
  const { t, errorMessage } = useI18n();
  const changed = useMindChanged();
  return useMutation({
    mutationFn: async (files: File[]) => {
      let added = 0;
      for (const file of files) {
        try {
          const { cut } = await addFile(file);
          if (cut) toast.warning(`${file.name}: ${errorMessage(new ApiError('mind_long'))}`, { duration: 20_000 });
          added += 1;
        } catch (error) {
          toast.error(`${file.name}: ${errorMessage(error)}`);
        }
      }
      return added;
    },
    onSuccess: (added) => { if (added) toast.success(t('auto.uploaded', { n: added })); },
    onSettled: changed,
  });
}

/** Every way to give Lumen something to read, in one box, or in one line once there are sources. */
export function SourceIntake({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const { pick, busy, typing, setTyping } = usePickSource();
  const add = useAddFiles();
  const action = useMindAction();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [paths, setPaths] = useState('');
  const list = paths.split('\n').map((line) => line.trim()).filter(Boolean);
  return (
    <div className="space-y-3">
      <div data-over={over || undefined} className={cn('flex gap-3 rounded-lg border border-dashed bg-card transition-colors data-over:border-ring data-over:bg-accent', compact ? 'flex-wrap items-center p-3' : 'flex-col items-center p-6 text-center')}
        onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setOver(true); } }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => { event.preventDefault(); setOver(false); void droppedFiles(event.dataTransfer).then((files) => add.mutate(files)); }}>
        <Upload aria-hidden="true" className="size-5 text-muted-foreground" />
        <div className={cn(compact && 'min-w-0 flex-1 basis-40')}>
          <p className={cn('font-medium', compact && 'text-sm')}>{t('auto.drop')}</p>
          {!compact && <p className="text-muted-foreground text-sm">{t('auto.dropHint')}</p>}
        </div>
        <div className={cn('flex flex-wrap gap-2', !compact && 'justify-center')}>
          <Button size="sm" variant={compact ? 'outline' : 'default'} disabled={busy} onClick={() => pick('folder')}><FolderPlus aria-hidden="true" />{t('auto.addFolder')}</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => pick('zip')}><FileArchive aria-hidden="true" />{t('auto.addZip')}</Button>
          <Button size="sm" variant="outline" disabled={add.isPending} onClick={() => input.current?.click()}>{t('bubble.attach')}</Button>
          <Button size="sm" variant="ghost" aria-expanded={typing} onClick={() => setTyping(!typing)}>{t('auto.paths')}</Button>
        </div>
        <input ref={input} type="file" multiple hidden onChange={(event) => { add.mutate([...event.target.files ?? []]); event.target.value = ''; }} />
      </div>
      {typing && (
        <form className="space-y-2" onSubmit={(event) => {
          event.preventDefault();
          action.mutate({ path: 'sources', body: { paths: list } }, { onSuccess: () => { setPaths(''); setTyping(false); } });
        }}>
          <Textarea aria-label={t('auto.paths')} value={paths} rows={3} placeholder={t('auto.pathsHint')} onChange={(event) => setPaths(event.target.value)} />
          <Button size="sm" type="submit" disabled={!list.length || action.isPending}>{t('auto.connect')}</Button>
        </form>
      )}
    </div>
  );
}
