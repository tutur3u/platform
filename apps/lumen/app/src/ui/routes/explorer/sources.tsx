import { Checkbox } from '@tuturuuu/ui/checkbox';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { FileArchive, Folder, FolderOpen, Layers, Pause, Play, RotateCw, Unplug, Upload } from '@tuturuuu/icons/lucide';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { BY_HAND, type FileState, type Source } from '../../../mind/types';
import { ApiError } from '../../api';
import { DateText } from '../../components/date-text';
import { ErrorState } from '../../components/error-state';
import { Loading } from '../../components/loading';
import { RawDataView } from '../../components/raw-data-view';
import { RawDetailDialog } from '../../components/raw-detail';
import { RecordLink } from '../../components/record-link';
import { SourceIntake, useAddFiles } from '../../components/source-intake';
import { allRecordsQuery, explorerSummaryQuery } from '../../explorer-api';
import { useI18n } from '../../i18n';
import { SOURCE } from '../../lib/explorer-query';
import { useSearchPart } from '../../lib/list-state';
import { sourceFilesQuery, sourcesQuery, useMindAction } from '../../mind-api';
import { ExplorerFrame } from './frame';
import type { SourcesSearch } from './search';
import { Dot, FileStates } from './status';

type Shown = FileState | 'cut' | undefined;

/** What feeds Lumen: connected folders and zips, then everything added by hand with its original. */
export function SourcesView({ search }: { search: SourcesSearch }) {
  const { t } = useI18n();
  const update = useSearchPart<SourcesSearch>();
  const query = useQuery({ ...sourcesQuery, refetchInterval: 5_000 });
  const summary = useQuery(explorerSummaryQuery).data;
  const sources = query.data?.sources ?? [];
  const connected = sources.filter((source) => source.kind !== 'upload');
  const uploads = sources.filter((source) => source.kind === 'upload');
  // An address about inputs added by hand starts at them.
  const aim = search.source ?? (search.input || search.state || search.collection ? BY_HAND : undefined);
  const hand = useRef<HTMLElement>(null);
  const ready = Boolean(query.data && summary);
  useEffect(() => { if (ready && aim === BY_HAND) hand.current?.scrollIntoView({ block: 'start' }); }, [ready, aim]);
  return (
    <ExplorerFrame tab="sources" collection={search.collection} search={search} intake={!search.input}>
      <div className="space-y-8 pt-1">
      <section aria-label={t('ex.connected')} className="space-y-3">
        <h2 className="font-semibold text-lg">{t('ex.connected')}</h2>
        {query.data && <SourceIntake compact={connected.length > 0} />}
        {query.error ? <ErrorState error={query.error} onRetry={() => void query.refetch()} /> : !query.data ? <Loading /> : connected.length === 0
          ? <p className="text-muted-foreground text-sm">{t('auto.emptyHint')}</p>
          : <ul className="space-y-3">{connected.map((source) => <SourceCard key={source.id} source={source} aimed={aim === source.id} records={summary?.sources[source.id]?.records} lastAt={summary?.sources[source.id]?.lastAt} />)}</ul>}
      </section>
      <section ref={hand} aria-labelledby="explorer-by-hand" className="scroll-mt-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 id="explorer-by-hand" className="font-semibold text-lg">{t('ex.byHand')}</h2>
            <p className="text-muted-foreground text-sm">{t('ex.byHandHint')}</p>
          </div>
          {Boolean(summary?.byHand) && <SeeRecords id={BY_HAND} n={summary!.byHand} />}
        </div>
        {uploads.length > 0 && <ul className="space-y-3">{uploads.map((source) => <SourceCard key={source.id} source={source} aimed={aim === source.id} />)}</ul>}
        <RawDataView collection={search.collection} state={search.state} onCollection={(collection) => update({ collection })} onState={(state) => update({ state })} onOpen={(input) => update({ input }, true)} />
      </section>
      </div>
      <RawDetailDialog id={search.input} close={() => update({ input: undefined })} />
    </ExplorerFrame>
  );
}

