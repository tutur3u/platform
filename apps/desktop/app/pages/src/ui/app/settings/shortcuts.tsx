import { Search } from '@tuturuuu/icons/lucide';
import { Input } from '@tuturuuu/ui/input';
import { Fragment, useId, useState } from 'react';
import { MENU_KEYS } from '../../../../../src/shared/menu-keys';
import { SettingsSection } from '../../components/settings-section';
import { shortcutKeys } from '../../components/shortcuts-section';
import { isMac } from '../../components/sidebar-parts';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/en';
import { matchesSearch } from '../../lib/settings-search';
import { SettingsColumn } from './column';

type Keys = [keys: string, label: MessageKey];
const menu = (keys: string) =>
  keys.replace('CmdOrCtrl', 'Mod').replace('+', ' ');

/** What the menu of the app does, and what its own pages do. */
const APP: readonly Keys[] = [
  [menu(MENU_KEYS.settings), 'frame.keySettings'],
  ['Mod 1–9', 'frame.keyApps'],
  [menu(MENU_KEYS.back), 'frame.keyBack'],
  [menu(MENU_KEYS.forward), 'frame.keyForward'],
  [menu(MENU_KEYS.reload), 'frame.keyReload'],
  ['Mod B', 'frame.keyColumn'],
  ['Mod +', 'frame.keyLarger'],
  ['Mod −', 'frame.keySmaller'],
  ['Mod 0', 'frame.keyNormal'],
];

function KeyRow({ keys, label }: { keys: string; label: string }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3">
      <dt className="min-w-0 wrap-anywhere">{label}</dt>
      <dd className="flex shrink-0 items-center gap-1">
        {shortcutKeys(keys, isMac()).map((way, index) => (
          <Fragment key={way.join(' ')}>
            {index > 0 && (
              <span className="text-muted-foreground text-xs">/</span>
            )}
            {way.map((key) => (
              <kbd
                key={key}
                className="min-w-6 rounded border bg-muted px-1.5 py-0.5 text-center font-mono text-xs"
              >
                {key}
              </kbd>
            ))}
          </Fragment>
        ))}
      </dd>
    </div>
  );
}

/** Every shortcut that works in this version, found by its name or its keys. */
export default function Shortcuts() {
  const { t } = useI18n();
  const [typed, setTyped] = useState('');
  const id = useId();
  const keys = APP.filter(([shortcut, label]) =>
    matchesSearch(
      typed,
      t(label),
      t('frame.keysApp'),
      shortcutKeys(shortcut, isMac()).flat().join(' ')
    )
  );
  return (
    <SettingsColumn>
      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <label htmlFor={id} className="sr-only">
          {t('frame.keysFind')}
        </label>
        <Input
          id={id}
          type="search"
          className="pl-9"
          autoComplete="off"
          value={typed}
          placeholder={t('frame.keysFind')}
          onChange={(event) => setTyped(event.target.value)}
        />
      </div>
      {keys.length > 0 && (
        <SettingsSection title={t('frame.keysApp')}>
          <dl className="grid gap-x-8 gap-y-2 p-4 text-sm sm:grid-cols-2 md:px-5">
            {keys.map(([shortcut, label]) => (
              <KeyRow key={label} keys={shortcut} label={t(label)} />
            ))}
          </dl>
        </SettingsSection>
      )}
      <p role="status" className="text-muted-foreground text-sm">
        {keys.length ? '' : t('frame.keysNone')}
      </p>
    </SettingsColumn>
  );
}
