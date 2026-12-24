import { totalmem } from 'node:os';
import { app, nativeTheme, shell, systemPreferences } from 'electron';

/** All open apps together may use this share of the computer's memory. */
const MEMORY_SHARE = 1 / 6;

/** Memory in MB that this app may still use before it closes an app. */
export function spareMemory(): number {
  const used = app
    .getAppMetrics()
    .reduce((sum, { memory }) => sum + memory.workingSetSize, 0);
  return (totalmem() * MEMORY_SHARE) / 1024 ** 2 - used / 1024;
}

export function openInSystemBrowser(url: string): void {
  shell.openExternal(url).catch(() => {
    console.warn('[navigation] The system browser could not open a link');
  });
}

/** The background of the app's own screens. */
export const ownColour = () =>
  nativeTheme.shouldUseDarkColors ? '#18151c' : '#fffbfa';

/** The background of the first page, which is another one. */
export const firstColour = () =>
  nativeTheme.shouldUseDarkColors ? '#1d1a22' : '#fff1ee';

/** Somebody has asked the system for less motion. */
export const wantsLessMotion = (): boolean =>
  systemPreferences.getAnimationSettings().prefersReducedMotion;
