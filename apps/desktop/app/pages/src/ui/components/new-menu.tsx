import { useQuery } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { CalendarPlus, Database, FileUp, Link2, ListChecks, MessageSquarePlus, Plus, SquarePen } from '@tuturuuu/icons/lucide';
import { CommandDialog, CommandGroup, CommandInput, CommandItem, CommandList } from '@tuturuuu/ui/command';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { LIBRARY, PROFILES } from '../../mind/types';
import { addToDraft } from '../bubble';
import { useI18n } from '../i18n';
import { todayIso } from '../lib/records';
import { chooseNew, giveKeyboardBack, lastDataset, leaveNew, type NewThing, openNew, useNew } from '../new-things';
import { usePageShown } from '../page-context';
import { collectionsQuery } from '../queries';
import { addWithChat } from '../window-chat';
import { isMac, SidebarAction, slotIcon } from './sidebar-parts';

const TASKS = 'default-tasks';
const NOTES = 'default-notes';
type Kind = 'record' | 'task' | 'event' | 'relationship' | 'dataset' | 'chat' | 'data';
interface Choice { id: Kind; label: string; icon: ReactNode; hint?: string; /** Begins it, with the name that was typed. */ start: (name?: string) => void }

/** What can be made from here, always in the same order, and the one that fits the open page. */
export function useNewChoices(): { choices: Choice[]; fits: Kind } {
  const { t, collectionName } = useI18n();
  const path = useRouterState({ select: ({ location }) => location.pathname });
  const { page } = usePageShown();
  const collections = useQuery(collectionsQuery).data ?? [];
  const here = path.startsWith('/c/') ? decodeURIComponent(path.slice(3)) : path === '/notes' ? NOTES : undefined;
  const find = (id?: string) => collections.find((item) => item.id === id);
  const dataset = find(here) ?? find(lastDataset()) ?? collections.find(({ id }) => id !== LIBRARY && id !== PROFILES);
  const today = todayIso();
  // The calendar may show another month than this one.
  const day = page?.kind === 'calendar' && (today < page.from || today > page.to) ? page.from : today;
  const from = page?.kind === 'record' ? page.id : undefined;
  const name = dataset && collectionName(dataset);
  const make = (thing: NewThing) => (typed?: string) => openNew({ ...thing, name: typed });
  const chat = (words?: string) => leaveNew(() => { addWithChat(find(here)?.id); if (words) addToDraft(words); });
  return {
    fits: path === '/tasks' || here === TASKS ? 'task' : path === '/calendar' ? 'event' : path === '/graph' && from ? 'relationship' : 'record',
    choices: [
      { id: 'record', label: t('new.record'), icon: <SquarePen />, hint: name, start: make({ kind: 'record', collection: dataset?.id }) },
      { id: 'task', label: t('new.task'), icon: <ListChecks />, start: make({ kind: 'record', collection: TASKS }) },
      { id: 'event', label: t('new.event'), icon: <CalendarPlus />, start: make({ kind: 'event', day }) },
      { id: 'relationship', label: t('new.relationship'), icon: <Link2 />, start: make({ kind: 'relationship', from }) },
      { id: 'dataset', label: t('new.dataset'), icon: <Database />, start: make({ kind: 'dataset' }) },
      { id: 'chat', label: t('adding.do'), icon: <MessageSquarePlus />, start: chat },
      { id: 'data', label: t('new.data'), icon: <FileUp />, start: make({ kind: 'data', collection: find(here)?.id }) },
    ],
  };
}

/** The same row in every sidebar. */
export function NewAction({ compact, onNavigate }: { compact: boolean; onNavigate: () => void }) {
  const { t } = useI18n();
  return (
    <SidebarAction compact={compact} label={t('new.title')} shortcut={isMac() ? '⌘J' : 'Ctrl J'} aria-keyshortcuts="Meta+J Control+J" aria-haspopup="dialog"
      onClick={() => { onNavigate(); chooseNew(); }}>
      <Plus className={slotIcon} aria-hidden="true" />
    </SidebarAction>
  );
}

/** One small window over every page: a name if there is one, then what it is. */
export function NewMenu() {
  const { choosing, thing } = useNew();
  const idle = !choosing && !thing;
  const used = useRef(false);
  useEffect(() => {
    if (idle && used.current) giveKeyboardBack();
    used.current = !idle;
  }, [idle]);
  return <NewList open={choosing} />;
}

function NewList({ open }: { open: boolean }) {
  const { t } = useI18n();
  const { choices, fits } = useNewChoices();
  const [name, setName] = useState('');
  const [value, setValue] = useState<string>(fits);
  // Typing makes the library go back to its first entry. Only the arrows and the pointer choose another one here.
  const chosen = useRef<string>(fits);
  const moving = useRef(false);
  // Each time it opens it starts with what fits the page, and without the last name.
  const [was, setWas] = useState(open);
  if (was !== open) { setWas(open); if (open) { setName(''); setValue(fits); } }
  useEffect(() => { if (open) { chosen.current = fits; moving.current = false; } }, [open, fits]);
  useEffect(() => { if (value !== chosen.current) setValue(chosen.current); }, [value]);
  return (
    <CommandDialog open={open} onOpenChange={(next) => chooseNew(next)} title={t('new.title')} description={t('new.what')}
      contentClassName="top-[12dvh] translate-y-0 sm:max-w-md [&_[data-slot=command-input-wrapper]]:pr-11"
      commandProps={{
        shouldFilter: false, value, label: t('new.title'),
        onValueChange: (next) => { if (moving.current) chosen.current = next; setValue(next); },
        onKeyDownCapture: (event) => { moving.current = event.ctrlKey || ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key); },
        onPointerMoveCapture: () => { moving.current = true; },
      }}>
      <CommandInput aria-label={t('new.name')} placeholder={t('new.nameHint')} value={name} onValueChange={setName} />
      <CommandList className="max-h-[min(28rem,65dvh)]">
        <CommandGroup heading={t('new.title')}>
          {choices.map(({ id, label, icon, hint, start }) => (
            <CommandItem key={id} value={id} onSelect={() => start(name.trim() || undefined)}>
              {icon}<span className="min-w-0 flex-1 truncate">{label}</span>
              {hint && <span className="max-w-40 shrink-0 truncate text-muted-foreground text-xs">{hint}</span>}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
