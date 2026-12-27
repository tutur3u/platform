import { type AppLockSetting, TIMES } from '../../shared/lock.ts';
import type { OwnTable } from '../pages/own-calls.ts';

/** What the menu does for the lock. Opening the app is not part of it. */
export type LockSetting = {
  readonly settings: Readonly<{ on: boolean; after: number }>;
  readonly hasTouchId: boolean;
  lockNow(): void;
  turn(on: boolean): Promise<void>;
  after(minutes: number): Promise<void>;
};

/** One thing at a time: on or off, or a time from the menu. */
function wanted(value: unknown): { on: boolean } | { after: number } | null {
  if (typeof value !== 'object' || value === null) return null;
  const [entry, ...more] = Object.entries(value);
  if (!entry || more.length > 0) return null;
  const [name, to] = entry;
  if (name === 'on' && typeof to === 'boolean') return { on: to };
  if (name === 'after' && (TIMES as readonly unknown[]).includes(to))
    return { after: to as number };
  return null;
}

/**
 * The lock in the settings. It goes the way of the menu: the app explains it,
 * macOS asks who it is, and the app says what went wrong. A page can neither
 * open the app nor hear that it is locked.
 */
export const lockTable = (lock: () => LockSetting | null): OwnTable => ({
  names: ['appLock', 'changeAppLock', 'lockNow'],
  afterClick: ['changeAppLock', 'lockNow'],
  asks: ['changeAppLock'],
  async run(name, value) {
    const now = lock();
    if (name === 'appLock') {
      const setting: AppLockSetting | null = now && {
        on: now.settings.on,
        after: now.settings.after,
        hasTouchId: now.hasTouchId,
      };
      return { ok: true, value: setting };
    }
    if (!now) return { ok: false, why: 'failed' };
    const { on, after } = now.settings;
    if (name === 'lockNow') {
      if (!on) return { ok: false, why: 'failed' };
      now.lockNow();
      return { ok: true, value: null };
    }
    const next = wanted(value);
    if (!next) return { ok: false, why: 'not-allowed' };
    if ('on' in next) {
      if (next.on !== on) await now.turn(next.on);
    } else {
      // As in the menu, a time can be chosen only while the lock is on.
      if (!on) return { ok: false, why: 'failed' };
      if (next.after !== after) await now.after(next.after);
    }
    // Not whether it was done: the page reads the setting again.
    return { ok: true, value: null };
  },
});
