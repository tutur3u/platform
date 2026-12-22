import { useNavigate } from '@tanstack/react-router';
import {
  Palette,
  CircleHelp,
  Download,
  FileJson,
  MessageSquareText,
  Moon,
  Plus,
  ScrollText,
  Settings,
  Sparkles,
  Sun,
  Upload,
  Waypoints,
} from '@tuturuuu/icons/lucide';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@tuturuuu/ui/command';
import { useI18n } from '../i18n';
import { applyLook, applyTheme, BUILT_IN_PROFILES, resolvedTheme, savedProfiles } from '../theme';
import type { Collection } from '../types';
import { requestAction, type UiAction } from '../ui-events';
import { CollectionIcon } from './collection-icon';

export function CommandPalette({
  open,
  onOpenChange,
  collections,
  onSettings,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  collections: Collection[];
  onSettings: () => void;
}) {
  const { t, collectionName } = useI18n();
  const navigate = useNavigate();
  const onCollection = location.hash.startsWith('#/c/');

  const run = (work: () => void) => {
    onOpenChange(false);
    work();
  };
  const action = (name: UiAction) => run(() => requestAction(name));
  const dark = resolvedTheme() === 'dark';

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title={t('palette.title')} description={t('palette.placeholder')}>
      <CommandInput placeholder={t('palette.placeholder')} />
      <CommandList>
        <CommandEmpty>{t('palette.empty')}</CommandEmpty>
        {onCollection && (
          <CommandGroup heading={t('palette.actions')}>
            <CommandItem onSelect={() => action('add-record')}>
              <Plus />
              {t('records.add')}
              <CommandShortcut>N</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={() => action('generate')}>
              <Sparkles />
              {t('generate.title')}
              <CommandShortcut>G</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={() => action('ask')}>
              <MessageSquareText />
              {t('ask.title')}
            </CommandItem>
            <CommandItem onSelect={() => action('import')}>
              <Upload />
              {t('import.title')}
            </CommandItem>
            <CommandItem onSelect={() => action('export-csv')}>
              <Download />
              {t('records.exportCsv')}
            </CommandItem>
            <CommandItem onSelect={() => action('export-json')}>
              <FileJson />
              {t('records.exportJson')}
            </CommandItem>
          </CommandGroup>
        )}
        <CommandGroup heading={t('nav.collections')}>
          {collections.map((collection) => (
            <CommandItem
              key={collection.id}
              value={`${collectionName(collection)} ${collection.id}`}
              onSelect={() =>
                run(() => void navigate({ to: '/c/$collectionId', params: { collectionId: collection.id } }))
              }
            >
              <CollectionIcon collection={collection} />
              <span className="menu-label" title={collectionName(collection)}>{collectionName(collection)}</span>
              <CommandShortcut>{collection.count}</CommandShortcut>
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading={t('palette.general')}>
          <CommandItem onSelect={() => run(() => void navigate({ to: '/guide' }))}>
            <CircleHelp />{t('guide.title')}
          </CommandItem>
          <CommandItem onSelect={() => run(() => void navigate({ to: '/data', search: { add: true } }))}>
            <Upload />{t('data.add')}
          </CommandItem>
          <CommandItem onSelect={() => run(() => void navigate({ to: '/chat' }))}>
            <MessageSquareText />{t('chat.title')}
            <CommandShortcut>⇧L</CommandShortcut>
          </CommandItem>
          <CommandItem onSelect={() => run(() => void navigate({ to: '/graph' }))}>
            <Waypoints />
            {t('nav.graph')}
          </CommandItem>
          <CommandItem onSelect={() => run(() => void navigate({ to: '/logs' }))}>
            <ScrollText />
            {t('nav.logs')}
          </CommandItem>
          <CommandItem onSelect={() => run(onSettings)}>
            <Settings />
            {t('nav.settings')}
          </CommandItem>
          <CommandItem onSelect={() => run(() => applyTheme(dark ? 'light' : 'dark'))}>
            {dark ? <Sun /> : <Moon />}
            {t(dark ? 'palette.light' : 'palette.dark')}
          </CommandItem>
          {[...BUILT_IN_PROFILES, ...savedProfiles()].map((profile) => {
            const name = 'name' in profile && profile.name ? profile.name : t(`profile.${profile.id as (typeof BUILT_IN_PROFILES)[number]['id']}`);
            return (
              <CommandItem key={profile.id} value={`${profile.id} ${t('palette.profile', { name })}`} onSelect={() => run(() => applyLook(profile))}>
                <Palette />
                {t('palette.profile', { name })}
              </CommandItem>
            );
          })}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
