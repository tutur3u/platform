import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { FolderPlus, MessageSquarePlus, MoreHorizontal, Upload } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { cn } from '@tuturuuu/utils/format';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import { useI18n } from '../i18n';
import { type Added, addGroups, stopAdding, useAdding } from '../lib/adding-files';
import { askAboutCode } from '../lib/dropped-code';
import { leftOut } from '../lib/left-out';
import { type Connected, connectPlaces, connectWhole } from '../lib/connect-places';
import { type Dropped, droppedItems } from '../lib/dropped-items';
import type { Source } from '../../mind/types';
import { sourcesQuery, useMindAction, useMindChanged } from '../mind-api';
import { addWithChat } from '../window-chat';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './single-line-menu';

/** Named one by one up to here. */
const FEW = 3;

type Opened = (added: string[], /** The same ones, with their names. */ sources: Source[]) => void;
const newOnes = ({ added, sources = [] }: Connected) => sources.filter(({ id }) => added.includes(id));

/** Says which of several could not be connected and why, and which were there before. */
function useSayConnected() {
  const { t, errorMessage } = useI18n();
  return ({ refused, already }: Connected) => {
    if (refused.length) toast.error(t('many.refused', { n: refused.length }), { duration: 30_000,
      description: <ul>{refused.map(({ name, reason }, index) => <li key={index}>{name}: {errorMessage(new ApiError(reason))}</li>)}</ul> });
    if (already) toast.info(t('many.already', { n: already }));
  };
}

/** Opens the system's own folder or zip chooser, on the computer Lumen runs on. */
export function usePickSource() {
  const { t } = useI18n();
  const action = useMindAction();
  const changed = useMindChanged();
  const say = useSayConnected();
  const [typing, setTyping] = useState(false);
  const { together = false, pictures = false } = useQuery(sourcesQuery).data ?? {};
  /** Only the window of a Mac has room to say it. Elsewhere a folder starts with its pictures closed, however it is connected, and the box says so. */
  const told = together && pictures;
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  /** Nobody who has gone somewhere else meanwhile is taken away from there. */
  const tell = (result: Connected, connected?: Opened) => { say(result); if (here.current && (result.added.length || result.already)) connected?.(result.added, newOnes(result)); };
  // Each answer is waited for here: what a request itself calls back is lost once the menu it came from is closed.
  const choose = async (kind: 'folder' | 'zip', connected?: Opened) => {
    const result = await action.mutateAsync({ path: 'sources/pick', body: together
      ? { kind: 'any', prompt: told ? `${t('many.pick')}\n${t('seeing.adding')}` : t('many.pick'), button: t('many.pickDo'), ...(told && { pictures: true }) } : { kind, prompt: t(kind === 'folder' ? 'auto.pickFolder' : 'auto.pickZip') } }) as Connected;
    if (result.cancelled) return;
    tell(result, connected);
    await connectWhole(result, (more) => { tell(more, connected); void changed(); }, null, told);
  };
  return {
    busy: action.isPending, typing, setTyping, together, pictures, told,
    /** Folders, and zips too where one window can offer both. */
    pick: (kind: 'folder' | 'zip', connected?: Opened) => void choose(kind, connected).catch((error) => { if (error instanceof ApiError && error.code === 'mind_no_picker') setTyping(true); }),
  };
}

/** Says what came of files that were added. A few are named one by one; the list on this page names all of them. */
export function useSayAdded() {
  const { t, errorMessage } = useI18n();
  return ({ added, unread, cut }: Added) => {
    if (added) toast.success(t('auto.uploaded', { n: added }));
    if (cut.length <= FEW) for (const name of cut) toast.warning(`${name}: ${errorMessage(new ApiError('mind_long'))}`, { duration: 20_000 });
    else toast.warning(t('auto.cut', { n: cut.length }), { duration: 20_000 });
    if (unread.length <= FEW) for (const { name, error } of unread) toast.error(`${name}: ${errorMessage(error)}`);
    else toast.warning(t('many.unread', { n: unread.length }), { duration: 20_000 });
  };
}

