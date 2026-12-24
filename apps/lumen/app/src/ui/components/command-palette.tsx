import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  Archive, ChartColumn, Download, FileJson, FlaskConical, Folder, FolderInput, Gauge, History, ListFilter, MessageSquare, MessageSquarePlus, MessageSquareText, Moon, Plus, Sparkles, Sun, Upload,
} from '@tuturuuu/icons/lucide';
import { toast } from '@tuturuuu/ui/sonner';
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '@tuturuuu/ui/command';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import type { FindResult } from '../../find/find';
import { readQuery } from '../../find/match';
import { openBubble } from '../bubble';
import { useExperiments } from '../experiments';
import { findQuery } from '../explorer-api';
import { useI18n } from '../i18n';
import { newChatKeys } from '../lib/new-chat';
import { useSamePage } from '../lib/same-page';
import { transactions } from '../lib/ledger';
import { matchGroups, type Searchable } from '../lib/search-groups';
import { SETTINGS_TABS, type SettingsTab } from '../settings-navigation';
import { allLooks, lookName } from '../looks';
import { applyTheme, chooseLook, resolvedTheme } from '../theme';
import type { Collection } from '../types';
import { requestAction, type UiAction } from '../ui-events';
import { CollectionIcon } from './collection-icon';
import { shortcutText } from './shortcuts-section';
import { startChat } from '../window-chat';
import { useCreateChat } from './chat-list';
import { samplesQuery } from '../samples-api';
import { openSamples } from '../samples-open';
import { projectHref, workspacesQuery } from './project-settings';
import { useModelPages } from './model-pages';
import { useNewChoices } from './new-menu';
import { LookDot } from './look-picture';
import { TAB_ICONS } from './settings-shell';
import { SIDEBAR_LINKS } from './sidebar';

interface Item extends Searchable {
  id: string;
  icon: ReactNode;
  run: () => void;
  /** A second line: the text that matched. */
  text?: string;
  hint?: ReactNode;
  keys?: string;
}
/** How many chats are shown outside of Chat. In Chat, where they lead, it is all that were found. */
const CHATS = 5;
interface Group { id: string; heading: string; items: Item[]; /** Shown only when something is typed. */ typed?: boolean }

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  collections: Collection[];
  onSettings: (tab: SettingsTab, part?: string) => void;
}

