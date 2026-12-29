import { join } from 'node:path';
import { app, safeStorage } from 'electron';
import type { OwnTable } from '../pages/own-calls.ts';
import type { Refusal } from '../this-mac/gate.ts';
import { visionTable } from './table.ts';
import { Vision } from './vision.ts';

/** Opens nothing yet. It looks at the disk when somebody opens the app. */
export function startVision(refused: () => Promise<Refusal | null>): OwnTable {
  const vision = new Vision({
    root: join(app.getPath('userData'), 'Vision Board'),
    keychain: safeStorage,
    now: () => new Date(),
    refused,
    copyFailed: () =>
      console.warn('[vision] The copy of today could not be made'),
  });
  // Closing it properly folds the log into the database.
  app.on('will-quit', () => vision.close());
  return visionTable(vision);
}
