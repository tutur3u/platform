import { isAppId } from '../../shared/apps/list.ts';
import type { AppFacts, SettingsWay } from '../../shared/settings.ts';
import type { OwnTable } from '../pages/own-calls.ts';

/** Exactly one of the ways that are written out, or null. */
function wayOf(value: unknown): SettingsWay | null {
  if (typeof value !== 'object' || value === null) return null;
  const fields = Object.keys(value).sort().join();
  const { to, app } = value as Record<'to' | 'app', unknown>;
  if (fields === 'to' && (to === 'apps' || to === 'sign-in')) return { to };
  // A saved request may still name the engine's own window.
  if (fields === 'app,to' && to === 'app' && isAppId(app) && app !== 'lumen')
    return { to, app };
  return null;
}

/** What only the view of Settings may ask for, beside the look and the lock. */
export const settingsTable = (host: {
  facts(): AppFacts;
  close(): void;
  go(way: SettingsWay): void;
  checkForUpdate(): void;
}): OwnTable => ({
  names: ['settings.facts', 'settings.close', 'settings.go', 'settings.check'],
  afterClick: ['settings.go', 'settings.check'],
  run(name, value, isCurrent) {
    if (name === 'settings.facts') return { ok: true, value: host.facts() };
    if (name === 'settings.check') host.checkForUpdate();
    else {
      const way = name === 'settings.go' ? wayOf(value) : null;
      if (name === 'settings.go' && !way)
        return { ok: false, why: 'not-allowed' };
      // The view ends with it, so the page gets its answer first.
      setImmediate(() => {
        if (!way) host.close();
        else if (isCurrent()) host.go(way);
      });
    }
    return { ok: true, value: null };
  },
});