/** Search: records, chats, pages, datasets, workspaces, settings and commands in one box. */
export function CommandPalette(props: Props) {
  const { t } = useI18n();
  const [typed, setTyped] = useState('');
  // Enter pressed before the answer to these words arrived.
  const [entered, setEntered] = useState(false);
  const [value, setValue] = useState('');
  const query = useMemo(() => readQuery(typed), [typed]);
  const found = useQuery({ ...findQuery(query.words.length ? query.text : ''), enabled: props.open && query.words.length > 0 });
  const searching = query.words.length > 0;
  const waiting = searching && found.isFetching && (found.isPending || found.isPlaceholderData);

  const all = useGroups(props, searching && !found.isError ? found.data : undefined, typed.trim());
  const groups = searching ? matchGroups(all, query) : typed.trim() ? [] : all.filter((group) => !group.typed && group.items.length);
  const items = groups.flatMap((group) => group.items);
  const order = items.map((item) => item.id).join(' ');
  const first = items[0];
  // The best match is always the one Enter opens, also when it arrives after the others.
  useEffect(() => setValue(order.split(' ')[0]!), [order]);
  useEffect(() => {
    if (!props.open) { setTyped(''); setEntered(false); }
  }, [props.open]);
  useEffect(() => {
    if (!entered || waiting) return;
    setEntered(false);
    first?.run();
  });

  return (
    <CommandDialog open={props.open} onOpenChange={props.onOpenChange} title={t('palette.title')} description={t('palette.what')}
      contentClassName="top-[12dvh] translate-y-0 sm:max-w-xl [&_[data-slot=command-input-wrapper]]:pr-11"
      commandProps={{
        shouldFilter: false, value, onValueChange: setValue, label: t('palette.title'),
        onKeyDown: (event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || !waiting) return;
          event.preventDefault();
          setEntered(true);
        },
      }}>
      <CommandInput asChild placeholder={t('palette.placeholder')} value={typed} onValueChange={(next) => { setTyped(next); setEntered(false); }}>
        {/* The dialog's own close button stands where the browser would put one that clears. */}
        <input type="search" className="[&::-webkit-search-cancel-button]:hidden" />
      </CommandInput>
      <CommandList className="max-h-[min(28rem,65dvh)]" aria-busy={waiting}>
        {!waiting && <CommandEmpty>{t('palette.empty')}</CommandEmpty>}
        {searching && found.isError && <p role="alert" className="px-4 py-3 text-muted-foreground text-sm">{t('palette.failed')}</p>}
        {groups.map((group) => (
          <CommandGroup key={group.id} heading={group.heading}>
            {group.items.map((item) => (
              <CommandItem key={item.id} value={item.id} onSelect={item.run}>
                {item.icon}
                <span className="min-w-0 flex-1">
                  <span className="block truncate" title={item.label}>{item.label}</span>
                  {item.text && <span className="block truncate text-muted-foreground text-xs">{item.text}</span>}
                </span>
                {item.hint !== undefined && <span className="max-w-32 shrink-0 truncate text-muted-foreground text-xs">{item.hint}</span>}
                {item.keys && <CommandShortcut className="max-sm:hidden">{item.keys}</CommandShortcut>}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </CommandDialog>
  );
}

/** Everything Search can offer, in the order it is shown before anything is typed. */
function useGroups({ open, onOpenChange, collections, onSettings }: Props, found: FindResult | undefined, typed: string): Group[] {
  const { t, collectionName } = useI18n();
  const experiments = useExperiments();
  const modelPages = useModelPages();
  const { choices } = useNewChoices();
  const navigate = useNavigate();
  const page = useSamePage();
  const create = useCreateChat();
  const { workspaces = [], current, root } = useQuery(workspacesQuery).data ?? {};
  const byId = new Map(collections.map((item) => [item.id, item]));
  const dark = resolvedTheme() === 'dark';
  const samples = Boolean(useQuery({ ...samplesQuery, enabled: open }).data?.packs.length);

  const run = (work: () => void) => () => { onOpenChange(false); work(); };
  const action = (name: UiAction, label: string, icon: ReactNode, keys?: string): Item => ({ id: `do-${name}`, label, icon, keys, run: run(() => requestAction(name)) });

  const inChat = location.hash.startsWith('#/chat');
  const records: Item[] = (found?.records ?? []).map((record) => {
    const collection = byId.get(record.collectionId);
    return {
      id: `record-${record.id}`, label: record.title || t('records.untitled'), text: record.text, rank: record.rank,
      icon: <CollectionIcon collection={collection} />, hint: collection && collectionName(collection),
      run: run(() => void navigate({ to: '/c/$collectionId', params: { collectionId: record.collectionId }, search: { record: record.id }, state: { place: typed.trim().length > 2 ? { record: record.id, typed } : undefined } })),
    };
  });
  if (found?.more) records.push({
    id: 'all-records', label: t('palette.all'), icon: <ListFilter />, rank: records.at(-1)!.rank,
    run: run(() => void navigate({ to: '/explorer', search: { q: typed } })),
  });

  const chats: Group = {
    id: 'chats', heading: t('palette.chats'), typed: true, items: (found?.chats ?? []).slice(0, inChat ? undefined : CHATS).map((chat) => ({
      id: `chat-${chat.id}`, label: chat.title || t('chat.title'), text: [chat.archived && t('chat.archivedMark'), chat.text].filter(Boolean).join(' · '), rank: chat.rank, icon: chat.archived ? <Archive /> : <MessageSquare />,
      run: run(() => void navigate({ to: '/chat', search: { thread: chat.id } })),
    })),
  };
  const stored: Group = { id: 'records', heading: t('palette.records'), typed: true, items: records };

  return [
    // The first of two that match equally well leads.
    ...(inChat ? [chats, stored] : [stored, chats]),
    { id: 'actions', heading: t('palette.actions'), items: location.hash.startsWith('#/c/') ? [
      action('add-record', t('records.add'), <Plus />, 'N'),
      action('generate', t('generate.title'), <Sparkles />, 'G'),
      action('ask', t('ask.title'), <MessageSquareText />),
      action('import', t('import.title'), <Upload />),
      action('export-csv', t('records.exportCsv'), <Download />),
      action('export-json', t('records.exportJson'), <FileJson />),
    ] : [] },
    { id: 'new', heading: t('new.title'), typed: true, items: choices.map(({ id, label, icon, hint, start }) => ({ id: `new-${id}`, label, icon, hint, words: id === 'data' ? `${t('new.words')} ${t('data.add')}` : t('new.words'), run: run(() => start()) })) },
    { id: 'pages', heading: t('palette.pages'), items: [
      ...SIDEBAR_LINKS.filter((link) => !('experiment' in link) || link.experiment === 'chat' || experiments.has(link.experiment)).map(({ to, icon: Icon, label }): Item => ({
        id: `page-${to}`, label: t(label), icon: <Icon />, words: to.slice(1), keys: to === '/chat' ? '⇧L' : undefined,
        run: run(() => to === '/chat' && !experiments.has('chat') ? openBubble() : void navigate({ to })),
      })),
      { id: 'page-/benchmark', label: t('bench.title'), icon: <Gauge />, words: t('bench.keywords'), run: run(() => void navigate({ to: '/benchmark' })) },
      { id: 'page-totals', label: t('fin.page'), icon: <ChartColumn />, words: t('fin.keywords'), run: run(() => void navigate({ to: '/c/$collectionId', params: { collectionId: transactions }, search: { as: 'totals' } })) },
      { id: 'page-sources', label: t('auto.sources'), icon: <FolderInput />, words: 'sources', run: run(() => void navigate({ to: '/explorer/sources' })) },
      { id: 'page-activity', label: t('ex.activity'), icon: <History />, words: `activity ${t('act.keywords')}`, run: run(() => void navigate({ to: '/explorer/activity' })) },
    ] },
    { id: 'datasets', heading: t('nav.collections'), items: collections.map((collection) => ({
      id: `dataset-${collection.id}`, label: collectionName(collection), words: collection.name, icon: <CollectionIcon collection={collection} />, hint: collection.count,
      run: run(() => void navigate({ to: '/c/$collectionId', params: { collectionId: collection.id } })),
    })) },
    { id: 'workspaces', heading: t('palette.workspaces'), typed: true, items: workspaces.flatMap((workspace) => workspace.projects.filter(({ id }) => id !== current).map((project) => ({
      id: `project-${project.id}`, label: project.name, words: workspace.name, hint: workspace.name, icon: <Folder />,
      run: run(() => location.assign(projectHref(project.id, root, page))),
    }))) },
    { id: 'settings', heading: t('nav.settings'), items: SETTINGS_TABS.map((tab) => {
      const Icon = TAB_ICONS[tab];
      return { id: `settings-${tab}`, label: t(`settings.tab.${tab}`), icon: <Icon />, words: `${t('nav.settings')} ${tab} ${t(`settings.keywords.${tab}`)}`, run: run(() => onSettings(tab)) };
    }) },
    { id: 'model-sources', heading: t('settings.tab.models'), typed: true, items: modelPages.map((source) => ({
      id: `settings-models-${source.part}`, label: source.label, icon: source.mark(), words: `${t('nav.settings')} ${source.words}`, run: run(() => onSettings('models', source.part)),
    })) },
    { id: 'commands', heading: t('palette.commands'), items: [
      { id: 'new-chat', label: t('chat.new'), icon: <MessageSquarePlus />, words: '/new', keys: shortcutText(newChatKeys().keys), run: run(() => inChat ? create.mutate() : startChat()) },
      ...(samples ? [{ id: 'samples', label: t('samples.choose'), icon: <FlaskConical />, words: t('samples.words'), run: run(openSamples) }] : []),
      { id: 'theme', label: t(dark ? 'palette.light' : 'palette.dark'), icon: dark ? <Sun /> : <Moon />, run: run(() => applyTheme(dark ? 'light' : 'dark')) },
      ...allLooks().map((look): Item => {
        const name = lookName(t, look);
        return { id: `look-${look.id}`, label: t('palette.look', { name }), icon: <LookDot colors={look} />, words: `${look.id} ${look.design} ${look.palette} ${t('looks.words')}`, run: run(() => {
          const undo = chooseLook(look);
          toast(t('looks.on', { name }), { id: 'look', action: { label: t('app.undo'), onClick: undo } });
        }) };
      }),
    ] },
  ];
}
