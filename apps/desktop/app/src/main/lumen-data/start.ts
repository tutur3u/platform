import type { AppWindow } from '../app-window.ts';
import type { EngineHost } from '../engine/host.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { skillsTable } from '../skills/table.ts';
import { dataHost } from './host.ts';
import { createLumenData } from './table.ts';

/** What only Settings may change of what Lumen keeps on this computer. */
export const settingsLibrary = (
  library: EngineHost,
  /** The window and its apps, as they are at that moment. */
  now: () => {
    appWindow: AppWindow | null;
    pages: { changed(): void } | null | undefined;
  }
): OwnTable[] => [
  // Settings reads its own switches again by itself, so only the apps are told.
  skillsTable(library, () => now().pages?.changed()),
  createLumenData(dataHost(library, () => now().appWindow)),
];