export function useAddFiles() {
  const { errorMessage } = useI18n();
  const say = useSayAdded();
  const changed = useMindChanged();
  return useMutation({
    mutationFn: async (files: File[]) => {
      const result = await addGroups([{ files: files.map((file) => ({ file })), over: 0 }]);
      say(result);
      return result.added;
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: changed,
  });
}

/** Takes what was dropped. Folders and zips are connected where Lumen knows their place; every other file is added. */
export function useTakeDropped() {
  const { t, errorMessage } = useI18n();
  const connected = useSayConnected();
  const said = useSayAdded();
  const changed = useMindChanged();
  /** `pictures`: it was dropped where the page says that words in pictures are read too. */
  return async (dropped: Promise<Dropped>, opened?: Opened, pictures = false) => {
    try {
      const { paths, groups } = await dropped;
      for (const group of groups) {
        const { name = t('many.files'), files } = group;
        const out = leftOut(group, name, t);
        for (const said of out) toast.warning(said, { duration: 30_000 });
        if (!files.length && !group.code && !out.length) toast.info(`${name}: ${t('read.nothing')}`);
      }
      askAboutCode(groups);
      if (paths.length) {
        // Files that were dropped beside a whole folder do not wait for the answer about it.
        void connectPlaces(paths, (result) => {
          connected(result);
          void changed();
          if (result.added.length || result.already) opened?.(result.added, newOnes(result));
        }, null, pictures).catch((error) => toast.error(errorMessage(error)));
      }
      if (groups.length) said(await addGroups(groups));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      await changed();
    }
  };
}

/** How far each dropped folder is while its files are added. */
function AddingFolders() {
  const { t, language } = useI18n();
  const adding = useAdding();
  if (!adding.some(({ name, total }) => name || total > 1)) return null;
  const number = (value: number) => value.toLocaleString(language);
  return <div role="group" aria-label={t('auto.phase.reading')} className="space-y-3 rounded-lg border bg-card p-4">
    <ul className="space-y-3">{adding.map(({ name = t('many.files'), total, done, current }, index) => <li key={index} className="min-w-0 space-y-1.5">
      <p className="flex justify-between gap-3 text-sm"><span className="truncate font-medium" title={name}>{name}</span><span className="shrink-0 text-muted-foreground tabular-nums">{t('read.of', { done: number(done), total: number(total) })}</span></p>
      <Progress value={100 * done / total} aria-label={name} />
      {current && <p className="truncate text-muted-foreground text-xs" title={current}>{current}</p>}
    </li>)}</ul>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      {adding.some(({ name }) => name) && <p className="min-w-0 flex-1 basis-48 text-muted-foreground text-xs">{t('many.once')}</p>}
      <Button size="sm" variant="outline" onClick={stopAdding}>{t('many.stop')}</Button>
    </div>
  </div>;
}

/** Every way to give Lumen something to read, in one box, or in one line once there are sources. */
export function SourceIntake({ compact = false, dataset }: { compact?: boolean; /** The one that is chosen on this page. */ dataset?: string }) {
  const { t, errorMessage } = useI18n();
  const { pick, busy, typing, setTyping, together, pictures, told } = usePickSource();
  const say = useSayConnected();
  const add = useAddFiles();
  const take = useTakeDropped();
  const changed = useMindChanged();
  const connect = useMutation({
    mutationFn: ({ places, field }: { places: string[]; field: HTMLElement | null }) => connectPlaces(places, (result) => {
      say(result);
      void changed();
      // After a no to a whole folder what was typed stays, to name a part of it instead.
      if (!result.added.length && !result.already && !result.refused.length) return;
      setPaths('');
      setTyping(false);
      open(result.added);
    }, field, told),
    onError: (error) => toast.error(errorMessage(error)),
  });
  const input = useRef<HTMLInputElement>(null);
  /** The field for paths comes once its menu is gone, so it keeps the keyboard. */
  const asked = useRef(false);
  const [over, setOver] = useState(false);
  const [paths, setPaths] = useState('');
  const navigate = useNavigate();
  /** One new source opens its page, where its progress is. Several stay side by side in the list. */
  const open = (added: string[]) => { if (added.length === 1) void navigate({ to: '/explorer/sources/$sourceId', params: { sourceId: added[0]! } }); };
  const list = paths.split('\n').map((line) => line.trim()).filter(Boolean);
  return (
    <div className="space-y-3">
      <div data-over={over || undefined} className={cn('flex gap-3 rounded-lg border border-dashed bg-card transition-colors data-over:border-ring data-over:bg-accent', compact ? 'flex-wrap items-center p-3' : 'flex-col items-center p-6 text-center')}
        onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setOver(true); } }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => { event.preventDefault(); setOver(false); void take(droppedItems(event.dataTransfer), open, told); }}>
        <Upload aria-hidden="true" className="size-5 text-muted-foreground" />
        <div className={cn(compact && 'min-w-0 flex-1 basis-40')}>
          <p className={cn('font-medium', compact && 'text-sm')}>{t('auto.drop')}</p>
          {together && <p className="text-muted-foreground text-sm">{t('many.hint')}</p>}
          {!compact && <p className="text-muted-foreground text-sm">{t('auto.dropHint')}</p>}
          {pictures && <p className="text-muted-foreground text-sm">{t(told ? 'seeing.adding' : 'seeing.later')}</p>}
        </div>
        <div className={cn('flex flex-wrap gap-2', !compact && 'justify-center')}>
          <Button size="sm" variant={compact ? 'outline' : 'default'} disabled={add.isPending} onClick={() => input.current?.click()}><Upload aria-hidden="true" />{t('bubble.attach')}</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => pick('folder', open)}><FolderPlus aria-hidden="true" />{t('auto.addFolder')}</Button>
          <Button size="sm" variant="outline" onClick={() => addWithChat(dataset)}><MessageSquarePlus aria-hidden="true" />{t('adding.do')}</Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="size-8" aria-label={t('adding.more')} title={t('adding.more')}><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" onCloseAutoFocus={(event) => { if (!asked.current) return; asked.current = false; event.preventDefault(); setTyping(true); }}>
              <DropdownMenuItem onSelect={() => { asked.current = true; }}>{t('auto.paths')}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <input ref={input} type="file" multiple hidden onChange={(event) => { add.mutate([...event.target.files ?? []]); event.target.value = ''; }} />
      </div>
      <AddingFolders />
      {typing && (
        <form className="space-y-2" onSubmit={(event) => {
          event.preventDefault();
          // The button is off while it waits, so the keyboard goes to the field, and back to it after a no.
          const field = event.currentTarget.querySelector('textarea');
          field?.focus();
          connect.mutate({ places: list, field });
        }}>
          <Textarea autoFocus aria-label={t('auto.paths')} value={paths} rows={3} placeholder={t('auto.pathsHint')} onChange={(event) => setPaths(event.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" type="submit" disabled={!list.length || connect.isPending}>{t('auto.connect')}</Button>
            <Button size="sm" type="button" variant="outline" onClick={() => setTyping(false)}>{t('app.cancel')}</Button>
          </div>
        </form>
      )}
    </div>
  );
}
