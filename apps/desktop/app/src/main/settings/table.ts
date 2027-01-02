import { isAppId } from '../../shared/apps/list.ts';
import {
  ACCOUNT_PAGES,
  type AppFacts,
  type SettingsWay,
} from '../../shared/settings.ts';
import { isKeptName } from '../../shared/settings-kept.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { SettingsKept } from './kept.ts';
import type { UpdateControl } from '../updates/control.ts';

/** Exactly one of the ways that are written out, or null. */
function wayOf(value: unknown): SettingsWay | null {
  if (typeof value !== 'object' || value === null) return null;
  const fields = Object.keys(value).sort().join();
  const { to, app, page } = value as Record<'to' | 'app' | 'page', unknown>;
  if (fields === 'to' && (to === 'apps' || to === 'sign-in')) return { to };
  if (fields === 'page,to' && to === 'account') {
    const known = ACCOUNT_PAGES.find((one) => one === page);
    if (known) return { to, page: known };
  }
  // A saved request may still name the engine's own window.
  if (fields === 'app,to' && to === 'app' && isAppId(app) && app !== 'lumen')
    return { to, app };
  return null;
}

/** Exactly one name from the list and yes or no, or null. */
function keptOf(value: unknown) {
  if (typeof value !== 'object' || value === null) return null;
  if (Object.keys(value).sort().join() !== 'name,on') return null;
  const { name, on } = value as Record<'name' | 'on', unknown>;
  return isKeptName(name) && typeof on === 'boolean' ? { name, on } : null;
}

const FOR_UPDATES: readonly string[] = [
  ...['settings.check', 'settings.updateAuto', 'settings.updateWhen'],
  ...['settings.install', 'settings.channel', 'settings.export'],
  ...['settings.retry', 'settings.accept'],
];

/** What looks for something on the internet. */
const ONLINE: readonly string[] = [
  ...['settings.check', 'settings.retry', 'settings.accept'],
  'settings.channel',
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
  /** Folds the sidebar to its icons, or opens it. */
  fold(isFolded: boolean): void;
  /** Offline mode, on or off. The app may ask something before. */
  offline(on: boolean): void;
  kept: SettingsKept;
  /** True while Offline mode is on. Then it asks, and nothing is looked for. */
  needsConnection(): boolean;
  /** Null until the app has started. */
  updates(): UpdateControl | null;
  /** Everything of this Mac in one file, as from the menu. */
  exportCopy(): void;
}): OwnTable => ({
  names: [
    ...['settings.facts', 'settings.close', 'settings.go', 'settings.fold'],
    ...['settings.keep', 'settings.offline', ...FOR_UPDATES],
  ],
  afterClick: [
    ...['settings.go', 'settings.fold', 'settings.offline', ...FOR_UPDATES],
  ],
  // It asks the person in a box of the system.
  asks: ['settings.channel'],
  async run(name, value, isCurrent) {
    if (name === 'settings.facts')
      return { ok: true, value: { ...host.facts(), kept: host.kept.state } };
    // No click is needed: it changes nothing but this view, and VoiceOver has none.
    if (name === 'settings.keep') {
      const given = keptOf(value);
      if (!given) return { ok: false, why: 'not-allowed' };
      host.kept.keep(given.name, given.on);
      return { ok: true, value: null };
    }
    if (name === 'settings.offline') {
      const on = only(value, 'on');
      if (typeof on !== 'boolean') return { ok: false, why: 'not-allowed' };
      host.offline(on);
      return { ok: true, value: null };
    }
    if (name === 'settings.fold') {
      const isFolded = only(value, 'isFolded');
      if (typeof isFolded !== 'boolean')
        return { ok: false, why: 'not-allowed' };
      host.fold(isFolded);
    } else if (name === 'settings.export') host.exportCopy();
    else if (FOR_UPDATES.includes(name)) {
      if (ONLINE.includes(name) && host.needsConnection())
        return { ok: true, value: null };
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
