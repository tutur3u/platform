import { exactly, yesNo } from '../pages/check.ts';
import type { OwnTable } from '../pages/own-calls.ts';

/** A window-session preference. No new disk format or account setting. */
export function chatDisplay(changed: () => void) {
  let expanded = false;
  const table: OwnTable = {
    names: ['chat.display', 'settings.chatDisplay', 'settings.expandActivity'],
    afterClick: ['settings.expandActivity'],
    async run(name, value, current) {
      if (!current()) return { ok: false, why: 'failed' };
      try {
        if (name === 'settings.expandActivity') {
          const next = exactly({ expanded: yesNo })(value);
          expanded = next.expanded === true;
          changed();
        } else {
          exactly({})(value);
        }
        return { ok: true, value: expanded };
      } catch {
        return { ok: false, why: 'failed' };
      }
    },
  };
  return {
    table,
    reset() {
      expanded = false;
    },
  };
}
