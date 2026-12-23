import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ChevronLeft, FileArchive, Folder, Layers, Pause, Play, RotateCw, Unplug } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { type ReactNode, useRef, useState } from 'react';
import type { ImportOutcome } from '../../../mind/import-outcome';
import type { ImportReport } from '../../../mind/import-report';
import { type ImportState, NO_FOLDER } from '../../../mind/import-states';
import { ApiError } from '../../api';
import { useDates } from '../../components/date-text';
import { ErrorState } from '../../components/error-state';
import { RecordLink } from '../../components/record-link';
import { importOutcomeQuery, importReportQuery } from '../../import-api';
import { SOURCE } from '../../lib/explorer-query';
import { useSearchPart } from '../../lib/list-state';
import { mindStatusQuery, useMindAction, useMindSettings } from '../../mind-api';
import { DisconnectSource } from './disconnect-source';
import { ExplorerFrame } from './frame';
import { ImportFileList } from './import-files';
import { ImportFlow } from './import-flow';
import { ConnectedWith, StillOpen } from './import-outcome';
import { Card, FINAL, ReadBar, useImportWords } from './import-parts';
import { ImportProgress, ReadLegend } from './import-progress';
import { EachLook } from './import-runs';
import type { ImportSearch } from './search';
import { UndoImport, UndoneNotice, useCameBack } from './undo-import';

/** One folder or zip: what Lumen does with it now, what came of it and what did not. */
export function ImportPage({ id, search }: { id: string; search: ImportSearch }) {
  const { t } = useImportWords();
  const query = useQuery(importReportQuery(id));
  const gone = query.error instanceof ApiError && query.error.code === 'not_found';
  return (
    <ExplorerFrame tab="sources" search={search} intake={false}>
      <div className="space-y-5">
        <Link to="/explorer/sources" className="-ml-1 inline-flex min-h-6 items-center gap-1 rounded-sm text-muted-foreground text-sm hover:text-foreground">
          <ChevronLeft aria-hidden="true" className="size-4" />{t('read.back')}</Link>
        {gone ? <div className="space-y-1"><h2 className="font-semibold text-lg">{t('read.gone')}</h2><p className="text-muted-foreground text-sm">{t('read.goneHint')}</p></div>
          : query.data ? <Report key={id} report={query.data} search={search} />
          : query.error ? <ErrorState error={query.error} onRetry={() => void query.refetch()} /> : <Skeleton className="h-64 w-full rounded-lg" />}
      </div>
    </ExplorerFrame>
  );
}

/** Two columns that each keep their cards, so nothing jumps while numbers change. An empty one leaves its room to the other. */
const COLUMN = 'min-w-0 flex-1 space-y-5 empty:hidden';

