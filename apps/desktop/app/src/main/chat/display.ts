import { exactly, yesNo } from '../pages/check.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { SettingsKept } from '../settings/kept.ts';

/** A choice for this Mac, whoever is signed in. */
export function chatDisplay(kept: SettingsKept, changed: () => void): OwnTable {
  const isExpanded = () => kept.state['chat.details'] === true;
  return {
    names: ['chat.display', 'settings.chatDisplay', 'settings.expandActivity'],
    afterClick: ['settings.expandActivity'],
    async run(name, value, current) {
      if (!current()) return { ok: false, why: 'failed' };
      try {
        if (name === 'settings.expandActivity') {
          const next = exactly({ expanded: yesNo })(value);
          kept.keep('chat.details', next.expanded === true);
          changed();
        } else {
          exactly({})(value);
        }
        return { ok: true, value: isExpanded() };
      } catch {
        return { ok: false, why: 'failed' };
      }
    },
  };
}
