import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Code, FileArchive, Folder, Layers, Pause, Play, RotateCw, Unplug } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { ImportReport } from '../../../mind/import-report';
import { NO_FOLDER } from '../../../mind/import-states';
import { ApiError } from '../../api';
import { useDates } from '../../components/date-text';
import { ErrorState } from '../../components/error-state';
import { RecordLink } from '../../components/record-link';
import { importOutcomeQuery, importReportQuery, mindStatusQuery, useMindChanged, useMindSettings, useSourceActions } from '../../import-page-api';
import { counted } from '../../lib/counted';
import { SOURCE } from '../../lib/explorer-query';
import { momentOf } from '../../lib/import-path';
import { useSearchPart } from '../../lib/list-state';
import { DisconnectSource } from './disconnect-source';
import { ExplorerFrame } from './frame';
import { ImportCode } from './import-code';
import { ImportFileList } from './import-files';
import { ImportNow, InWork } from './import-live';
import { ConnectedWith, StillOpen } from './import-outcome';
import { Card, FINAL, ReadBar, useImportWords } from './import-parts';
import { EachLook } from './import-runs';
import { DoneBy } from './import-steps';
import { KeepFolderCopy } from './keep-folder';
import { PictureSwitch } from './picture-switch';
import type { ImportSearch } from './search';
import { UndoImport, UndoneNotice, useCameBack } from './undo-import';

/** One folder or zip: what Lumen does with it now, what came of it and what did not. */
export function ImportPage({ id, search }: { id: string; search: ImportSearch }) {
  const { t } = useImportWords();
  const query = useQuery(importReportQuery(id));
  const gone = query.error instanceof ApiError && query.error.code === 'not_found';
  const navigate = useNavigate();
  const changed = useMindChanged();
  const [leaving, setLeaving] = useState(false);
  // The person disconnected it here and its last records are gone, so the page leads where disconnecting always does.
  const left = gone && (leaving || Boolean(query.data?.undone?.leaving));
  useEffect(() => { if (left) { void changed(); void navigate({ to: '/explorer/sources', replace: true }); } }, [left]);
  return (
    <ExplorerFrame tab="sources" search={search} intake={false}>
      <div className="space-y-5">
        <Link to="/explorer/sources" className="-ml-1 inline-flex min-h-6 items-center gap-1 rounded-sm text-muted-foreground text-sm hover:text-foreground">
          <ChevronLeft aria-hidden="true" className="size-4" />{t('read.back')}</Link>
        {gone ? <div className="space-y-1"><h2 className="font-semibold text-lg">{t('read.gone')}</h2><p className="text-muted-foreground text-sm">{t('read.goneHint')}</p></div>
          : query.data ? <Report key={id} report={query.data} search={search} onLeaving={() => setLeaving(true)} />
          : query.error ? <ErrorState error={query.error} onRetry={() => void query.refetch()} /> : <Skeleton className="h-64 w-full rounded-lg" />}
      </div>
    </ExplorerFrame>
  );
}

/** Two columns that each keep their cards, so nothing jumps while numbers change. An empty one leaves its room to the other. */
const COLUMN = 'min-w-0 flex-1 space-y-5 empty:hidden';

