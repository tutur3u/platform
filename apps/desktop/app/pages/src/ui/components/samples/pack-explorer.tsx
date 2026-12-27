import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileText, Film, Folder, FolderOpen, Image, List, MessageSquarePlus, Music, Sheet } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LIBRARY } from '../../../mind/types';
import { tableKind } from '../../../previews/kinds';
import type { SampleFile, SampleList } from '../../../samples/types';
import { useI18n } from '../../i18n';
import { downloadBlob } from '../../lib/download';
import { extensionOf, filesFor, foldersOf, openRows, treeOf, type TreeRow } from '../../lib/file-tree';
import { leaveAbout, sampleBytesQuery, sampleFilesQuery, usePackGone, useSampleHere } from '../../samples-api';
import { chatAbout } from '../../window-chat';
import { ErrorState } from '../error-state';
import { FileNote, searchFirst } from '../files/file-preview';
import { filesize } from '../local-job-progress';
import { projectHref } from '../project-settings';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../single-line-select';
import { DownloadFirst } from './pack-download';
import { filmed, heard, nameOf, PackFile, pictured } from './pack-file';
import './pack-explorer.css';

type Pack = SampleList['packs'][number];
const ANY = 'any';
/** With this many files or fewer, every folder starts open. */
const FEW = 50;
/** Holding an arrow key down passes files by without opening each of them. */
const PASSING = 80;
const markOf = (path: string) => pictured(path) ? Image : filmed(path) ? Film : heard(path) ? Music : tableKind(path) ? Sheet : FileText;

/** Every file of a pack in front of the page, before and after it is a project. Looking makes no project and sends nothing. */
export function PackExplorer({ pack, open, start, onClose, onLeave = onClose }: {
  pack: Pack; open: boolean; /** The file to begin with. */ start?: string; onClose: () => void;
  /** Before something of it is opened behind this window. */
  onLeave?: () => void;
}) {
  const { t, language } = useI18n();
  const next = useRef<() => void>(undefined);
  const leave = (then: () => void) => { next.current = then; onLeave(); };
  usePackGone(open);
  /** They were here in this window, so nobody asked for a download when they are not any more. */
  const [had, setHad] = useState(false);
  useEffect(() => setHad((now) => open && (now || pack.here)), [open, pack.here]);
  return (
    <Dialog open={open} onOpenChange={(now) => !now && onClose()}>
      <DialogContent className="pack-explorer" onEscapeKeyDown={searchFirst}
        onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); }}
        onCloseAutoFocus={(event) => { const then = next.current; next.current = undefined; if (then) { event.preventDefault(); then(); } }}>
        <div className="pack-explorer-title">
          <DialogTitle className="truncate text-base">{pack.name[language]}</DialogTitle>
          <DialogDescription className="text-xs sm:truncate">{t(pack.here ? 'samples.pack.hint' : 'samples.get.from')}</DialogDescription>
        </div>
        {pack.here ? <Files pack={pack} start={start} leave={leave} /> : open && <DownloadFirst pack={pack} ask={had} />}
      </DialogContent>
    </Dialog>
  );
}