function Report({ report, search }: { report: ImportReport; search: ImportSearch }) {
  const { t, number, errorMessage } = useImportWords();
  const update = useSearchPart<ImportSearch>();
  const action = useMindAction();
  const status = useQuery(mindStatusQuery).data;
  const list = useRef<HTMLElement>(null);
  const [opened, setOpened] = useState(false);
  const { source, files, state, look } = report;
  const waiting = files.waiting ?? 0;
  const started = useCameBack(report.undone);
  const running = status?.settings.running ?? true;
  // Records are connected after every source was read, in the same pass.
  const linking = state === 'idle' && report.readAt !== null && report.readAt > (status?.lastPass?.at ?? 0) && Boolean(status && status.phase !== 'idle' && status.phase !== 'paused');
  const first = source.scannedAt === null && state !== 'stopped';
  // Once paused, only the file being read is finished, so the page no longer says that files are read.
  const live = running && !source.paused && (linking || first || (state === 'reading' && waiting > 0));

  const outcome = useQuery(importOutcomeQuery(source.id, !live)).data;
  // While files are read the page stays short: the list waits until someone asks for it.
  const listed = !live || opened || Boolean(search.state || search.reason || search.folder || search.kind || search.q);
  const nothing = { state: undefined, reason: undefined, folder: undefined, kind: undefined, q: undefined };
  const show = (part: Partial<ImportSearch>) => {
    setOpened(true);
    update({ ...nothing, ...part });
    list.current?.scrollIntoView({ block: 'start' });
    list.current?.focus({ preventScroll: true });
  };
  const send = (path: string, method?: string, body?: unknown) => action.mutateAsync({ path: `sources/${source.id}${path}`, method, body });
  /** Reads files again now, even while the source is paused. The action shows its own errors. */
  const retry = async (only: { reason?: string; path?: string }) => {
    try {
      if (source.paused) await send('', 'PATCH', { paused: false });
      await send('/retry', 'POST', only);
      await action.mutateAsync({ path: 'run' });
    } catch { /* Shown by the action. */ }
  };
  return <>
    <Head report={report} />
    {report.undone ? <UndoneNotice source={source} undone={report.undone} onStart={started} /> : <Notices report={report} running={running} />}
    {source.error && source.error !== 'mind_truncated' && <p role="alert" className="rounded-lg border border-destructive/40 bg-card p-4 text-sm">{errorMessage(new ApiError(source.error))}</p>}
    {live ? <ImportProgress report={report} linking={linking} onShow={(item) => show({ state: item })} />
      : files.done + files.skipped + files.failed > 0 ? <Result report={report} outcome={outcome} onShow={show} />
      : source.scannedAt !== null && !source.error && <p className="rounded-lg border bg-card p-4 text-muted-foreground text-sm">{t('read.nothing')}</p>}
    <div className="flex flex-col gap-5 lg:flex-row">
      <div className={COLUMN}>
      {!live && outcome && <StillOpen source={source.id} outcome={outcome} files={files} onShow={show} />}
      {report.reasons.length > 0 && <Card title={t('read.why')}>
        <ul className="divide-y text-sm">
          {report.reasons.map((item) => <Reason key={`${item.state} ${item.reason}`} item={item} busy={action.isPending || source.undone} onShow={() => show({ state: item.state, reason: item.reason })} onRetry={() => void retry({ reason: item.reason })} />)}
          {files.cut > 0 && <Line text={t('read.state.cut')} n={number(files.cut)}><ShowFiles onClick={() => show({ state: 'cut' })} name={t('read.state.cut')} /></Line>}
        </ul>
      </Card>}
      {report.latest.length > 0 && <Latest report={report} />}
      {!live && <EachLook id={source.id} />}
      </div>
      <div className={COLUMN}>
      {!live && outcome && <ConnectedWith outcome={outcome} />}
      {report.folders.length > 1 && <Folders report={report} onShow={(folder) => show({ folder })} />}
      {look && <PassedOver look={look} />}
      </div>
    </div>
    {files.done + files.skipped + files.failed + files.missing + waiting > 0 && <section ref={list} tabIndex={-1} aria-labelledby="import-files" className="scroll-mt-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 id="import-files" className="font-semibold text-base">{t('read.list')}</h3>
        {live && <Button size="sm" variant="outline" aria-expanded={listed} onClick={() => { setOpened(!listed); if (listed) update(nothing); }}>{t(listed ? 'read.hideFiles' : 'auto.cutShow')}</Button>}
      </div>
      {listed && <ImportFileList report={report} search={search} onChange={update} onRetry={(path) => void retry({ path })} busy={action.isPending || source.undone} />}
    </section>}
  </>;
}

