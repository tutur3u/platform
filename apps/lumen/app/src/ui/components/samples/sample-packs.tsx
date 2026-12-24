import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Film, FileText, FolderOpen, FolderTree, Image, Info, Play, Trash2 } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@tuturuuu/ui/dialog';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { SAMPLE_TYPES, type SampleList, type SampleLoaded } from '../../../samples/types';
import { api, ApiError } from '../../api';
import { useI18n } from '../../i18n';
import { sampleFilesQuery, samplesQuery, useSampleHere } from '../../samples-api';
import { ErrorState } from '../error-state';
import { searchFirst } from '../files/file-preview';
import { filesize } from '../local-job-progress';
import { projectHref } from '../project-settings';
import { DownloadAll, DownloadButton, DownloadState } from './pack-download';
import { PackExplorer } from './pack-explorer';
import { filmed, nameOf, pictured } from './pack-file';
import { SaveButton, SaveResult, useSavePacks } from './save-pack';

type Pack = SampleList['packs'][number];
const total = (pack: Pack) => Object.values(pack.files).reduce((sum, n) => sum + n, 0);
const iconOf = (path: string) => pictured(path) ? Image : filmed(path) ? Film : FileText;

/** The collections of made-up files that come with Lumen: choose one, look into it, and open it as a project of its own. */
export function SamplePacks({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useI18n();
  const [chosen, setChosen] = useState<string>();
  const packs = useQuery({ ...samplesQuery, enabled: open });
  const pack = packs.data?.packs.find(({ id }) => id === chosen);
  const top = useRef<HTMLDivElement>(null);
  /** A file is opened elsewhere, which takes the keyboard along. */
  const leaving = useRef(false);
  const change = (next: boolean) => { onOpenChange(next); if (!next) setChosen(undefined); };
  useEffect(() => { top.current?.scrollTo(0, 0); }, [chosen]);
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="flex max-h-[94dvh] flex-col gap-0 p-0 sm:max-w-3xl" onEscapeKeyDown={searchFirst}
        onCloseAutoFocus={(event) => { if (leaving.current) event.preventDefault(); leaving.current = false; }}>
        <div ref={top} className="min-h-0 space-y-5 overflow-y-auto p-5 sm:p-6">
          {pack ? <PackDetail key={pack.id} pack={pack} back={() => setChosen(undefined)} leave={() => { leaving.current = true; change(false); }} /> : <>
            <div className="space-y-1.5 pr-8">
              <DialogTitle>{t('samples.title')}</DialogTitle>
              <DialogDescription>{t('samples.body')}</DialogDescription>
            </div>
            {packs.error ? <ErrorState error={packs.error} onRetry={() => void packs.refetch()} />
              : packs.data && <>
                <ul className="grid gap-3 sm:grid-cols-2">{packs.data.packs.map((item) => <li key={item.id}><PackCard pack={item} onChoose={() => setChosen(item.id)} /></li>)}</ul>
                <DownloadAll packs={packs.data.packs} />
                <SaveAll packs={packs.data.packs} />
              </>}
          </>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SaveAll({ packs }: { packs: Pack[] }) {
  const save = useSavePacks(packs, true);
  return <div className="space-y-2"><SaveButton save={save} all className="-ml-2" /><SaveResult save={save} /></div>;
}

function PackCard({ pack, onChoose }: { pack: Pack; onChoose: () => void }) {
  const { t, language } = useI18n();
  return (
    <div className="flex h-full flex-col rounded-xl border bg-card">
      <button type="button" onClick={onChoose} className="flex w-full flex-1 flex-col gap-1.5 rounded-xl p-4 pb-3 text-left transition-colors hover:bg-accent">
        <span className="flex w-full items-center gap-2 font-medium"><span className="min-w-0 flex-1">{pack.name[language]}</span>{pack.project && <Badge variant="secondary">{t(pack.unfinished ? 'samples.half' : 'samples.there')}</Badge>}
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /></span>
        <span className="whitespace-pre-line text-muted-foreground text-sm">{pack.story[language]}</span>
        <span className="mt-auto pt-1 text-muted-foreground text-xs tabular-nums">{pack.here ? t('samples.size', { n: total(pack).toLocaleString(language), size: filesize(pack.unpacked, language) }) : t('samples.get.size', { n: total(pack).toLocaleString(language), size: filesize(pack.bytes, language) })}</span>
      </button>
      {!pack.unfinished && <div className="px-4 pb-4"><TryPack pack={pack} small /></div>}
    </div>
  );
}

/** With this many files read there is enough to look at and to ask about. The others follow while the project is open. */
const USEFUL = 12;
/** A person who waited so long may open it as it is. */
const PATIENCE = 15_000;

/** One press makes the project, reads the files and opens it. The same button says how far it is, and opens it from then on. */
function TryPack({ pack, small, children }: { pack: Pack; small?: boolean; children?: ReactNode }) {
  const { t, language, errorMessage } = useI18n();
  const client = useQueryClient();
  const { root } = useSampleHere();
  const [gone, setGone] = useState(false);
  const load = useMutation({
    mutationFn: (again: boolean) => api<SampleLoaded>(`/api/samples/${pack.id}/load`, { method: 'POST', body: { locale: language, ...(again && { again }) } }),
    onSettled: () => client.invalidateQueries({ queryKey: samplesQuery.queryKey, exact: true }),
  });
  // The list says how far a download is, from its beginning on.
  useQuery({ ...samplesQuery, enabled: load.isPending && !pack.here, refetchInterval: 300 });
  const project = load.data?.project ?? (pack.unfinished ? undefined : pack.project);
  const { data } = useQuery({ ...sampleFilesQuery(pack.id, 700), enabled: Boolean(project) && (pack.here || load.isSuccess) });
  const readable = data?.files.filter(({ read }) => read) ?? [];
  const waiting = readable.filter((file) => file.waiting).length;
  const records = readable.filter(({ record }) => record).length;
  const reading = Boolean(project) && waiting > 0;
  const ready = Boolean(load.isSuccess && data?.project === project && (!waiting || records >= USEFUL));
  const go = (page: string) => { setGone(true); window.location.assign(projectHref(project!, root, page)); };
  // The page with questions to try.
  useEffect(() => { if (ready && !gone) go('/chat'); }, [ready, gone]);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!load.isSuccess) return;
    const timer = setTimeout(() => setWaited(true), PATIENCE);
    return () => clearTimeout(timer);
  }, [load.isSuccess]);
  // Until there is something to see the button only says how far it is, so a second press opens nothing empty.
  // It stays reachable, so the keyboard is still on it once it says Open.
  const busy = load.isPending || load.isSuccess && !ready && !waited;
  const count = data?.project ? t('samples.pack.reading', { n: (readable.length - waiting).toLocaleString(language), all: readable.length.toLocaleString(language) }) : t('samples.making');
  const size = small ? 'sm' as const : 'default' as const;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size={size} variant={small ? 'secondary' : 'default'} className="tabular-nums aria-disabled:opacity-70 max-sm:w-full" aria-disabled={busy || gone || undefined}
          onClick={() => { if (busy || gone) return; if (project) go(load.isSuccess ? '/chat' : '/home'); else load.mutate(false); }}>
          {project && !busy ? <FolderOpen aria-hidden="true" /> : <Play aria-hidden="true" />}
          {busy ? count : t(project ? 'samples.pack.open' : pack.unfinished ? 'samples.continue' : 'samples.pack.try')}
        </Button>
        {!project && pack.unfinished && <Button type="button" variant="outline" className="max-sm:w-full" disabled={busy} onClick={() => load.mutate(true)}><Trash2 aria-hidden="true" />{t('samples.again')}</Button>}
        {children}
      </div>
      {(busy || reading) && <p role="status" className={busy ? 'sr-only' : 'text-muted-foreground text-sm tabular-nums'}>{count}</p>}
      {/* Going on with a download opens the pack only when that was asked for. */}
      {!project && <DownloadState pack={pack} again={load.error ? () => load.mutate(false) : undefined} />}
      {load.error && !(load.error instanceof ApiError && load.error.code.startsWith('sample_download_')) && <p role="alert" className="text-destructive text-sm">{errorMessage(load.error)}</p>}
    </div>
  );
}