function Files({ pack, start, leave }: { pack: Pack; start?: string; leave: (then: () => void) => void }) {
  const { t, language } = useI18n();
  const query = useQuery(sampleFilesQuery(pack.id));
  const files = query.data?.files;
  const [words, setWords] = useState('');
  const [type, setType] = useState(ANY);
  const [chosen, setChosen] = useState(start);
  /** On a phone either the list or the file is there. */
  const [reading, setReading] = useState(Boolean(start));
  const viewer = useRef<HTMLDivElement>(null);
  const all = useMemo(() => treeOf(files ?? []), [files]);
  const looked = Boolean(words.trim()) || type !== ANY;
  const rows = useMemo(() => looked ? treeOf(filesFor(files ?? [], words, type === ANY ? undefined : type)) : all, [all, files, looked, words, type]);
  const listed = useMemo(() => rows.flatMap(({ file }) => file ?? []), [rows]);
  const path = chosen ?? all.find(({ file }) => file)?.path;
  const file = files?.find((item) => item.path === path);
  const at = listed.findIndex((item) => item.path === path);
  const kinds = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { path } of files ?? []) counts.set(extensionOf(path), (counts.get(extensionOf(path)) ?? 0) + 1);
    return [...counts].sort(([a], [b]) => a.localeCompare(b));
  }, [files]);

  function step(by: number) {
    const next = listed[at < 0 ? 0 : at + by];
    if (!next) return;
    setChosen(next.path);
    // It stays here, so the same key goes on, whatever the next file is.
    viewer.current?.focus({ preventScroll: true });
  }
  function keys(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !(event.target instanceof HTMLElement)) return;
    const { target, key } = event;
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      if (target.closest('input, textarea, video, audio, [role="tree"], [role="combobox"], [role="tablist"]')) return;
      // A wide table or an enlarged picture that has the keyboard moves sideways itself.
      for (let box: HTMLElement | null = target; box && box !== viewer.current; box = box.parentElement) if (box.scrollWidth > box.clientWidth + 1 && getComputedStyle(box).overflowX !== 'visible') return;
      event.preventDefault();
      step(key === 'ArrowLeft' ? -1 : 1);
    } else if (target === viewer.current && ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(key)) {
      const box = [...target.querySelectorAll<HTMLElement>('[tabindex="0"], .overflow-auto')].find((item) => item.scrollHeight > item.clientHeight + 1);
      if (!box) return;
      event.preventDefault();
      box.scrollBy({ top: (key.endsWith('Up') ? -1 : 1) * (key.startsWith('Page') ? box.clientHeight * 0.9 : 60) });
    }
  }

  if (query.error && !files) return <div className="p-4"><ErrorState error={query.error} onRetry={() => void query.refetch()} /></div>;
  return (
    <div className="pack-explorer-body" data-reading={reading ? '' : undefined} onKeyDown={keys}>
      <div className="pack-explorer-list">
        <div className="pack-explorer-find" role="search">
          <Input type="search" value={words} maxLength={200} aria-label={t('read.find')} placeholder={t('read.find')} className="h-9" onChange={(event) => setWords(event.target.value)}
            onKeyDown={(event) => {
              // The window stays open for this Escape.
              if (event.key === 'Escape') setWords('');
              if (event.key !== 'ArrowDown' && event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.currentTarget.closest('.pack-explorer-list')?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')?.focus();
              if (event.key === 'Enter' && listed[0]) { setChosen(listed[0].path); setReading(true); }
            }} />
          <Select value={type} onValueChange={setType}>
            <SelectTrigger className="h-9 w-32 shrink-0" aria-label={t('samples.pack.type')}><SelectValue placeholder={t('samples.pack.type')} /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>{t('samples.pack.anyType')}</SelectItem>
              {kinds.map(([kind, n]) => <SelectItem key={kind} value={kind}>{`${kind.toUpperCase()} (${n})`}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {files && <Tree key={looked ? `${type} ${words}` : ''} rows={rows} everything={looked || files.length <= FEW} chosen={path} label={t('samples.pack.files', { name: pack.name[language] })} choose={setChosen} show={() => setReading(true)} />}
        {files && !listed.length && <p role="status" className="p-4 text-muted-foreground text-sm">{t('samples.pack.none')}</p>}
      </div>
      <div ref={viewer} tabIndex={-1} className="pack-explorer-file">
        {file && <Shown pack={pack} project={query.data?.project} file={file} at={at} all={listed.length} step={step} back={() => setReading(false)} leave={leave} />}
      </div>
    </div>
  );
}

/** The folders and files, with one of them in the order of the Tab key and the arrow keys for the rest. */
function Tree({ rows, everything, chosen, label, choose, show }: {
  rows: TreeRow<SampleFile>[]; /** Folders start open. */ everything: boolean; chosen?: string; label: string; choose: (path: string) => void; show: () => void;
}) {
  const { language } = useI18n();
  const [open, setOpen] = useState(() => new Set(everything ? rows.filter(({ file }) => !file).map(({ path }) => path) : []));
  const [on, setOn] = useState(chosen);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!chosen) return;
    setOn(chosen);
    setOpen((now) => foldersOf(chosen).every((folder) => now.has(folder)) ? now : new Set([...now, ...foldersOf(chosen)]));
  }, [chosen]);
  const seen = useMemo(() => openRows(rows, open), [rows, open]);
  // Something in the list can always be reached with Tab.
  const current = seen.some(({ path }) => path === on) ? on : seen[0]?.path;
  const rowOf = (path?: string) => [...box.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []].find((item) => item.dataset.path === path);
  useEffect(() => { rowOf(chosen)?.scrollIntoView({ block: 'nearest' }); }, [chosen]);
  useEffect(() => {
    // The keyboard starts in the list, unless the person is somewhere already.
    if (document.activeElement === box.current?.closest('[role="dialog"]')) rowOf(current)?.focus({ preventScroll: true });
  }, []);
  const toggle = (path: string) => setOpen((now) => { const next = new Set(now); if (!next.delete(path)) next.add(path); return next; });
  const go = (row?: TreeRow<SampleFile>) => {
    if (!row) return;
    setOn(row.path);
    rowOf(row.path)?.focus();
    if (row.file) choose(row.path);
  };
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const at = seen.findIndex(({ path }) => path === current);
    const row = seen[at];
    if (!row) return;
    if (event.key === 'ArrowDown') go(seen[at + 1]);
    else if (event.key === 'ArrowUp') go(seen[at - 1]);
    else if (event.key === 'Home') go(seen[0]);
    else if (event.key === 'End') go(seen.at(-1));
    else if (event.key === 'ArrowRight' && !row.file) { if (open.has(row.path)) go(seen[at + 1]); else toggle(row.path); }
    else if (event.key === 'ArrowLeft') { if (!row.file && open.has(row.path)) toggle(row.path); else go(seen.find(({ path }) => path === foldersOf(row.path).at(-1))); }
    else return;
    event.preventDefault();
  }
  return (
    <div ref={box} role="tree" aria-label={label} className="pack-explorer-tree" onKeyDown={keys}>
      {seen.map((row) => {
        const { path, name, depth, file, count } = row;
        const isOpen = !file && open.has(path);
        const Icon = file ? markOf(path) : isOpen ? FolderOpen : Folder;
        return (
          <button key={path} type="button" role="treeitem" data-path={path} data-depth={Math.min(depth, 6)} aria-level={depth + 1} aria-selected={path === chosen} aria-expanded={file ? undefined : isOpen}
            tabIndex={path === current ? 0 : -1} title={name} className="pack-explorer-row" onClick={() => { setOn(path); if (file) { choose(path); show(); } else toggle(path); }}>
            {file ? <span className="size-3.5 shrink-0" /> : <ChevronRight aria-hidden="true" className="pack-explorer-turn" />}
            <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /><span className="truncate">{name}</span>
            {!file && <span className="ml-auto pl-2 text-muted-foreground text-xs tabular-nums">{count.toLocaleString(language)}</span>}
          </button>
        );
      })}
    </div>
  );
}

