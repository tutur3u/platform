import { useInfiniteQuery } from '@tanstack/react-query';
import { RotateCw, Search, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useEffect, useRef, useState } from 'react';
import type { ImportReport } from '../../../mind/import-report';
import { IMPORT_STATES, type ImportState, NO_FOLDER } from '../../../mind/import-states';
import { Loading } from '../../components/loading';
import { RecordLink } from '../../components/record-link';
import { importFilesQuery } from '../../import-page-api';
import { useShareWords } from '../../lib/share-words';
import { FINAL, useImportWords } from './import-parts';
import { SecretFile } from './import-secret';
import type { ImportSearch } from './search';

const PAUSE = 250;

/** Every file, or those behind one number, with the record each became or the reason it did not. */
export function ImportFileList({ report, search, onChange, onRetry, onAllow, onAnyway, busy }: {
  report: ImportReport; search: ImportSearch; onChange: (part: Partial<ImportSearch>) => void; onRetry: (path: string) => void; onAllow: (path: string, allowed: boolean, again?: boolean) => void; onAnyway: (path: string) => void; busy: boolean;
}) {
  const { t, number, state, why, errorMessage } = useImportWords();
  const share = useShareWords();
  const { state: only, reason, folder, kind, q } = search;
  const files = useInfiniteQuery(importFilesQuery(report.source.id, { state: only, reason, folder, kind, q }));
  const pages = files.data?.pages;
  const counts: Record<ImportState, number> = { ...report.files, waiting: report.files.waiting ?? 0 };
  const shown = IMPORT_STATES.filter((item) => (counts[item] > 0 && item !== 'unneeded') || item === only);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <FindFile value={q ?? ''} onChange={(next) => onChange({ q: next || undefined })} />
        <div role="group" aria-label={t('read.list')} className="flex flex-wrap gap-1">
          <Button size="sm" className="h-8" variant={only ? 'ghost' : 'secondary'} aria-pressed={!only} onClick={() => onChange({ state: undefined, reason: undefined })}>{t('auto.allEvents')}</Button>
          {shown.map((item) => <Button key={item} size="sm" className="h-8" variant={only === item ? 'secondary' : 'ghost'} aria-pressed={only === item} onClick={() => onChange({ state: item, reason: undefined })}>
            {state(item)} <span className="text-muted-foreground tabular-nums">{number(counts[item])}</span></Button>)}
        </div>
      </div>
      {(reason || folder || kind) && <div className="flex flex-wrap gap-2">
        {reason && <Chip label={why(reason)} onRemove={() => onChange({ reason: undefined })} />}
        {folder && <Chip label={t('read.onlyFolder', { name: folder === NO_FOLDER ? t('read.noFolder') : folder })} onRemove={() => onChange({ folder: undefined })} />}
        {kind && <Chip label={t(`turn.kind.${kind}`)} onRemove={() => onChange({ kind: undefined })} />}
      </div>}
      {files.error ? <p role="alert" className="text-destructive text-sm">{errorMessage(files.error)}</p> : !pages ? <Loading /> : <>
        <p role="status" className="text-muted-foreground text-sm">{pages[0]!.total ? t('read.listCount', { n: number(pages[0]!.total) }) : t('read.listNone')}</p>
        <ul className="divide-y text-sm">
          {pages.flatMap((page) => page.files).map((file) => {
            const slash = file.path.lastIndexOf('/');
            const name = file.path.slice(slash + 1);
            const failed = file.state === 'failed' || file.state === 'skipped';
            return <li key={file.path} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="flex min-w-0 items-baseline gap-2" title={file.path}><span className="truncate font-medium">{name}</span>{slash > 0 && <span className="min-w-0 shrink-[2] truncate text-muted-foreground text-xs">{file.path.slice(0, slash)}</span>}</p>
                {file.record ? <RecordLink record={file.record} className="min-h-6 text-xs" /> : file.state === 'done' && <p className="text-muted-foreground text-xs">{t('read.recordGone')}</p>}
                {(file.cut || file.state === 'unneeded' || (failed && file.reason !== 'mind_secret')) && <p className="text-muted-foreground text-xs">{file.share ? `${state('cut')}: ${share(file.share)}` : why(file.reason ?? '')}</p>}
                <SecretFile file={file} name={name} busy={busy} onAllow={onAllow} />
              </div>
              {!file.reading && file.state !== 'done' && <span className="shrink-0 text-muted-foreground text-xs">{state(file.state)}</span>}
              {file.reason === 'mind_technical' && <Button size="sm" variant="ghost" className="h-8 shrink-0 px-2" disabled={busy} aria-label={`${t('read.anyway')}: ${name}`} onClick={() => onAnyway(file.path)}>{t('read.anyway')}</Button>}
              {/* Of a file that was let in only itself is read again, also while its source is paused. */}
              {failed && file.secret !== 'closed' && !FINAL.includes(file.reason ?? '') && <Button size="sm" variant="ghost" className="size-8 shrink-0 p-0" disabled={busy} title={t('auto.retry')} aria-label={t('read.retryFile', { name })} onClick={() => file.secret ? onAllow(file.path, true, true) : onRetry(file.path)}><RotateCw aria-hidden="true" /></Button>}
            </li>;
          })}
        </ul>
        {files.hasNextPage && <Button variant="outline" className="w-full" disabled={files.isFetchingNextPage} onClick={() => void files.fetchNextPage()}>{t('auto.more')}</Button>}
      </>}
    </div>
  );
}

function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  const { t } = useImportWords();
  return <span className="inline-flex h-8 min-w-0 max-w-full items-center gap-1 rounded-md bg-secondary pl-2.5 text-sm"><span className="truncate" title={label}>{label}</span>
    <Button size="sm" variant="ghost" className="size-8 shrink-0 p-0" aria-label={t('read.clear', { name: label })} onClick={onRemove}><X aria-hidden="true" /></Button></span>;
}

function FindFile({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useImportWords();
  const [text, setText] = useState(value);
  const typed = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => setText(value), [value]);
  useEffect(() => () => clearTimeout(typed.current), []);
  return (
    <div className="relative min-w-0 flex-1 basis-56 sm:max-w-xs">
      <Search aria-hidden="true" className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-2.5 size-4 text-muted-foreground" />
      <Input type="search" className="h-9 pl-8" value={text} maxLength={200} placeholder={t('read.find')} aria-label={t('read.find')} onChange={(event) => {
        const next = event.target.value;
        setText(next);
        clearTimeout(typed.current);
        typed.current = setTimeout(() => onChange(next), PAUSE);
      }} />
    </div>
  );
}