function Head({ report: { source, records, undone } }: { report: ImportReport }) {
  const { t } = useImportWords();
  const dates = useDates();
  const navigate = useNavigate();
  const action = useMindAction();
  const [leaving, setLeaving] = useState(false);
  const Icon = source.kind === 'folder' ? Folder : FileArchive;
  return (
    <header className="flex flex-wrap items-start gap-3">
      <span className="grid size-10 shrink-0 place-content-center rounded-lg bg-muted text-muted-foreground"><Icon aria-hidden="true" className="size-5" /></span>
      <div className="min-w-0 flex-1 basis-56">
        <h2 className="truncate font-semibold text-xl" title={source.name}>{source.name}</h2>
        <p className="text-muted-foreground text-sm [overflow-wrap:anywhere]">{source.path}</p>
        {source.scannedAt && <p className="text-muted-foreground text-sm">{t('read.last', { time: dates.full(source.scannedAt, 'minutes') })}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="ghost" disabled={Boolean(undone?.back)} onClick={() => setLeaving(true)}><Unplug aria-hidden="true" />{t('auto.remove')}</Button>
        {records > 0 && !source.undone && <UndoImport source={source} />}
        {!source.undone && <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate({ path: `sources/${source.id}`, method: 'PATCH', body: { paused: !source.paused } })}>
          {source.paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}{t(source.paused ? 'auto.resume' : 'auto.pause')}</Button>}
        {records > 0 && <Button asChild size="sm"><Link to="/explorer" search={{ f: { [SOURCE]: { in: [source.id] } } }}><Layers aria-hidden="true" />{t('read.see')}</Link></Button>}
      </div>
      <DisconnectSource source={source} open={leaving} onOpenChange={setLeaving} onDone={() => void navigate({ to: '/explorer/sources' })} />
    </header>
  );
}

function Notices({ report: { source, files, look }, running }: { report: ImportReport; running: boolean }) {
  const { t, number } = useImportWords();
  const save = useMindSettings();
  if (running && !source.paused) return null;
  const left = files.waiting ?? 0;
  const key = source.paused ? left ? 'read.pausedLeft' : 'read.paused' : left ? 'read.allPausedLeft' : 'read.allPaused';
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted px-4 py-3 text-sm">
      <Pause aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1 basis-48">{t(key, { n: number(left) })}{!look && ` ${t('read.notLooked')}`}</p>
      {!running && <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => save.mutate({ running: true })}><Play aria-hidden="true" />{t('read.resumeAll')}</Button>}
    </div>
  );
}

/** What came of it in one sentence, made of counted numbers only. */
function Result({ report, outcome, onShow }: { report: ImportReport; outcome?: ImportOutcome; onShow: (part: Partial<ImportSearch>) => void }) {
  const { t, number, files: words, records, links } = useImportWords();
  const { files, connected } = report;
  const all = files.done + files.skipped + files.failed + (files.waiting ?? 0);
  const values = { files: words(all), done: number(files.done), records: records(files.done) };
  const part = files.done < all;
  return (
    <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-5">
      <div className="space-y-1">
        <p className="text-balance font-semibold text-xl sm:text-2xl">{connected?.links ? t(part ? 'read.resultPartLinks' : 'read.resultLinks', { ...values, links: links(connected.links) }) : t(part ? 'read.resultPart' : 'read.result', values)}</p>
        {connected && report.records > 0 && <p className="text-muted-foreground text-sm">{connected.records ? t('read.connected', { n: number(connected.records) }) : t('read.noLinks')}</p>}
      </div>
      <ReadBar thick parts={{ done: files.done, skipped: files.skipped, failed: files.failed, waiting: files.waiting ?? 0 }} />
      <ReadLegend report={report} onShow={(state) => onShow({ state })} />
      {outcome && <div className="border-t pt-4"><ImportFlow outcome={outcome} onShow={onShow} /></div>}
    </section>
  );
}

