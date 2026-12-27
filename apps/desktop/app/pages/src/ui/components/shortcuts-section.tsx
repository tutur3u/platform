import { Keyboard, MessageCircle, Rows3, Waypoints } from '@tuturuuu/icons/lucide';
import { Fragment } from 'react';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/en';
import { newChatKeys } from '../lib/new-chat';
import type { SettingIcon } from './setting-parts';
import { SettingsSection } from './settings-section';
import { isMac } from './sidebar-parts';

/** `Mod` is Command on a Mac and Control elsewhere. A slash with spaces stands between two ways to do the same. */
export const GROUPS: { title: MessageKey; icon: SettingIcon; keys: [string, MessageKey][] }[] = [
  { title: 'shortcuts.everywhere', icon: Keyboard, keys: [
    ['Mod K', 'shortcuts.palette'], ['Mod J', 'shortcuts.new'], ['Mod B', 'shortcuts.sidebar'], ['Mod ⇧ L', 'shortcuts.chat'], [newChatKeys().keys, 'chat.new'],
    ['Mod ↵', 'record.saveKey'], ['[[', 'shortcuts.link'], ['Esc', 'shortcuts.close'],
  ] },
  { title: 'chat.title', icon: MessageCircle, keys: [
    ['↑ / ↓', 'message.move'], ['Enter', 'message.open'], ['Mod C', 'message.copyKey'], ['/', 'command.list'],
  ] },
  { title: 'shortcuts.records', icon: Rows3, keys: [
    ['/', 'shortcuts.search'], ['N', 'shortcuts.add'], ['G', 'shortcuts.generate'], ['J / K', 'shortcuts.move'],
    ['E / ⇧ E', 'record.size'], ['Enter / F2', 'shortcuts.edit'],
  ] },
  { title: 'nav.graph', icon: Waypoints, keys: [
    ['← ↑ → ↓', 'shortcuts.graphMove'], ['Enter', 'shortcuts.graphOpen'], ['⇧ ← ↑ → ↓', 'shortcuts.graphView'],
    ['+ / −', 'shortcuts.graphZoom'], ['Home', 'shortcuts.graphAll'],
  ] },
];

const NAMES: Record<string, string> = { '⇧': 'Shift', '↵': 'Enter' };

/** The keys of a shortcut as this computer names them, one list for each way to press it. */
export const shortcutKeys = (keys: string, mac: boolean) => keys.split(' / ').map((way) =>
  way.split(' ').map((key) => key === 'Mod' ? mac ? '⌘' : 'Ctrl' : mac ? key : NAMES[key] ?? key));

/** The first way in one word, for a tooltip or the end of a menu row. */
export const shortcutText = (keys: string) => shortcutKeys(keys, isMac())[0]!.join(isMac() ? '' : ' ');

/** The only list of keyboard shortcuts. */
export function ShortcutsSection() {
  const { t } = useI18n();
  const mac = isMac();
  return (
    <SettingsSection id="shortcuts" title={t('settings.shortcuts')}>
      {GROUPS.map((group) => (
        <div key={group.title} className="space-y-3 p-4 md:px-5">
          <h4 className="flex items-center gap-2 text-muted-foreground text-sm"><group.icon aria-hidden="true" className="size-4 shrink-0" />{t(group.title)}</h4>
          <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
            {group.keys.map(([keys, label]) => (
              <div key={label} className="flex min-w-0 items-center justify-between gap-3">
                <dt>{t(label)}</dt>
                <dd className="flex shrink-0 items-center gap-1">{shortcutKeys(keys, mac).map((way, index) => (
                  <Fragment key={way.join(' ')}>
                    {index > 0 && <span className="text-muted-foreground text-xs">/</span>}
                    {way.map((key) => <kbd key={key} className="min-w-6 rounded border bg-muted px-1.5 py-0.5 text-center font-mono text-xs">{key}</kbd>)}
                  </Fragment>
                ))}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </SettingsSection>
  );
}
