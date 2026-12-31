import { join } from 'node:path';
import { app, type BaseWindow } from 'electron';
import type { PlannerRules } from '../dev/planner.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { chooseCopy } from './back.ts';
import { recordsTable } from './calls.ts';
import { sureToDelete, sureToEmpty } from './delete.ts';
import { AppRecords } from './records.ts';
import { RECORDS } from './tables.ts';

let records: AppRecords | null = null;

/** For the parts of the app itself. Null until the pages are prepared. */
export const appRecords = (): AppRecords | null => records;

/** Opens nothing yet. It opens a file when a page asks for something. */
export function startRecords(
  rules: Pick<PlannerRules, 'places' | 'keychain' | 'refused' | 'guard'>,
  window: () => BaseWindow | null
): OwnTable {
  if (!records) {
    const folder = join(app.getPath('userData'), 'This Mac Records');
    const made = new AppRecords({
      places: (one) => rules.places(join(folder, one), RECORDS),
      keychain: rules.keychain,
      refused: rules.refused,
      now: () => new Date(),
      // Only what belongs to this Mac so far, with an account or without one.
      where: () => ({ is: 'mac' }),
      copyFailed() {
        console.warn('[app-records] The copy of today could not be made');
      },
    });
    // Closing it properly folds the log into the database.
    app.on('will-quit', () => made.close());
    records = made;
    void made.finishDeleting();
  }
  return rules.guard(
    recordsTable(
      records,
      (one, count) => sureToDelete(window(), one, count),
      (one, all) => chooseCopy(window(), one, all),
      (one, count) => sureToEmpty(window(), one, count)
    )
  );
}