const Line = ({ text, n, children }: { text: string; n: string; children: ReactNode }) => (
  <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 first:pt-0 last:pb-0">
    <p className="min-w-0 flex-1 basis-40">{text}</p><span className="font-medium tabular-nums">{n}</span><span className="-mr-2 flex">{children}</span>
  </li>
);
function ShowFiles({ onClick, name }: { onClick: () => void; name: string }) {
  const { t } = useImportWords();
  return <Button size="sm" variant="ghost" className="h-8 px-2" aria-label={`${t('auto.cutShow')}: ${name}`} onClick={onClick}>{t('auto.cutShow')}</Button>;
}
function Reason({ item, busy, onShow, onRetry }: { item: ImportReport['reasons'][number]; busy: boolean; onShow: () => void; onRetry: () => void }) {
  const { t, number, why } = useImportWords();
  const name = why(item.reason);
  return <Line text={name} n={number(item.n)}>
    {!FINAL.includes(item.reason) && <Button size="sm" variant="ghost" className="h-8 px-2" disabled={busy} aria-label={`${t('auto.retry')}: ${name}`} onClick={onRetry}><RotateCw aria-hidden="true" />{t('auto.retry')}</Button>}
    <ShowFiles name={name} onClick={onShow} />
  </Line>;
}

const FOLDERS = 8;
function Folders({ report, onShow }: { report: ImportReport; onShow: (folder: string) => void }) {
  const { t, number } = useImportWords();
  const [all, setAll] = useState(false);
  const shown = all ? report.folders : report.folders.slice(0, FOLDERS);
  return (
    <Card title={t('read.byFolder')} hint={t('read.state.done')}>
      <ul className="space-y-1">
        {shown.map((item) => {
          const total = item.done + item.skipped + item.failed + item.waiting;
          return <li key={item.name}><button type="button" className="-mx-2 block w-[calc(100%+1rem)] space-y-1.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent" onClick={() => onShow(item.name)}>
            <span className="flex justify-between gap-3"><span className="truncate" title={item.name === NO_FOLDER ? undefined : item.name}>{item.name === NO_FOLDER ? t('read.noFolder') : item.name}</span><span className="shrink-0 text-muted-foreground tabular-nums">{item.waiting === total ? t('read.folderWaiting', { n: number(total) }) : t('read.of', { done: number(item.done), total: number(total) })}</span></span>
            <ReadBar parts={item} />
          </button></li>;
        })}
      </ul>
      {!all && report.folders.length > FOLDERS && <Button size="sm" variant="ghost" className="mt-2 -ml-2" onClick={() => setAll(true)}>{t('read.moreFolders', { n: number(report.folders.length - FOLDERS) })}</Button>}
    </Card>
  );
}

function Latest({ report }: { report: ImportReport }) {
  const { t } = useImportWords();
  return (
    <Card title={t('read.latest')} hint={t('read.latestHint')}>
      <ul className="divide-y">
        {report.latest.map(({ path, record, topics }) => <li key={path} className="min-w-0 py-2 text-sm first:pt-0 last:pb-0">
          <RecordLink record={record} className="min-h-6" />
          <p className="truncate pl-5 text-muted-foreground text-xs" title={path}>{path}</p>
          {topics && <p className="truncate pl-5 text-muted-foreground text-xs" title={topics}>{t('read.topics', { topics })}</p>}
        </li>)}
      </ul>
    </Card>
  );
}

/** What was passed over, so that nothing is missing without a word. */
function PassedOver({ look }: { look: NonNullable<ImportReport['look']> }) {
  const { t, number } = useImportWords();
  const lines = [
    ...(['locked', 'twice', 'own', 'deep'] as const).map((key) => ({ key, ...look[key] })),
    ...(['over', 'secret', 'hidden', 'links'] as const).map((key) => ({ key, n: look[key], names: [] as string[] })),
  ].filter(({ n }) => n > 0);
  if (!lines.length) return null;
  return (
    <Card title={t('read.passed')} hint={t('read.passedHint')}>
      <ul className="space-y-2 text-sm">
        {lines.map(({ key, n, names }) => <li key={key}>
          <p>{t(`read.passed.${key}`, { n: number(n) })}</p>
          {names.length > 0 && <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">{n > names.length ? t('read.names', { names: names.join(', '), n: number(n - names.length) }) : names.join(', ')}</p>}
        </li>)}
      </ul>
    </Card>
  );
}
