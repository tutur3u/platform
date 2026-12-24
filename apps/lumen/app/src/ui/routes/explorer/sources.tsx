import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { FileArchive, Folder, FolderOpen, Layers, Pause, Play, RotateCw, Unplug, Upload } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { ImportState } from '../../../mind/import-states';
import { BY_HAND, type Source } from '../../../mind/types';
import { ApiError } from '../../api';
import { CodeQuestions } from '../../components/code-questions';
import { DateText } from '../../components/date-text';
import { ErrorState } from '../../components/error-state';
import { RawDataView } from '../../components/raw-data-view';
import { RawDetailDialog } from '../../components/raw-detail';
import { SampleOffer } from '../../components/samples/sample-packs';
import { SourceIntake, useAddFiles } from '../../components/source-intake';
import { explorerSummaryQuery } from '../../explorer-api';
import { useI18n } from '../../i18n';
import { SOURCE } from '../../lib/explorer-query';
import { settles } from '../../lib/list-motion';
import { useSearchPart } from '../../lib/list-state';
import { sourcesQuery, useMindAction } from '../../mind-api';
import { DisconnectSource } from './disconnect-source';
import { ExplorerFrame } from './frame';
import { ImportResultCard } from './import-result';
import { ReadAgainLine } from './read-again';
import { SectionHead } from './section-head';
import type { SourcesSearch } from './search';
import { Dot, FileStates } from './status';
import { SourceProgress, UnreadFiles } from './unread-files';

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
  const byHand = Boolean(search.source || search.input || search.state || search.collection);
  const hand = useRef<HTMLElement>(null);
  const ready = Boolean(query.data && summary);
  useEffect(() => { if (ready && byHand) hand.current?.scrollIntoView({ block: 'start' }); }, [ready, byHand]);
  return (
    <ExplorerFrame tab="sources" collection={search.collection} search={search} intake={!search.input}>
      <div className="space-y-8">
      <ImportResultCard />
      <ReadAgainLine />
      <section aria-label={t('ex.connected')} className="space-y-3">
        <SectionHead title={t('ex.connected')} />
        {query.data && <SourceIntake compact={connected.length > 0} dataset={search.collection} />}
        <CodeQuestions />
        <UnreadFiles />
        <SampleOffer />
        {query.error ? <ErrorState error={query.error} onRetry={() => void query.refetch()} /> : !query.data ? <Skeleton className="h-64 w-full rounded-lg" /> : connected.length === 0
          ? <p className="text-muted-foreground text-sm">{t('auto.emptyHint')}</p>
          : <ul ref={settles} className="space-y-3">{connected.map((source) => <SourceCard key={source.id} source={source} records={summary?.sources[source.id]?.records} lastAt={summary?.sources[source.id]?.lastAt} />)}</ul>}
      </section>
      {/* How tall the part above is shows with its answer. Until then nothing stands below it that would have to move. */}
      {(query.data || query.error) && <section ref={hand} aria-labelledby="explorer-by-hand" className="scroll-mt-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 id="explorer-by-hand" className="font-semibold text-lg">{t('ex.byHand')}</h2>
            <p className="text-muted-foreground text-sm">{t('ex.byHandHint')}</p>
          </div>
          {Boolean(summary?.byHand) && <SeeRecords id={BY_HAND} n={summary!.byHand} />}
        </div>
        {uploads.length > 0 && <ul ref={settles} className="space-y-3">{uploads.map((source) => <SourceCard key={source.id} source={source} />)}</ul>}
        <RawDataView others={!ready || uploads.length > 0 || summary!.byHand > 0} collection={search.collection} state={search.state} onCollection={(collection) => update({ collection })} onState={(state) => update({ state })} onOpen={(input) => update({ input }, true)} />
      </section>}
      </div>
      <RawDetailDialog id={search.input} close={() => update({ input: undefined })} />
    </ExplorerFrame>
  );
}