function PackDetail({ pack, back, leave }: { pack: Pack; back: () => void; leave: () => void }) {
  const { t, language } = useI18n();
  /** The files in front of this window, from one of them or from the first. */
  const [looking, setLooking] = useState<{ open: boolean; start?: string }>({ open: false });
  const there = pack.project && !pack.unfinished;
  const save = useSavePacks([pack]);
  return (
    <>
      <div className="space-y-2 pr-8">
        <Button type="button" autoFocus size="sm" variant="ghost" className="-ml-2 h-8" onClick={back}><ChevronLeft aria-hidden="true" />{t('samples.all')}</Button>
        <DialogTitle className="text-xl">{pack.name[language]}</DialogTitle>
        <DialogDescription className="whitespace-pre-line">{pack.story[language]}</DialogDescription>
      </div>
      <div className="space-y-2">
        <TryPack pack={pack}>
          <Button type="button" variant="outline" className="max-sm:w-full" onClick={() => setLooking({ open: true })}><FolderTree aria-hidden="true" />{t('samples.pack.look')}</Button>
          <DownloadButton pack={pack} />
          <SaveButton save={save} className="max-sm:w-full" />
        </TryPack>
        <SaveResult save={save} />
        <p className="text-muted-foreground text-sm">{t(there ? 'samples.thereHint' : pack.unfinished ? 'samples.halfHint' : 'samples.loadHint')}</p>
      </div>
      <p role="note" className="flex items-start gap-2 rounded-lg bg-muted p-3 text-sm"><Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />{pack.notice?.[language] ?? t('samples.madeUp')}</p>
      <section aria-labelledby="sample-inside" className="space-y-2">
        <h3 id="sample-inside" className="font-semibold text-sm">{t('samples.inside')}</h3>
        <ul className="grid list-disc gap-x-6 gap-y-1 pl-5 text-sm sm:grid-cols-2">{pack.inside[language].map((line) => <li key={line}>{line}</li>)}</ul>
        <ul className="flex flex-wrap gap-1.5" aria-label={t('samples.types')}>
          {SAMPLE_TYPES.filter((type) => pack.files[type]).map((type) => <li key={type}><Badge variant="outline" className="font-normal tabular-nums">{type.toUpperCase()} {pack.files[type]!.toLocaleString(language)}</Badge></li>)}
        </ul>
        <p className="text-muted-foreground text-xs tabular-nums">{t('samples.size', { n: total(pack).toLocaleString(language), size: filesize(pack.unpacked, language) })}</p>
        {pack.unread.length > 0 && <p className="text-muted-foreground text-sm">{t('samples.unread', { types: new Intl.ListFormat(language).format(pack.unread.map((type) => type.toUpperCase())) })}</p>}
      </section>
      <section aria-labelledby="sample-look" className="min-w-0 space-y-2">
        <h3 id="sample-look" className="font-semibold text-sm">{t('samples.look')}</h3>
        <div className="flex flex-wrap gap-1.5">
          {pack.preview.map((path) => ({ path, Icon: iconOf(path) })).map(({ path, Icon }) => <Button key={path} type="button" size="sm" variant="outline" title={path} className="h-8 max-w-full"
            onClick={() => setLooking({ open: true, start: path })}><Icon aria-hidden="true" /><span className="truncate">{nameOf(path)}</span></Button>)}
          <Button type="button" size="sm" variant="ghost" className="h-8" onClick={() => setLooking({ open: true })}>{t('samples.pack.all', { n: total(pack).toLocaleString(language) })}</Button>
        </div>
        <PackExplorer pack={pack} {...looking} onClose={() => setLooking((now) => ({ ...now, open: false }))} onLeave={leave} />
      </section>
    </>
  );
}

/** The way to the collections from a page. Without any that can be opened it is not there. */
export function SampleOffer() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (!useQuery(samplesQuery).data?.packs.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border bg-card p-3">
      <div className="min-w-0 flex-1 basis-60">
        <p className="font-medium text-sm">{t('samples.offer')}</p>
        <p className="text-muted-foreground text-sm">{t('samples.offerHint')}</p>
      </div>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{t('samples.choose')}</Button>
      <SamplePacks open={open} onOpenChange={setOpen} />
    </div>
  );
}