function Shown({ pack, project, file, at, all, step, back, leave }: {
  pack: Pack; project?: string; file: SampleFile; at: number; all: number; step: (by: number) => void; back: () => void; leave: (then: () => void) => void;
}) {
  const { t, language, errorMessage } = useI18n();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { here, root } = useSampleHere();
  const { path, record } = file;
  const name = nameOf(path);
  const [settled, setSettled] = useState(path);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(path), PASSING);
    return () => clearTimeout(timer);
  }, [path]);
  const page = `/c/${LIBRARY}?${new URLSearchParams({ record: record ?? '' })}`;
  const inProject = here?.id === project;
  const openRecord = () => {
    if (inProject) leave(() => void navigate({ to: '/c/$collectionId', params: { collectionId: LIBRARY }, search: { record } }));
    else window.location.assign(projectHref(project!, root, page));
  };
  const chat = () => {
    if (inProject) return leave(() => chatAbout({ type: 'record', id: record! }));
    leaveAbout(project!, record!);
    window.location.assign(projectHref(project!, root, page));
  };
  const save = () => void client.fetchQuery(sampleBytesQuery(pack.id, path)).then((bytes) => downloadBlob(name, new Blob([bytes]))).catch((error) => toast.error(errorMessage(error)));
  const note = !file.read ? t('samples.pack.unread', { type: extensionOf(path).toUpperCase() }) : file.waiting ? t('samples.pack.waiting') : file.left ? t('samples.pack.left') : project ? '' : t('samples.pack.openFirst');
  return (
    <>
      <div className="flex items-center gap-1">
        <Button type="button" size="sm" variant="ghost" className="-ml-1 h-9 md:hidden" onClick={back}><List aria-hidden="true" />{t('samples.pack.back')}</Button>
        <div className="min-w-0 flex-1 max-md:hidden">
          <h3 className="truncate font-medium text-sm" title={name}>{name}</h3>
          <p className="truncate text-muted-foreground text-xs" title={path}>{[filesize(file.size, language), ...foldersOf(path).slice(-1).map((folder) => nameOf(folder))].join(' · ')}</p>
        </div>
        <span className="ml-auto text-muted-foreground text-xs tabular-nums" aria-live="polite">{at >= 0 && t('samples.pack.place', { n: (at + 1).toLocaleString(language), all: all.toLocaleString(language) })}</span>
        <Button type="button" size="icon" variant="ghost" className="size-9" aria-label={t('samples.pack.previous')} title={t('samples.pack.previous')} disabled={at <= 0} onClick={() => step(-1)}><ChevronLeft aria-hidden="true" /></Button>
        <Button type="button" size="icon" variant="ghost" className="size-9" aria-label={t('samples.pack.next')} title={t('samples.pack.next')} disabled={!all || at === all - 1} onClick={() => step(1)}><ChevronRight aria-hidden="true" /></Button>
      </div>
      <p className="truncate font-medium text-sm md:hidden" title={name}>{name}</p>
      <div className="pack-file" data-file={path}>{settled === path ? <PackFile key={path} pack={pack.id} path={path} /> : <FileNote text="" />}</div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 basis-60 text-muted-foreground text-xs">{note}</p>
        <Button type="button" size="sm" variant="ghost" onClick={save}><Download aria-hidden="true" />{t('files.download')}</Button>
        {project && record && <>
          <Button type="button" size="sm" variant="outline" onClick={openRecord}><ExternalLink aria-hidden="true" />{t('samples.pack.record')}</Button>
          <Button type="button" size="sm" onClick={chat}><MessageSquarePlus aria-hidden="true" />{t('about.do')}</Button>
        </>}
      </div>
    </>
  );
}