function SeeRecords({ id, n }: { id: string; n: number }) {
  const { t, language } = useI18n();
  return <Button asChild size="sm" variant="outline"><Link to="/explorer" search={{ f: { [SOURCE]: { in: [id] } } }}><Layers aria-hidden="true" />{t('ex.seeRecords', { n: n.toLocaleString(language) })}</Link></Button>;
}

function SourceCard({ source, records, lastAt }: { source: Source; records?: number; lastAt?: number | null }) {
  const { t, language, errorMessage } = useI18n();
  const action = useMindAction();
  const add = useAddFiles();
  const chooser = useRef<HTMLInputElement>(null);
  const [leaving, setLeaving] = useState(false);
  const { failed, skipped, missing } = source.files;
  const upload = source.kind === 'upload';
  const Icon = source.kind === 'folder' ? Folder : FileArchive;

  const send = (path: string, method?: string, body?: unknown) => action.mutateAsync({ path, method, body });
  /** Reads the source again now, even when it or Autopilot is paused. The action shows its own errors. */
  const again = async (retry: boolean) => {
    try {
      if (source.paused) await send(`sources/${source.id}`, 'PATCH', { paused: false });
      if (retry) await send(`sources/${source.id}/retry`);
      await send('run');
    } catch { /* Shown by the action. */ }
  };
  const fix = (retry: boolean) => source.undone ? null : upload
    ? <Button size="sm" variant="outline" className="h-8" disabled={add.isPending} onClick={() => chooser.current?.click()}><Upload aria-hidden="true" />{t('ex.addAgain')}</Button>
    : <Button size="sm" variant="outline" className="h-8" disabled={action.isPending} onClick={() => void again(retry)}><RotateCw aria-hidden="true" />{t(source.paused ? 'ex.resumeRetry' : 'auto.retry')}</Button>;
  const show = (state?: ImportState) => <Button asChild size="sm" variant="ghost" className="h-8"><Link to="/explorer/sources/$sourceId" params={{ sourceId: source.id }} search={{ state }}>{t('auto.cutShow')}</Link></Button>;
  const partly = source.error === 'mind_truncated';
  return (
    <li className="min-w-0 space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 basis-48">
          <h3 className="truncate font-semibold" title={source.name}>{upload ? source.name : <Link to="/explorer/sources/$sourceId" params={{ sourceId: source.id }} className="rounded-sm underline-offset-2 hover:underline">{source.name}</Link>}</h3>
          <p className="truncate text-muted-foreground text-xs" title={upload ? undefined : source.path}>{upload ? t('auto.kind.upload') : source.path}</p>
        </div>
        {Boolean(records) && <SeeRecords id={source.id} n={records!} />}
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        {!upload && <Fact name={t('ex.lastRun')}>{source.scannedAt ? <DateText value={source.scannedAt} clock="minutes" /> : t('auto.unchecked')}{source.paused && ` · ${t(source.leaving ? 'undo.leaving' : source.undone ? 'undo.state' : 'auto.phase.paused')}`}</Fact>}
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
      <SourceProgress source={source} />
      <FileStates files={source.files} compact />
      <div className="-ml-2 flex flex-wrap gap-1">
        {!upload && <Button asChild size="sm" variant="ghost"><Link to="/explorer/sources/$sourceId" params={{ sourceId: source.id }}><FolderOpen aria-hidden="true" />{t('ex.openSource')}</Link></Button>}
        {!upload && !source.undone && <Button size="sm" variant="ghost" disabled={action.isPending} onClick={() => void send(`sources/${source.id}`, 'PATCH', { paused: !source.paused }).catch(() => {})}>
          {source.paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}{t(source.paused ? 'auto.resume' : 'auto.pause')}
        </Button>}
        <Button size="sm" variant="ghost" onClick={() => setLeaving(true)}><Unplug aria-hidden="true" />{t('auto.remove')}</Button>
      </div>
      {upload && <input ref={chooser} type="file" hidden onChange={(event) => { add.mutate([...event.target.files ?? []]); event.target.value = ''; }} />}
      <DisconnectSource source={source} open={leaving} onOpenChange={setLeaving} />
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
