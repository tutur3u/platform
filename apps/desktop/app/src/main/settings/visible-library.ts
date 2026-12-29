import { createGraphTable } from '../graph/table.ts';
import { lumenSettings } from '../lumen-settings/table.ts';
import { createRecordsTable } from '../records/table.ts';
import {
  createRememberedTable,
  memoryPreferences,
} from '../remembered/table.ts';
import type { EngineHost } from '../engine/host.ts';
import type { OwnPages } from '../pages/own-pages.ts';
import type { SettingsPages } from '../pages/settings-pages.ts';
import { engineControl, passive } from './engine.ts';

/** Only a foreground view can keep a pending engine start alive. */
export function visibleLibrary(
  library: EngineHost,
  pages: () => OwnPages | null | undefined,
  settings: () => SettingsPages | null | undefined,
  mayStart: () => boolean
) {
  const activeLibrary = {
    ...library,
    start: async (current: () => boolean = () => true) => {
      const active = () => mayStart() && !settings()?.isOpen && current();
      const owner = pages();
      return owner ? owner.startForChat(active, library.start) : false;
    },
  };
  const control = engineControl(async (present) => {
    const view = settings()?.view;
    const account = library.turn();
    const current = () =>
      !!view &&
      settings()?.view === view &&
      mayStart() &&
      present() &&
      account();
    if (!current() || !library.isOpen() || !(await library.start(current)))
      return false;
    const session = library.engine();
    return (
      !!session &&
      (await library.maySend()) &&
      current() &&
      library.isOpen() &&
      library.engine() === session
    );
  });
  return {
    start: activeLibrary.start,
    tables() {
      return [
        createRecordsTable(activeLibrary),
        createGraphTable(activeLibrary),
        control,
        lumenSettings(passive(library)),
        createRememberedTable(activeLibrary),
        memoryPreferences(passive(library)),
      ];
    },
  };
}
