import { LumenError, offlineOn } from '../errors';
import { isOffline, setOffline } from '../net/offline';
import type { Route } from './router';

/**
 * The switch of the desktop app. The app numbers each of its choices, also across its own restarts, so a message that
 * was overtaken cannot open what a later one closed. The answer comes once the change is true for all that Lumen
 * started. An overtaken message still closes, because closing is always safe, but the higher number stays. `fixed` is a Lumen that was started offline: it stays that way until it ends.
 */
export function offlineRoutes(fixed: boolean): Route[] {
  const path = '/api/desktop/offline';
  let turn = 0;
  let wanted = true;
  const state = () => ({ offline: isOffline(), turn });
  return [
    { method: 'GET', path, handle: state },
    { method: 'PUT', path, bodyLimit: 1_024, handle: async ({ body }) => {
      const { offline, turn: next, ...more } = body ?? {};
      if (typeof offline !== 'boolean' || typeof next !== 'number' || !Number.isSafeInteger(next) || next < 1 || Object.keys(more).length) throw new LumenError('invalid_request');
      if (!offline && (next < turn || (next === turn && wanted))) throw new LumenError('offline_turn', 409);
      if (fixed && !offline) throw offlineOn();
      turn = Math.max(turn, next);
      wanted = offline;
      await setOffline(offline);
      return state();
    } },
  ];
}