function Report({ report, search, onLeaving }: { report: ImportReport; search: ImportSearch; onLeaving: () => void }) {
  const { t, number, errorMessage } = useImportWords();
  const update = useSearchPart<ImportSearch>();
  const status = useQuery(mindStatusQuery).data;
  const list = useRef<HTMLElement>(null);
  const [opened, setOpened] = useState(false);
  const { source, files, state, look } = report;
  const actions = useSourceActions(source.id);
  const waiting = files.waiting ?? 0;
  const started = useCameBack(report);
  const running = status?.settings.running ?? true;
  // Records are connected after every source was read, in the same pass.
  const linking = state === 'idle' && report.readAt !== null && report.readAt > (status?.lastPass?.at ?? 0) && Boolean(status && status.phase !== 'idle' && status.phase !== 'paused');
  // Once paused, only the file being read is finished, so the page no longer says that files are read.
  const moment = momentOf(report, running, linking);
  const live = moment !== 'over' && moment !== 'stopped';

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
  /** Asks for something and looks again now, even while the source is paused. The action shows its own errors. */
  const again = async (ask: () => Promise<unknown>, look = actions.look) => {
    try {
      if (source.paused) await actions.pause(false);
      await ask();
      await look();
    } catch { /* Shown by the action. */ }
  };
  const retry = (only: { reason?: string; path?: string }) => again(() => actions.retry(only));
  const readCode = () => void again(actions.readCode, actions.lookAsked);
  /** Only this one file is read or closed. A paused source stays paused, and no look is started. */
  const allow = (path: string, allowed: boolean, again = false) => actions.allow(path, allowed, again).catch(() => {});
  const anyway = (path: string) => actions.readAnyway(path).catch(() => {});
  const code = <ImportCode report={report} busy={actions.busy} paused={!running} onRead={readCode} />;
  return <>
    <Head report={report} steady={moment === 'over'} onLeaving={onLeaving} />
    {report.undone ? <UndoneNotice source={source} undone={report.undone} onStart={started} /> : (moment !== 'stopped' || !running) && <Notices report={report} running={running} />}
    {source.error && source.error !== 'mind_truncated' && <p role="alert" className="rounded-lg border border-destructive/40 bg-card p-4 text-sm">{errorMessage(new ApiError(source.error))}</p>}
    {/* A question comes before the numbers, which would look as if the code had been skipped. */}
    {report.code.asks && code}
    {!(source.error && !files.done && !waiting) && <ImportNow report={report} outcome={outcome} moment={moment} running={running} onShow={show} />}
    {!report.code.asks && code}
    {!source.undone && !report.undone && <PictureSwitch source={source} preparing={status?.preparing === true} />}
    {!source.undone && !report.undone && <KeepFolderCopy source={source.id} reading={live} />}
    <div className="flex flex-col gap-5 lg:flex-row">
      <div className={COLUMN}>
      {!live && outcome && <StillOpen source={source.id} outcome={outcome} files={files} onShow={show} />}
      {moment === 'reading' && <InWork report={report} onShow={show} />}
      {moment !== 'reading' && report.reasons.length + report.closed > 0 && <Card title={t('read.why')}>
        <ul className="divide-y text-sm">
          {report.reasons.map((item) => <Reason key={`${item.state} ${item.reason}`} item={item} busy={actions.busy || source.undone} onShow={() => show({ state: item.state, reason: item.reason })} onRetry={() => void retry({ reason: item.reason })} onCode={readCode} />)}
          {files.cut > 0 && <Line text={t('read.state.cut')} n={number(files.cut)}><ShowFiles onClick={() => show({ state: 'cut' })} name={t('read.state.cut')} /></Line>}
          {report.closed > 0 && <Line text={t('read.secret.closedNow')} n={number(report.closed)}><ShowFiles onClick={() => show({ state: 'done', reason: 'mind_secret' })} name={t('read.secret.closedNow')} /></Line>}
        </ul>
      </Card>}
      {moment !== 'reading' && report.latest.length > 0 && <Latest report={report} />}
      {!live && <EachLook id={source.id} />}
      </div>
      <div className={COLUMN}>
      {!live && outcome && <ConnectedWith outcome={outcome} />}
      <DoneBy report={report} />
      {report.folders.length > 1 && <Folders report={report} over={moment === 'over' && (!source.error || source.error === 'mind_truncated')} onShow={(folder) => show({ folder })} />}
      {look && <PassedOver look={look} />}
      </div>
    </div>
    {files.done + files.skipped + files.failed + files.missing + files.unneeded + waiting > 0 && <section ref={list} tabIndex={-1} aria-labelledby="import-files" className="scroll-mt-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 id="import-files" className="font-semibold text-base">{t('read.list')}</h3>
        {live && <Button size="sm" variant="outline" aria-expanded={listed} onClick={() => { setOpened(!listed); if (listed) update(nothing); }}>{t(listed ? 'read.hideFiles' : 'auto.cutShow')}</Button>}
      </div>
      {listed && <ImportFileList report={report} search={search} onChange={update} onRetry={(path) => void retry({ path })} onAllow={(path, allowed, again) => void allow(path, allowed, again)} onAnyway={(path) => void anyway(path)} busy={actions.busy || source.undone} />}
      {files.unneeded > 0 && search.state !== 'unneeded' && <button type="button" className="rounded-sm text-left text-muted-foreground text-sm underline-offset-2 hover:underline" onClick={() => show({ state: 'unneeded' })}>{t(counted('read.unneeded', files.unneeded), { n: number(files.unneeded) })}</button>}
    </section>}
  </>;
}

