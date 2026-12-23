import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Bookmark, ChevronDown, Layers, Plus, Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import { type KeyboardEvent, type ReactNode, useRef, useState } from 'react';
import { CollectionIcon } from '../../components/collection-icon';
import { DatasetDialog } from '../../components/dataset-dialog';
import { useI18n } from '../../i18n';
import { fold } from '../../lib/graph-filter';
import { removeView, restoreView, type SavedView, sameView, useSavedViews } from '../../lib/saved-views';
import { collectionsQuery } from '../../queries';

export type ListView = SavedView['search'];

export const tabClass = '-mb-px inline-flex min-w-0 items-center border-b-2 border-transparent text-sm';
export const tabOn = 'border-primary font-medium';
export const tabOff = 'text-muted-foreground hover:text-foreground';

/** The router marks a link as current by itself; only the very same address counts, not a part of Explorer below it. */
const exact = { exact: true };
const ring = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const row = `flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent ${ring} focus-visible:ring-inset`;
const on = 'bg-accent font-medium';
const mark = 'size-4 shrink-0 text-muted-foreground';

/** The Records tab: its name says which records are open and leads to them, its arrow opens the list of all others. */
export function DatasetMenu({ here, collection, view }: { here: boolean; collection?: string;
  /** How the open records are shown, or none while no records are. */
  view?: ListView }) {
  const { t, language, collectionName } = useI18n();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const collections = useQuery(collectionsQuery).data;
  const showing = here && view !== undefined;
  const current = showing ? collections?.find((item) => item.id === collection) : undefined;
  const count = !showing || !collections ? undefined : current ? current.count : collections.reduce((sum, item) => sum + item.count, 0);
  const name = !showing ? t('ex.records') : current ? collectionName(current) : t('ex.allRecords');
  const link = cn('inline-flex min-w-0 items-center gap-1.5 rounded-sm pb-2', ring);
  const text = <><span className="max-w-[38vw] truncate sm:max-w-64">{name}</span>
    {count !== undefined && <span className="font-normal text-muted-foreground text-xs tabular-nums">{count.toLocaleString(language)}</span>}</>;
  return (
    <div className={cn(tabClass, here ? tabOn : tabOff)}>
      {current ? <Link activeOptions={exact} to="/c/$collectionId" params={{ collectionId: current.id }} search={{}} aria-current="page" title={name} className={link}>{text}</Link>
        : <Link activeOptions={exact} to="/explorer" search={{}} aria-current={here ? 'page' : undefined} className={link}>{text}</Link>}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" aria-label={t('ex.choose')} title={t('ex.choose')} onKeyDown={(event) => { if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); } }}
            className={cn('-mr-1.5 mb-2 ml-1 grid size-7 shrink-0 place-content-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground data-[state=open]:bg-accent', ring)}>
            <ChevronDown aria-hidden="true" className={cn('size-4 transition-transform motion-reduce:transition-none', open && 'rotate-180')} />
          </button>
        </PopoverTrigger>
        <PopoverContent ref={content} align="start" collisionPadding={16} aria-label={t('ex.choose')}
          className="flex max-h-[min(34rem,var(--radix-popover-content-available-height))] w-72 max-w-[calc(100vw-2rem)] flex-col p-0"
          // On a touch screen the keyboard would cover the list.
          onOpenAutoFocus={(event) => { if (window.matchMedia('(pointer: coarse)').matches) { event.preventDefault(); content.current?.focus(); } }}>
          <DatasetList collection={showing ? collection : undefined} view={showing ? view : undefined} onPick={() => setOpen(false)} onNew={() => { setOpen(false); setCreating(true); }} />
        </PopoverContent>
      </Popover>
      <DatasetDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}

/** Every collection with its icon and count, the views someone saved, and a box that narrows both. */
function DatasetList({ collection, view, onPick, onNew }: { collection?: string; view?: ListView; onPick: () => void; onNew: () => void }) {
  const { t, language, collectionName } = useI18n();
  const [filter, setFilter] = useState('');
  const collections = useQuery(collectionsQuery).data ?? [];
  const saved = useSavedViews();
  const total = collections.reduce((sum, item) => sum + item.count, 0);
  const current = view ? saved.find((item) => sameView(item, collection, view)) : undefined;
  const words = fold(filter).split(/\s+/).filter(Boolean);
  const matches = (name: string) => { const text = fold(name); return words.every((word) => text.includes(word)); };
  const shown = collections.filter((item) => matches(collectionName(item)));
  // A view of a collection that is gone would open nothing.
  const views = saved.flatMap((item, at) => matches(item.name) && !(item.collection && collections.length && !collections.some(({ id }) => id === item.collection)) ? [{ item, at }] : []);
  const all = matches(t('ex.allRecords'));

  // The arrow keys walk the list; Enter in the search opens the first match.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const input = event.currentTarget.querySelector('input');
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-dataset-row]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const typing = event.target === input;
    if (event.key === 'Enter' && typing) { if (words.length && items[0]?.matches('a')) items[0].click(); }
    else if (event.key === 'ArrowDown') (items[at + 1] ?? items[0])?.focus();
    else if (event.key === 'ArrowUp') (at > 0 ? items[at - 1] : at === 0 ? input : items.at(-1))?.focus();
    else if (event.key === 'Home' && !typing) items[0]?.focus();
    else if (event.key === 'End' && !typing) items.at(-1)?.focus();
    else return;
    event.preventDefault();
  };
  const inside = (icon: ReactNode, name: string, count?: number) => <>
    {icon}<span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
    {count !== undefined && <span className="shrink-0 font-normal text-muted-foreground text-xs tabular-nums">{count.toLocaleString(language)}</span>}
  </>;
  const everything = view !== undefined && !collection && !current;
  return (
    <div className="contents" onKeyDown={onKeyDown}>
      <div className="shrink-0 border-b p-2">
        <Input type="search" className="h-8" placeholder={t('app.find')} aria-label={t('ex.find')} value={filter} onChange={(event) => setFilter(event.target.value)} />
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-2">
        {!all && !shown.length && !views.length && <p role="status" className="p-2 text-muted-foreground text-sm">{t('records.noMatch')}</p>}
        {(all || shown.length > 0) && <nav aria-label={t('chat.collections')}>
          <ul className="space-y-0.5">
            {all && <li><Link activeOptions={exact} data-dataset-row="" to="/explorer" search={{}} onClick={onPick} aria-current={everything ? 'page' : undefined} className={cn(row, everything && on)}>
              {inside(<Layers aria-hidden="true" className={mark} />, t('ex.allRecords'), total)}</Link></li>}
            {shown.map((item) => {
              const active = collection === item.id && !current;
              return <li key={item.id}><Link activeOptions={exact} data-dataset-row="" to="/c/$collectionId" params={{ collectionId: item.id }} search={{}} onClick={onPick} aria-current={active ? 'page' : undefined} className={cn(row, active && on)}>
                {inside(<CollectionIcon collection={item} className={mark} />, collectionName(item), item.count)}</Link></li>;
            })}
          </ul>
        </nav>}
        {views.length > 0 && (
          <section aria-label={t('ex.savedViews')}>
            <h2 className="px-2 pb-1 font-medium text-muted-foreground text-xs">{t('ex.savedViews')}</h2>
            <ul className="space-y-0.5">
              {views.map(({ item, at }) => {
                const active = current?.id === item.id;
                const props = { 'data-dataset-row': '', onClick: onPick, 'aria-current': active ? 'page' as const : undefined, className: cn(row, 'flex-1 pr-9', active && on) };
                const label = inside(<Bookmark aria-hidden="true" className={cn(mark, active && 'fill-current')} />, item.name);
                return (
                  <li key={item.id} className="group/view relative flex min-w-0 items-center">
                    {item.collection ? <Link activeOptions={exact} to="/c/$collectionId" params={{ collectionId: item.collection }} search={item.search} {...props}>{label}</Link>
                      : <Link activeOptions={exact} to="/explorer" search={item.search} {...props}>{label}</Link>}
                    <button type="button" aria-label={t('ex.removeView', { name: item.name })} title={t('ex.removeView', { name: item.name })}
                      className={cn('absolute right-1 grid size-7 place-content-center rounded-md text-muted-foreground hover:text-destructive lg:opacity-0 lg:focus-visible:opacity-100 lg:group-focus-within/view:opacity-100 lg:group-hover/view:opacity-100', ring)}
                      onClick={(event) => {
                        // The row goes away with its button, so the search box takes the focus.
                        event.currentTarget.closest('[role=dialog]')?.querySelector('input')?.focus();
                        removeView(item.id);
                        toast.success(t('ex.viewRemoved', { name: item.name }), { action: { label: t('app.undo'), onClick: () => restoreView(item, at) } });
                      }}><Trash2 aria-hidden="true" className="size-3.5" /></button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
      <div className="shrink-0 border-t p-1">
        <Button data-dataset-row="" variant="ghost" size="sm" className="w-full justify-start" onClick={onNew}><Plus aria-hidden="true" />{t('nav.newDataset')}</Button>
      </div>
    </div>
  );
}