function SeeRecords({ id, n }: { id: string; n: number }) {
  const { t, language } = useI18n();
  return <Button asChild size="sm" variant="outline"><Link to="/explorer" search={{ f: { [SOURCE]: { in: [id] } } }}><Layers aria-hidden="true" />{t('ex.seeRecords', { n: n.toLocaleString(language) })}</Link></Button>;
}

function SourceCard({ source, aimed, records, lastAt }: { source: Source; aimed: boolean; records?: number; lastAt?: number | null }) {
  const { t, language, errorMessage } = useI18n();
  const action = useMindAction();
  const add = useAddFiles();
  const card = useRef<HTMLLIElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<{ state: Shown }>();
  const [leaving, setLeaving] = useState(false);
  const [withRecords, setWithRecords] = useState(false);
  const { failed, skipped, missing } = source.files;
  const upload = source.kind === 'upload';
  const Icon = source.kind === 'folder' ? Folder : FileArchive;
  useEffect(() => { if (aimed) card.current?.scrollIntoView({ block: 'center' }); }, [aimed]);

  const send = (path: string, method?: string, body?: unknown) => action.mutateAsync({ path, method, body });
  /** Reads the source again now, even when it or Autopilot is paused. The action shows its own errors. */
  const again = async (retry: boolean) => {
    try {
      if (source.paused) await send(`sources/${source.id}`, 'PATCH', { paused: false });
      if (retry) await send(`sources/${source.id}/retry`);
      await send('run');
    } catch { /* Shown by the action. */ }
  };
  const fix = (retry: boolean) => upload
    ? <Button size="sm" variant="outline" className="h-8" disabled={add.isPending} onClick={() => chooser.current?.click()}><Upload aria-hidden="true" />{t('ex.addAgain')}</Button>
    : <Button size="sm" variant="outline" className="h-8" disabled={action.isPending} onClick={() => void again(retry)}><RotateCw aria-hidden="true" />{t(source.paused ? 'ex.resumeRetry' : 'auto.retry')}</Button>;
  const show = (state: Shown) => <Button size="sm" variant="ghost" className="h-8" onClick={() => setFiles({ state })}>{t('auto.cutShow')}</Button>;
  const partly = source.error === 'mind_truncated';
  return (
    <li ref={card} className={cn('min-w-0 space-y-3 rounded-lg border bg-card p-4', aimed && 'border-ring ring-2 ring-ring/40')}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 basis-48">
          <h3 className="truncate font-semibold" title={source.name}>{source.name}</h3>
          <p className="truncate text-muted-foreground text-xs" title={upload ? undefined : source.path}>{upload ? t('auto.kind.upload') : source.path}</p>
        </div>
        {Boolean(records) && <SeeRecords id={source.id} n={records!} />}
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        {!upload && <Fact name={t('ex.lastRun')}>{source.scannedAt ? <DateText value={source.scannedAt} clock="minutes" /> : t('auto.unchecked')}{source.paused && ` · ${t('auto.phase.paused')}`}</Fact>}
        {lastAt && <Fact name={t('ex.lastChange')}><DateText value={lastAt} clock="minutes" /></Fact>}
      </dl>
      {(source.error || failed + skipped + missing + source.cut > 0) && (
        <ul className="divide-y rounded-md border">
          {source.error && <Problem bad={!partly} text={errorMessage(new ApiError(source.error))}>{partly ? show(undefined) : fix(false)}</Problem>}
          {failed > 0 && <Problem bad text={t('ex.problem.failed', { n: failed.toLocaleString(language) })}>{show('failed')}{fix(true)}</Problem>}
          {skipped > 0 && <Problem text={t('ex.problem.skipped', { n: skipped.toLocaleString(language) })}>{show('skipped')}{!failed && fix(true)}</Problem>}
          {source.cut > 0 && <Problem text={t('auto.cut', { n: source.cut.toLocaleString(language) })}>{show('cut')}</Problem>}
          {missing > 0 && <Problem text={t('ex.problem.missing', { n: missing.toLocaleString(language) })}>{show('missing')}</Problem>}
        </ul>
      )}
      <FileStates files={source.files} compact />
      <div className="-ml-2 flex flex-wrap gap-1">
        <Button size="sm" variant="ghost" aria-expanded={Boolean(files)} onClick={() => setFiles(files ? undefined : { state: undefined })}><FolderOpen aria-hidden="true" />{t('auto.files')}</Button>
        {!upload && <Button size="sm" variant="ghost" disabled={action.isPending} onClick={() => void send(`sources/${source.id}`, 'PATCH', { paused: !source.paused }).catch(() => {})}>
          {source.paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}{t(source.paused ? 'auto.resume' : 'auto.pause')}
        </Button>}
        <Button size="sm" variant="ghost" onClick={() => { setWithRecords(false); setLeaving(true); }}><Unplug aria-hidden="true" />{t('auto.remove')}</Button>
      </div>
      {files && <Files key={files.state ?? 'all'} id={source.id} state={files.state} onState={(state) => setFiles({ state })} />}
      {upload && <input ref={chooser} type="file" hidden onChange={(event) => { add.mutate([...event.target.files ?? []]); event.target.value = ''; }} />}
      <AlertDialog open={leaving} onOpenChange={setLeaving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('auto.removeTitle', { name: source.name })}</AlertDialogTitle>
            <AlertDialogDescription>{t('auto.removeBody')}</AlertDialogDescription>
          </AlertDialogHeader>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={withRecords} onCheckedChange={(on) => setWithRecords(on === true)} />{t('auto.removeRecords')}</label>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => action.mutate({ path: `sources/${source.id}${withRecords ? '?records=true' : ''}`, method: 'DELETE' })}>{t('auto.remove')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) =>
  <div className="flex flex-wrap gap-x-1.5"><dt className="text-muted-foreground">{name}</dt><dd>{children}</dd></div>;

const Problem = ({ text, bad = false, children }: { text: string; bad?: boolean; children: ReactNode }) => (
  <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
    <Dot color={bad ? 'var(--destructive)' : 'var(--warning)'} />
    <p className="min-w-0 flex-1 basis-56">{text}</p>
    <span className="flex gap-1 max-sm:w-full max-sm:justify-end">{children}</span>
  </li>
);

const STATES: Shown[] = [undefined, 'done', 'cut', 'skipped', 'failed', 'missing'];

/** Files shown at first, and added with each Show more. */
const FILES = 20;

/** The files of one source. One that became a record opens it. */
function Files({ id, state, onState }: { id: string; state: Shown; onState: (state: Shown) => void }) {
  const { t, errorMessage } = useI18n();
  const files = useQuery(sourceFilesQuery(id, state));
  const records = useQuery(allRecordsQuery).data?.records;
  const [most, setMost] = useState(FILES);
  const more = Math.min(FILES, (files.data?.files.length ?? 0) - most);
  return (
    <div className="space-y-2 border-t pt-3">
      <div className="flex flex-wrap gap-1">{STATES.map((item) => <Button key={item ?? 'all'} size="sm" className="h-7" variant={state === item ? 'secondary' : 'ghost'} aria-pressed={state === item} onClick={() => onState(item)}>
        {item ? t(`auto.file.${item}`) : t('auto.allEvents')}</Button>)}</div>
      {files.error ? <p role="alert" className="text-destructive text-sm">{errorMessage(files.error)}</p> : !files.data ? <Loading /> : files.data.files.length === 0 ? <p className="text-muted-foreground text-sm">{t('mind.none')}</p> : (
        <ul className="divide-y text-sm">
          {files.data.files.slice(0, most).map((file) => {
            const record = file.recordId && records?.find((item) => item.id === file.recordId);
            return <li key={file.path} className="space-y-0.5 py-2 pr-2">
              <div className="flex justify-between gap-3"><span className="min-w-0 truncate" title={file.path}>{file.path}</span><span className="shrink-0 text-muted-foreground text-xs">{t(`auto.file.${file.state}`)}</span></div>
              {record && <RecordLink record={record} className="text-xs" />}
              {file.reason && <p className="text-muted-foreground text-xs">{errorMessage(new ApiError(file.reason))}</p>}
            </li>;
          })}
        </ul>
      )}
      {more > 0 && <Button size="sm" variant="outline" onClick={() => setMost(most + FILES)}>{t('ex.showMore', { n: more })}</Button>}
    </div>
  );
}
