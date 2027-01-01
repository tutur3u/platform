import { join } from 'node:path';
import { app } from 'electron';
import type { AppWindow } from '../app-window.ts';
import { hasQuestion, isLocked } from '../lock/state.ts';
import type { Updates } from '../updates/start.ts';
import { tellUpdate, UpdatedOnce } from './updated.ts';

/** One for all windows of this run. */
let once: UpdatedOnce | undefined;

/** After an update, a small notice says so as soon as somebody sees this window. */
export function sayUpdated(
  { window, planner }: Pick<AppWindow, 'window' | 'planner'>,
  isNewcomer: boolean,
  host: {
    /** Something lies over the page, and so over the notice. */
    isCovered(): boolean;
    updates(): Pick<Updates, 'isKept' | 'tellUpdated'> | null;
  }
): void {
  once ??= new UpdatedOnce(
    join(app.getPath('userData'), 'updated.json'),
    app.getVersion()
  );
  const isSeen = () =>
    !window.isDestroyed() &&
    window.isVisible() &&
    !window.isMinimized() &&
    !isLocked() &&
    !hasQuestion() &&
    !host.isCovered();
  // Until then an updater may still bring the last build back.
  const isKept = () => host.updates()?.isKept() === true;
  const isProven = async () =>
    isKept() && (await planner?.healthy()) === true && isKept();
  const tell = (version: string, moved: () => void) =>
    host.updates()?.tellUpdated(version, moved) ?? null;
  const stop = tellUpdate(once, isNewcomer, { isSeen, isProven, tell });
  window.on('closed', () => {
    stop();
    once?.save();
  });
}
