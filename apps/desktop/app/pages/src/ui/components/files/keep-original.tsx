import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, FilePlus2, FolderOpen } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useRef } from 'react';
import type { SourceFile } from '../../../previews/source-types';
import { useI18n } from '../../i18n';
import { giveOriginal, keepSource, showSource } from '../../previews-api';
import { filesize } from '../local-job-progress';

/** Shows the file at its place in Finder. */
export function ShowInFinder({ record }: { record: string }) {
  const { t, errorMessage } = useI18n();
  const show = useMutation({ mutationFn: () => showSource(record), onError: (error) => toast.error(errorMessage(error)) });
  return <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-muted-foreground" disabled={show.isPending} onClick={() => show.mutate()}><FolderOpen aria-hidden="true" />{t('preview.finder')}</Button>;
}

/** Offers to keep the file itself: a copy of one that stays in its folder, or the original of one whose text is all Lumen has. */
export function KeepOriginal({ record, name, source }: { record: string; name: string; source?: SourceFile }) {
  const { t, language, errorMessage } = useI18n();
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const keep = useMutation({
    mutationFn: (file?: File) => file ? giveOriginal(record, file) : keepSource(record),
    onSuccess: () => {
      toast.success(t('preview.kept'));
      // The record names its original among its sources, and Explorer lists it.
      for (const key of ['chat-file', 'records', 'raw-list', 'record-history', 'mind']) void client.invalidateQueries({ queryKey: [key] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const look = 'h-7 px-2 text-muted-foreground';
  if (source && !source.trouble) {
    return <Button type="button" size="sm" variant="ghost" className={look} title={t('preview.keepHint')} disabled={keep.isPending} onClick={() => keep.mutate(undefined)}><Copy aria-hidden="true" />{t('preview.keep', { size: filesize(source.bytes, language) })}</Button>;
  }
  return <>
    <Button type="button" size="sm" variant="ghost" className={look} title={t('preview.giveHint')} disabled={keep.isPending} onClick={() => input.current?.click()}><FilePlus2 aria-hidden="true" />{t('preview.give')}</Button>
    <Input ref={input} type="file" className="hidden" tabIndex={-1} aria-hidden="true" accept={/\.[a-z0-9]+$/i.exec(name)?.[0]} onChange={(event) => { const [file] = event.target.files ?? []; event.target.value = ''; if (file) keep.mutate(file); }} />
  </>;
}
