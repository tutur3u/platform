import { app, systemPreferences } from 'electron';
import { CHANNEL, type Channel } from '../../shared/news/entries.ts';

/**
 * How one of our apps tells the others that its window is there. Every program
 * of this person can send the same, so it only ever lets an app quit that has
 * nothing under way, and only right after the person has opened another one.
 */
const NAME = 'com.tuturuuu.desktop.window-open';
const LOOK_MS = 250;
/** Nobody waits longer than this. macOS may first ask about a new download. */
export const HEAR_MS = 10 * 60_000;

const isMac = () => process.platform === 'darwin';

/** Runs `then` each time that this one of our apps says so. */
export function hearOpened(channel: Channel, then: () => void): () => void {
  if (!isMac()) return () => {};
  try {
    const id = systemPreferences.subscribeNotification(NAME, (_name, info) => {
      if (info?.channel === channel) then();
    });
    return () => systemPreferences.unsubscribeNotification(id);
  } catch {
    // The other app opens all the same, and this one stays.
    console.warn('[channels] This app can not hear the other one');
    return () => {};
  }
}

/**
 * Says it once the window can be seen, and again whenever macOS opens this app
 * while it runs: only another app knows whether it is waiting for that.
 */
export function sayOpened(isSeen: () => boolean): void {
  if (!isMac()) return;
  const say = () => {
    if (!isSeen()) return false;
    systemPreferences.postNotification(NAME, { channel: CHANNEL }, true);
    return true;
  };
  let looks = HEAR_MS / LOOK_MS;
  const look = setInterval(() => {
    looks -= 1;
    if (say() || looks <= 0) clearInterval(look);
  }, LOOK_MS);
  look.unref();
  app.on('activate', () => void say());
}
