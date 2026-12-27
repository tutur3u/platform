import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, CircleHelp, Ellipsis, Folder, FolderInput, FolderPlus, GripVertical, Palette, Pencil, Trash2 } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { type DragEvent, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import type { Directory, LocalProject, Workspace } from '../../workspaces/catalog';
import { api } from '../api';
import { useI18n } from '../i18n';
import { settles } from '../lib/list-motion';
import { beside, type Move, moved, placeOf, step } from '../lib/project-order';
import { DateText } from './date-text';
import type { Target } from './project-delete';
import { SettingsSection } from './settings-section';
import { WorkspaceIcon, WorkspaceLookDialog } from './workspace-look';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from './single-line-menu';

const LIST = ['workspaces'];
const MOVING = ['workspaces', 'move'];
const SPOT = { above: 'shadow-[inset_0_2px_0_var(--primary)]', below: 'shadow-[inset_0_-2px_0_var(--primary)]', inside: 'rounded-xl bg-primary/15' };
interface Spot { id: string; at: keyof typeof SPOT }

/** Shows the new order at once and saves it. When it cannot be saved, the saved order comes back. */
function useMove() {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const [said, setSaid] = useState('');
  const save = useMutation({
    mutationKey: MOVING, scope: { id: 'workspaces-move' },
    mutationFn: ({ id, ...body }: Move) => api(`/api/workspaces/${id}/move`, { method: 'POST', body }),
    onError: (error) => { setSaid(''); toast.error(errorMessage(error)); },
    // Moves that still wait would jump back if the list was read between them.
    onSettled: () => client.isMutating({ mutationKey: MOVING }) === 1 ? client.invalidateQueries({ queryKey: LIST, exact: true }) : undefined,
  });
  const move = (change: Move | undefined, name: string) => {
    const before = client.getQueryData<Directory>(LIST);
    const after = change && before && moved(before, change);
    if (!after || after === before) return false;
    void client.cancelQueries({ queryKey: LIST, exact: true });
    client.setQueryData(LIST, after);
    setSaid(t('spaces.movedTo', { name, ...placeOf(after, change.id) }));
    save.mutate(change);
    return true;
  };
  return { move, said };
}

/** Every workspace with its projects: open, rename, put in order, move and delete. */
export function ProjectList({ list, shown, href, onRename, onAdd, onDelete }: {
  list: Directory;
  /** What the search leaves over. Without all neighbours in view there is nothing to put in order. */
  shown: Workspace[]; href: (id: string) => string; onRename: (target: Target) => void; onAdd: (workspaceId: string) => void; onDelete: (target: Target) => void;
}) {
  const { t } = useI18n();
  const { move, said } = useMove();
  /** What was asked about although it cannot be deleted. The reason then stands in its row. */
  const [asked, setAsked] = useState<string>();
  const [menu, setMenu] = useState<string>();
  /** The project that is about to go to another workspace. */
  const [moving, setMoving] = useState<LocalProject>();
  /** The workspace whose icon and color are being chosen. */
  const [looking, setLooking] = useState<string>();
  const [dragged, setDragged] = useState<string>();
  const [spot, setSpot] = useState<Spot>();
  const focus = useRef<string>(undefined);
  const { root, current, workspaces } = list;
  const whole = shown.length === workspaces.length && shown.every((ws, at) => ws.projects.length === workspaces[at]!.projects.length);
  const isSpace = (id?: string) => workspaces.some((ws) => ws.id === id);
  const all = workspaces.flatMap((ws) => ws.projects);

  // A row that changes its place loses the focus, and the next arrow key would go nowhere.
  useLayoutEffect(() => {
    if (focus.current) document.getElementById(focus.current)?.focus();
    focus.current = undefined;
  }, [list]);

  const nudge = (id: string, name: string, by: -1 | 1) => { if (move(step(list, id, by), name)) focus.current = `grip-${id}`; };
  const end = () => { setDragged(undefined); setSpot(undefined); };
  /** A row or a whole workspace that something can be dropped on. */
  const target = (id: string, spotFor: (event: DragEvent<HTMLElement>) => Spot['at'] | undefined) => ({
    onDragOver: (event: DragEvent<HTMLElement>) => {
      const at = dragged && dragged !== id ? spotFor(event) : undefined;
      if (!at) return;
      event.preventDefault();
      event.stopPropagation();
      if (spot?.id !== id || spot.at !== at) setSpot({ id, at });
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      const at = dragged && dragged !== id ? spotFor(event) : undefined;
      if (!dragged || !at) return;
      event.preventDefault();
      event.stopPropagation();
      const name = [...workspaces, ...workspaces.flatMap((ws) => ws.projects)].find((item) => item.id === dragged)?.name ?? '';
      move(at === 'inside' ? { id: dragged, before: null, workspaceId: id } : beside(list, dragged, id, at === 'below'), name);
      end();
    },
  });
  const half = (event: DragEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return event.clientY < box.top + box.height / 2 ? 'above' as const : 'below' as const;
  };
  const look = (id: string) => `${spot?.id === id ? SPOT[spot.at] : ''} ${dragged === id ? 'opacity-50' : ''}`;

  const grip = (id: string, name: string) => whole && (
    <div role="button" tabIndex={0} draggable id={`grip-${id}`} data-row={isSpace(id) ? undefined : ''} aria-label={t('spaces.moveItem', { name })} title={t('spaces.moveHint')} aria-keyshortcuts="ArrowUp ArrowDown"
      className="grid size-8 shrink-0 cursor-grab place-content-center rounded-md text-muted-foreground hover:bg-accent active:cursor-grabbing"
      onClick={() => setMenu(id)}
      onKeyDown={(event) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') nudge(id, name, event.key === 'ArrowUp' ? -1 : 1);
        else if (event.key === 'Enter' || event.key === ' ') setMenu(id);
        else return;
        event.preventDefault();
      }}
      onDragStart={(event) => {
        setDragged(id);
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', name);
        const row = event.currentTarget.closest('[data-moves]');
        if (row) event.dataTransfer.setDragImage(row, 24, 24);
      }}
      onDragEnd={end}><GripVertical aria-hidden="true" className="size-4" /></div>
  );

  /** What a delete would take. Something has to be left to show. */
  const goes = (projects: LocalProject[]) => {
    const first = projects.find((item) => item.id === root);
    return { kept: projects.length === all.length, empty: !projects.length, first: first && { name: first.name, alone: projects.length === 1 } };
  };

  const actions = (id: string, name: string, { kept, ...going }: ReturnType<typeof goes>, more?: ReactNode) => (
    <DropdownMenu open={menu === id} onOpenChange={(open) => setMenu(open ? id : undefined)}>
      <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="size-8" aria-label={t('spaces.actions', { name })} title={t('spaces.actions', { name })}><Ellipsis aria-hidden="true" className="size-4" /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuItem onSelect={() => onRename({ id, name })}><Pencil aria-hidden="true" />{t('spaces.rename')}</DropdownMenuItem>
        {whole && <>
          <DropdownMenuItem disabled={!step(list, id, -1)} onSelect={() => nudge(id, name, -1)}><ArrowUp aria-hidden="true" />{t('spaces.up')}</DropdownMenuItem>
          <DropdownMenuItem disabled={!step(list, id, 1)} onSelect={() => nudge(id, name, 1)}><ArrowDown aria-hidden="true" />{t('spaces.down')}</DropdownMenuItem>
        </>}
        {more}
        <DropdownMenuSeparator />
        {kept ? <DropdownMenuItem onSelect={() => setAsked(asked === id ? undefined : id)}><CircleHelp aria-hidden="true" />{t('spaces.whyKept')}</DropdownMenuItem>
          : <DropdownMenuItem variant="destructive" onSelect={() => onDelete({ id, name, ...going })}><Trash2 aria-hidden="true" />{t('spaces.delete')}</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const row = (item: LocalProject) => {
    const others = workspaces.filter((ws) => ws.id !== item.workspaceId);
    return (
      <div key={item.id} data-moves="" className={look(item.id)} {...target(item.id, (event) => isSpace(dragged) ? undefined : half(event))}>
        <div className="settings-row flex min-w-0 items-center gap-2 py-3 pr-3 pl-2 md:pr-4">
          {grip(item.id, item.name)}
          <Folder aria-hidden="true" className={`size-4 shrink-0 text-muted-foreground ${whole ? '' : 'ml-2'}`} />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div data-slot="settings-row-title" className="flex min-w-0 items-center gap-2 font-medium text-sm">
              <span className="truncate" title={item.name}>{item.name}</span>
              {item.id === current && <Badge variant="secondary">{t('spaces.open')}</Badge>}
              {item.sample && <Badge variant="outline">{t(item.unfinished ? 'samples.badgeHalf' : 'samples.badge')}</Badge>}
            </div>
            <div data-slot="settings-row-description" className="text-muted-foreground text-sm">
              {item.records !== undefined && <span>{item.records === 1 ? t('spaces.record') : t('spaces.records', { n: item.records })}</span>}
              {item.used && item.id !== current && <span>{item.records !== undefined && ' · '}{t('spaces.used')} <DateText value={item.used} /></span>}
              {all.length === 1 && <span id={`why-${item.id}`} role="status" className="block">{asked === item.id && t('spaces.lastWhy')}</span>}
            </div>
          </div>
          {item.id !== current && <Button asChild size="sm" variant="ghost"><a href={href(item.id)}>{t('spaces.switchTo')}</a></Button>}
          {actions(item.id, item.name, goes([item]), others.length > 0 && <DropdownMenuItem onSelect={() => setMoving(item)}><FolderInput aria-hidden="true" />{t('spaces.moveTo')}</DropdownMenuItem>)}
        </div>
      </div>
    );
  };

  return (
    <>
      <p role="status" className="sr-only">{said}</p>
      {shown.map((ws) => {
        // The search can hide some of its projects, and a delete takes those too.
        const going = goes(all.filter((item) => item.workspaceId === ws.id));
        return (
          <div key={ws.id} data-moves="" className={look(ws.id)} {...target(ws.id, (event) => isSpace(dragged) ? half(event) : 'inside')}>
            <SettingsSection list={settles} id={`workspace-${ws.id}`} title={ws.name} lead={(whole || ws.icon || ws.color) && <span className="flex items-center gap-1">{grip(ws.id, ws.name)}<WorkspaceIcon workspace={ws} className="mr-1 size-4" /></span>} action={<span className="flex items-center gap-1">
              <Button size="sm" variant="outline" onClick={() => onAdd(ws.id)}><FolderPlus aria-hidden="true" />{t('spaces.project')}</Button>
              {actions(ws.id, ws.name, going, <DropdownMenuItem onSelect={() => setLooking(ws.id)}><Palette aria-hidden="true" />{t('spaces.look')}</DropdownMenuItem>)}
            </span>}>
              {going.kept && <p id={`why-${ws.id}`} role="status" className="px-4 py-3 text-muted-foreground text-sm empty:border-0 empty:p-0 md:px-5">{asked === ws.id && t('spaces.lastSpaceWhy')}</p>}
              {ws.projects.map(row)}
              {!ws.projects.length && <p className="p-4 text-muted-foreground text-sm md:px-5">{t('spaces.none')}</p>}
            </SettingsSection>
          </div>
        );
      })}
      <WorkspaceLookDialog workspace={workspaces.find((ws) => ws.id === looking)} onClose={() => setLooking(undefined)} />
      <Dialog open={Boolean(moving)} onOpenChange={(open) => { if (!open) setMoving(undefined); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{moving && t('spaces.moveItem', { name: moving.name })}</DialogTitle>
            <DialogDescription>{t('spaces.moveWhere')}</DialogDescription>
          </DialogHeader>
          <div className="grid max-h-[50dvh] gap-2 overflow-y-auto">
            {moving && workspaces.filter((ws) => ws.id !== moving.workspaceId).map((ws) => (
              <Button key={ws.id} type="button" variant="outline" className="h-auto min-h-9 min-w-0 justify-start whitespace-normal text-left wrap-anywhere"
                onClick={() => { setMoving(undefined); move({ id: moving.id, before: null, workspaceId: ws.id }, moving.name); }}>{ws.name}</Button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
