import { useQuery } from '@tanstack/react-query';
import { Copy, FileWarning } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@tuturuuu/ui/dialog';
import { Progress } from '@tuturuuu/ui/progress';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import type { UnreadSource } from '../../../mind/import-many';
import type { Source } from '../../../mind/types';
import { ErrorState } from '../../components/error-state';
import { readingQuery, unreadQuery } from '../../import-api';
import { copyText } from '../../lib/clipboard';
import { useImportWords } from './import-parts';

/** How far Lumen is with one of several sources, while it is not done with it. */
export function SourceProgress({ source }: { source: Source }) {
  const { t, number, files, folders } = useImportWords();
  const reading = useQuery(readingQuery).data?.sources.find((item) => item.id === source.id);
  if (!reading || source.paused || reading.state === 'idle' || reading.state === 'stopped') return null;
  if (reading.state === 'waiting') return <p className="text-muted-foreground text-sm">{t('many.waiting')}</p>;
  if (reading.left === null || reading.state === 'looking') return <p role="status" className="text-muted-foreground text-sm">{t('read.looking', { folders: folders(reading.folders ?? 0), files: files(reading.files ?? 0) })}</p>;
  const total = reading.files ?? 0;
  // Nothing changed since the last look, so there is nothing to wait for.
  if (!reading.left || !total) return null;
  const done = total - reading.left;
  return <div className="space-y-1.5">
    <Progress value={100 * done / total} aria-label={source.name} />
    <p className="flex justify-between gap-3 text-muted-foreground text-sm">
      <span className="truncate" title={reading.current ?? undefined}>{reading.current}</span>
      <span className="shrink-0 tabular-nums">{t('read.of', { done: number(done), total: number(total) })}</span>
    </p>
  </div>;
}

const STEP = 200;

/** The list as a table, so it can be pasted into a spreadsheet or a message. */
export function unreadText(sources: UnreadSource[], words: { head: string[]; why: (reason: string) => string; over: (n: number) => string }) {
  // A name can hold a tab or a new line, which would break the table.
  const cell = (text: string) => text.replace(/[\t\r\n]+/g, ' ');
  const row = (...cells: string[]) => cells.map(cell).join('\t');
  return [row(...words.head), ...sources.flatMap((source) => {
    const place = source.kind === 'folder' ? source.path : source.name;
    return [
      ...(source.error ? [row(place, '', words.why(source.error))] : []),
      ...source.files.map((file) => row(place, file.path, words.why(file.reason))),
      ...(source.over ? [row(place, '', words.over(source.over))] : []),
    ];
  })].join('\n');
}

/** One place for every file that could not be read, of all folders and zips. */
export function UnreadFiles() {
  const { t, number } = useImportWords();
  const [open, setOpen] = useState(false);
  const unread = useQuery(readingQuery).data?.unread ?? 0;
  if (!unread && !open) return null;
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-card px-4 py-3">
    <FileWarning aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
    <p className="min-w-0 flex-1 basis-48 text-sm">{t('many.unread', { n: number(unread) })}</p>
    <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{t('many.unreadShow')}</Button>
    <UnreadDialog open={open} onOpenChange={setOpen} />
  </div>;
}

export const UnreadDialog = ({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) => <Dialog open={open} onOpenChange={onOpenChange}>
  <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-2xl">{open && <UnreadList close={() => onOpenChange(false)} />}</DialogContent>
</Dialog>;

function UnreadList({ close }: { close: () => void }) {
  const { t, number, why } = useImportWords();
  const query = useQuery(unreadQuery);
  const [most, setMost] = useState(STEP);
  const sources = query.data?.sources ?? [];
  const total = sources.reduce((sum, source) => sum + source.files.length, 0);
  const over = (n: number) => t('many.over', { n: number(n) });
  const copy = async () => {
    const text = unreadText(sources, { head: [t('many.column.source'), t('many.column.file'), t('many.column.why')], why, over });
    if (await copyText(text)) toast.success(t('many.copied')); else toast.error(t('error.clipboard'));
  };
  let left = most;
  return <>
    <DialogTitle>{t('many.unread', { n: number(total) })}</DialogTitle>
    <DialogDescription>{t('many.unreadHint')}</DialogDescription>
    <div className="min-h-0 space-y-4 overflow-y-auto pr-1" tabIndex={0} role="group" aria-label={t('read.list')}>
      {query.error ? <ErrorState error={query.error} onRetry={() => void query.refetch()} /> : !query.data ? <Skeleton className="h-40 w-full rounded-lg" /> : !sources.length ? <p className="text-sm">{t('many.none')}</p>
        : sources.map((source) => {
          const shown = source.files.slice(0, left);
          left -= shown.length;
          if (source.files.length && !shown.length) return null;
          return <section key={source.id} className="min-w-0 space-y-2">
            <div>
              <h3 className="break-words font-semibold text-sm">{source.name}</h3>
              {source.kind === 'folder' && <p className="break-all text-muted-foreground text-xs">{source.path}</p>}
            </div>
            {source.error && <p className="text-destructive text-sm">{why(source.error)}</p>}
            {shown.length > 0 && <ul className="divide-y rounded-md border">
              {shown.map((file, index) => <li key={`${file.path}-${index}`} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 px-3 py-1.5 text-sm">
                <span className="min-w-0 break-all">{file.path}</span><span className="text-muted-foreground text-xs">{why(file.reason)}</span>
              </li>)}
            </ul>}
            {source.over > 0 && <p className="text-sm">{over(source.over)}</p>}
          </section>;
        })}
      {total > most && <Button size="sm" variant="ghost" onClick={() => setMost(most + STEP)}>{t('many.more', { n: number(Math.min(STEP, total - most)) })}</Button>}
    </div>
    <DialogFooter>
      <Button variant="outline" onClick={close}>{t('app.close')}</Button>
      <Button disabled={!sources.length} onClick={() => void copy()}><Copy aria-hidden="true" />{t('many.copy')}</Button>
    </DialogFooter>
  </>;
}