/** `steady` when nothing is read now: until then Stop and Continue stand beside the sentence. */
function Head({ report: { source, records, undone }, steady, onLeaving }: { report: ImportReport; steady: boolean; onLeaving: () => void }) {
  const { t } = useImportWords();
  const dates = useDates();
  const navigate = useNavigate();
  const actions = useSourceActions(source.id);
  const [leaving, setLeaving] = useState(false);
  const Icon = source.kind === 'folder' ? Folder : FileArchive;
  return (
    <header className="flex flex-wrap items-start gap-3">
      <span className="grid size-10 shrink-0 place-content-center rounded-lg bg-muted text-muted-foreground"><Icon aria-hidden="true" className="size-5" /></span>
      <div className="min-w-0 flex-1 basis-56">
        <h2 className="truncate font-semibold text-xl" title={source.name}>{source.name}</h2>
        {/* A zip that was sent to Lumen lies in Lumen's own folder under another name, which tells a person nothing. */}
        {(source.kind === 'folder' || source.path.endsWith(source.name)) && <p className="text-muted-foreground text-sm [overflow-wrap:anywhere]">{source.path}</p>}
        {source.scannedAt && <p className="text-muted-foreground text-sm">{t('read.last', { time: dates.full(source.scannedAt, 'minutes') })}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="ghost" disabled={Boolean(undone?.back ?? undone?.going)} onClick={() => setLeaving(true)}><Unplug aria-hidden="true" />{t('auto.remove')}</Button>
        {records > 0 && !source.undone && <UndoImport source={source} />}
        {!source.undone && steady && <Button size="sm" variant="outline" disabled={actions.busy} onClick={() => void actions.pause(!source.paused).catch(() => {})}>
          {source.paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}{t(source.paused ? 'auto.resume' : 'auto.pause')}</Button>}
        {records > 0 && <Button asChild size="sm" variant="outline"><Link to="/explorer" search={{ f: { [SOURCE]: { in: [source.id] } } }}><Layers aria-hidden="true" />{t('read.see')}</Link></Button>}
      </div>
      <DisconnectSource source={source} open={leaving} onOpenChange={setLeaving} onDone={() => void navigate({ to: '/explorer/sources' })} onBegun={onLeaving} />
    </header>
  );
}

/** What stands still, and why. Autopilot as a whole goes before this source, for nothing is read until it goes on. */
function Notices({ report: { source, files, look }, running }: { report: ImportReport; running: boolean }) {
  const { t, number } = useImportWords();
  const save = useMindSettings();
  if (running && !source.paused) return null;
  const left = files.waiting ?? 0;
  const key = running ? left ? 'read.pausedLeft' : 'read.paused' : left ? 'read.allPausedLeft' : 'read.allPaused';
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted px-4 py-3 text-sm">
      <Pause aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1 basis-48">{t(key, { n: number(left) })}{!look && ` ${t('read.notLooked')}`}</p>
      {!running && <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => save.mutate({ running: true })}><Play aria-hidden="true" />{t('read.resumeAll')}</Button>}
    </div>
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
function Reason({ item, busy, onShow, onRetry, onCode }: { item: ImportReport['reasons'][number]; busy: boolean; onShow: () => void; onRetry: () => void; onCode: () => void }) {
  const { t, number, why } = useImportWords();
  const name = why(item.reason);
  return <Line text={name} n={number(item.n)}>
    {!FINAL.includes(item.reason) && <Button size="sm" variant="ghost" className="h-8 px-2" disabled={busy} aria-label={`${t('auto.retry')}: ${name}`} onClick={onRetry}><RotateCw aria-hidden="true" />{t('auto.retry')}</Button>}
    {item.reason === 'mind_code' && <Button size="sm" variant="ghost" className="h-8 px-2" disabled={busy} onClick={onCode}><Code aria-hidden="true" />{t('read.code')}</Button>}
    <ShowFiles name={name} onClick={onShow} />
  </Line>;
}

const FOLDERS = 8;
/** How far each folder is. After a restart nobody knows what still waits, so no total and no full bar is shown until it is counted again. */
function Folders({ report, over, onShow }: { report: ImportReport; over: boolean; onShow: (folder: string) => void }) {
  const { t, number } = useImportWords();
  const [all, setAll] = useState(false);
  const shown = all ? report.folders : report.folders.slice(0, FOLDERS);
  return (
    <Card title={t('read.byFolder')} hint={t('read.state.done')}>
      {!over && report.files.waiting === null && <p className="mb-2 text-muted-foreground text-sm">{t('read.foldersUnknown')}</p>}
      <ul className="space-y-1">
        {shown.map((item) => {
          const total = item.done + item.skipped + item.failed + (item.waiting ?? 0);
          const known = over || item.waiting !== null;
          return <li key={item.name}><button type="button" className="-mx-2 block w-[calc(100%+1rem)] space-y-1.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent" onClick={() => onShow(item.name)}>
            <span className="flex justify-between gap-3"><span className="truncate" title={item.name === NO_FOLDER ? undefined : item.name}>{item.name === NO_FOLDER ? t('read.noFolder') : item.name}</span><span className="shrink-0 text-muted-foreground tabular-nums">{!known ? t('read.folderSoFar', { n: number(item.done) }) : item.waiting === total ? t('read.folderWaiting', { n: number(total) }) : t('read.of', { done: number(item.done), total: number(total) })}</span></span>
            {known && <ReadBar parts={{ ...item, waiting: item.waiting ?? 0 }} />}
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
    ...(['locked', 'twice', 'own', 'made', 'ignored', 'unfollowed', 'deep'] as const).map((key) => ({ key, folders: look[key].n, ...look[key] })),
    ...(['over', 'hidden', 'links'] as const).map((key) => ({ key, n: look[key], folders: 0, names: [] as string[] })),
  ].filter(({ n }) => n > 0);
  if (!lines.length) return null;
  return (
    <Card title={t('read.passed')} hint={t('read.passedHint')}>
      <ul className="space-y-2 text-sm">
        {lines.map(({ key, n, names, folders }) => <li key={key}>
          <p>{t(`read.passed.${key}`, { n: number(n) })}</p>
          {names.length > 0 && <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">{folders > names.length ? t('read.names', { names: names.join(', '), n: number(folders - names.length) }) : names.join(', ')}</p>}
        </li>)}
      </ul>
    </Card>
  );
}
