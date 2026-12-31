import {
  type AppId,
  isAppId,
  isPartId,
  type OpenId,
} from '../../shared/apps/list.ts';
import {
  isAvailable,
  opensMira,
} from '../../shared/apps/native-availability.ts';
import type { OwnAnswer } from '../../shared/own-calls.ts';
import type { BoxFound } from '../../shared/search/found.ts';
import { appOfKind } from '../../shared/search/groups.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { isId } from '../this-mac/fields.ts';
import { isStillHere, search } from '../this-mac/search.ts';
import type { Store } from '../this-mac/store.ts';
import type { ThisMac } from '../this-mac/this-mac.ts';

const LONGEST_SEARCH = 1_000;
const FAILED: OwnAnswer = { ok: false, why: 'failed' };
const REFUSED: OwnAnswer = { ok: false, why: 'not-allowed' };

/** An entry that somebody chose in the box. */
export type Chosen = { app: AppId; kind: string; id: string };

/** The values, if the page sent exactly these fields. */
function exactly(value: unknown, fields: readonly string[]) {
  if (typeof value !== 'object' || value === null) return null;
  return Object.keys(value).sort().join() === [...fields].sort().join()
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * What only the box over the whole app may ask for. Its answers hold entries of
 * every app. What was typed goes into no log, no file and no error.
 */
export function searchTable(host: {
  mac: Pick<ThisMac, 'situation' | 'store'>;
  /** The experiment is switched on. */
  isOn(): boolean;
  /** Whether this app has a page here and is in use. */
  has(app: AppId): boolean;
  /** Goes there the usual way: the page behind saves first, or stays. */
  open(chosen: Chosen): void;
  close(): void;
  /** The apps in the sidebar, in their order. */
  pins(): readonly AppId[];
  /** Opens an app as the sidebar does. */
  openApp(app: OpenId): void;
}): OwnTable {
  /** The planner that was searched. What was found counts only in this one. */
  let searched: WeakRef<Store> | null = null;

  const isOpenable = (kind: string) => {
    const app = appOfKind(kind);
    return app !== null && host.has(app);
  };

  const here = async (value: unknown, isCurrent: () => boolean) => {
    const typed = exactly(value, ['typed'])?.typed;
    if (typeof typed !== 'string' || typed.length > LONGEST_SEARCH)
      return REFUSED;
    // A planner that can't open must not look like one without a match.
    if ((await host.mac.situation()).is !== 'ready' || !isCurrent())
      return FAILED;
    const { store } = host.mac;
    searched = store && new WeakRef(store);
    if (!store) return { ok: true, value: [] } as const;
    const found = await search(store, typed, undefined, 'box', isCurrent);
    if (host.mac.store !== store || !isCurrent()) return FAILED;
    return {
      ok: true,
      value:
        found
          // A row that could only be refused is no help.
          ?.filter(({ kind }) => isOpenable(kind))
          .map(({ kind, id, name, line, partOf, at, completed }): BoxFound => ({
            ...{ kind, id, name, line, at },
            ...(partOf !== undefined && { partOf }),
            isDone: completed !== null,
          })) ?? null,
    } as const;
  };

  const open = (value: unknown): OwnAnswer => {
    const given = exactly(value, ['kind', 'id']);
    const { kind, id } = given ?? {};
    const app = typeof kind === 'string' ? appOfKind(kind) : null;
    if (typeof kind !== 'string' || !app || !isId(id)) return REFUSED;
    const { store } = host.mac;
    const isThere =
      store !== null &&
      searched?.deref() === store &&
      isStillHere(store, kind, id);
    if (!isThere || !host.has(app)) return REFUSED;
    // The view ends with it, so the page gets its answer first.
    setImmediate(() => host.open({ app, kind, id }));
    return { ok: true, value: null };
  };

  const openApp = (value: unknown): OwnAnswer => {
    const app = exactly(value, ['app'])?.app;
    if (typeof app === 'string' && opensMira(app)) {
      if (!host.has('lumen')) return REFUSED;
      setImmediate(() => host.openApp('lumen'));
      return { ok: true, value: null };
    }
    if ((!isAppId(app) && !isPartId(app)) || !isAvailable(app)) return REFUSED;
    setImmediate(() => host.openApp(app));
    return { ok: true, value: null };
  };

  return {
    names: [
      ...['search.here', 'search.open', 'search.close'],
      ...['search.pins', 'search.app'],
    ],
    afterClick: ['search.open', 'search.app'],
    run(name, value, isCurrent) {
      if (!host.isOn()) return FAILED;
      if (name === 'search.here') return here(value, isCurrent);
      if (name === 'search.open') return open(value);
      if (name === 'search.app') return openApp(value);
      if (name === 'search.pins')
        return {
          ok: true,
          value: host
            .pins()
            .filter(isAvailable)
            .filter((app) => app !== 'lumen' || host.has('lumen')),
        };
      setImmediate(host.close);
      return { ok: true, value: null };
    },
  };
}
