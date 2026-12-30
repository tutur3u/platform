import { isAppId } from '../../shared/apps/list.ts';
import type { AppFacts, SettingsWay } from '../../shared/settings.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { UpdateControl } from '../updates/control.ts';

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

const FOR_UPDATES: readonly string[] = [
  ...['settings.check', 'settings.updateAuto', 'settings.updateWhen'],
  ...['settings.install', 'settings.channel', 'settings.export'],
  ...['settings.retry', 'settings.accept'],
];

/** Exactly one field, and nothing beside it. */
const only = (value: unknown, field: string): unknown =>
  typeof value === 'object' &&
  value !== null &&
  Object.keys(value).join() === field
    ? (value as Record<string, unknown>)[field]
    : undefined;

async function change(
  updates: UpdateControl,
  name: string,
  value: unknown
): Promise<boolean> {
  switch (name) {
    case 'settings.check':
      return updates.check();
    case 'settings.retry':
      return updates.retry();
    case 'settings.accept':
      return updates.accept(only(value, 'version'));
    case 'settings.updateAuto':
      return updates.auto(only(value, 'on'));
    case 'settings.updateWhen':
      return updates.when(only(value, 'when'));
    case 'settings.install':
      return updates.install();
    case 'settings.channel':
      // A no of the person is an answer too. Only a fault is none.
      await updates.open(only(value, 'to'));
      return true;
    default:
      return false;
  }
}

/** What only the view of Settings may ask for, beside the look and the lock. */
export const settingsTable = (host: {
  facts(): AppFacts;
  close(): void;
  go(way: SettingsWay): void;
  /** Null until the app has started. */
  updates(): UpdateControl | null;
  /** Everything of this Mac in one file, as from the menu. */
  exportCopy(): void;
}): OwnTable => ({
  names: ['settings.facts', 'settings.close', 'settings.go', ...FOR_UPDATES],
  afterClick: ['settings.go', ...FOR_UPDATES],
  // It asks the person in a box of the system.
  asks: ['settings.channel'],
  async run(name, value, isCurrent) {
    if (name === 'settings.facts') return { ok: true, value: host.facts() };
    if (name === 'settings.export') host.exportCopy();
    else if (FOR_UPDATES.includes(name)) {
      const updates = host.updates();
      const done = updates && (await change(updates, name, value));
      if (!done) return { ok: false, why: 'failed' };
    } else {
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
