import { join } from 'node:path';
import { app, type BaseWindow } from 'electron';
import { hasQuestion, isLocked } from '../lock/state.ts';
import { tellUpdate, UpdatedOnce } from './updated.ts';

/** One for all windows of this run. */
let once: UpdatedOnce | undefined;

/** After an update, a small notice says so as soon as somebody sees this window. */
export function sayUpdated(
  window: BaseWindow,
  isNewcomer: boolean,
  host: {
    /** Something lies over the page, and so over the notice. */
    isCovered(): boolean;
    tell(version: string): boolean;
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
  const stop = tellUpdate(once, isNewcomer, { isSeen, tell: host.tell });
  window.on('closed', stop);
}
