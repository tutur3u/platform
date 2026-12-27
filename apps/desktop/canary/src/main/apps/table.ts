import { AFTER_A_CLICK, type AppsCall } from '../../shared/apps/calls.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { type AppsWindow, createAppsCalls } from './calls.ts';
import type { PinFile } from './pin-file.ts';

const CALLS: Record<AppsCall, string> = {
  state: 'apps.state',
  open: 'apps.open',
  openHere: 'apps.openHere',
  openShop: 'apps.openShop',
  signIn: 'apps.signIn',
  pin: 'apps.pin',
  move: 'apps.move',
};

/** What the Apps page may ask for. Without a window nothing is answered. */
export function appsTable(
  window: () => AppsWindow | null,
  pins: PinFile
): OwnTable {
  /** One for each window, because it counts the changes. */
  let last: AppsWindow | null = null;
  let calls: ReturnType<typeof createAppsCalls> | null = null;
  return {
    names: Object.values(CALLS),
    afterClick: AFTER_A_CLICK.map((name) => CALLS[name]),
    run(name, value) {
      const now = window();
      if (!now) return { ok: false, why: 'failed' };
      if (now !== last) calls = null;
      last = now;
      calls ??= createAppsCalls(now, pins);
      const answer = calls(name.slice(5), value);
      return { ok: true, value: answer };
    },
  };
}
