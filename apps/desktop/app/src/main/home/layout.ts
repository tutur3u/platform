import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  checkedLayout,
  localCards,
  defaults,
  readLayout,
  type Layout,
} from '../../shared/home-layout.ts';
import type { OwnAnswer } from '../../shared/own-calls.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { isThere, readWithin, writeWhole } from '../this-mac/disk.ts';
import type { Keychain } from '../this-mac/keys.ts';

export type LayoutScope = {
  person: string;
  workspace: string;
  session: string;
  /** Home of this Mac. It has one layout, whoever is signed in. */
  isHere?: true;
};
/**
 * Finds the cards of the Home with this session. What it answers with says at any time which cards
 * that Home has now, and null once it is closed. It never writes.
 */
export type OpenHome = (session: unknown) => Promise<() => Layout | null>;
const failure: OwnAnswer = { ok: false, why: 'failed' };
const limit = 64 * 1024;
/** What the page before the shared one had saved, as it was. */
export const EARLIER = '.before-shared';
function keepEarlier(path: string): void {
  const kept = path + EARLIER;
  if (!isThere(path) || isThere(kept)) return;
  const sealed = readWithin(path, limit);
  if (!sealed) throw new Error('The earlier layout cannot be kept');
  writeWhole(kept, sealed);
}
const isSame = (now: LayoutScope | null, here: LayoutScope) =>
  now?.session === here.session &&
  now.person === here.person &&
  now.workspace === here.workspace;
type Saved = { version: 1; id: string; revision: string; layout: Layout };

/** A page may echo its short-lived session, never select a workspace or path. */
function layoutAccess(
  folder: string,
  keys: Keychain,
  scope: () => LayoutScope | null,
  local: boolean,
  earlier?: (person: string) => Promise<Layout>,
  /** Told what the file holds after each read and save, and null while that is unsure. */
  known?: (here: LayoutScope, layout: Layout | null) => void
) {
  let tail = Promise.resolve();
  return async (
    name: string,
    value: unknown,
    current: () => boolean
  ): Promise<OwnAnswer> => {
    const open = scope();
    if (
      !open ||
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !('session' in value) ||
      value.session !== open.session
    )
      return failure;
    const here: LayoutScope = open;
    const { person } = here;
    const isHere = local || here.isHere === true;
    const valid = () => current() && isSame(scope(), here);
    const owner = createHash('sha256')
      .update(
        JSON.stringify(
          isHere ? ['local'] : ['workspace', here.person, here.workspace]
        )
      )
      .digest('hex');
    const path = join(folder, 'home-layout-' + owner);
    async function run(): Promise<OwnAnswer> {
      if (!valid()) return failure;
      let state: Saved | undefined;
      /** Cards that the page which asks cannot show. They stay in the file. */
      let others: Layout = [];
      if (isThere(path)) {
        const sealed = readWithin(path, limit);
        if (!sealed) return failure;
        const { result } = await keys.decryptStringAsync(sealed);
        if (!valid()) return failure;
        const record = JSON.parse(result);
        if (
          record.version !== 1 ||
          record.owner !== owner ||
          typeof record.id !== 'string' ||
          typeof record.revision !== 'string'
        )
          return failure;
        state = {
          version: 1,
          id: record.id,
          revision: record.revision,
          layout: readLayout(record.layout),
        };
        if (local) {
          const { layout } = state;
          others = layout.filter(({ id }) => !localCards.includes(id));
          state.layout = layout.filter((one) => !others.includes(one));
        }
      }
      const revision = state?.revision ?? 'new';
      if (name === 'home.layout' && Object.keys(value as object).length === 1) {
        const layout =
          state?.layout ??
          (isHere
            ? defaults(local ? localCards : undefined)
            : ((await earlier?.(person)) ?? null));
        if (!valid()) return failure;
        known?.(here, layout);
        return { ok: true, value: { layout, revision } };
      }
      if (
        name !== 'home.customize' ||
        !value ||
        typeof value !== 'object' ||
        !('layout' in value) ||
        !('revision' in value) ||
        Object.keys(value).length !== 3
      )
        return failure;
      if (revision !== value.revision) return { ok: false, why: 'changed' };
      const next: Saved = {
        version: 1,
        id: state?.id ?? randomUUID(),
        revision: randomUUID(),
        layout: checkedLayout(value.layout, local ? localCards : undefined),
      };
      const sealed = await keys.encryptStringAsync(
        JSON.stringify({
          ...{ owner, ...next },
          layout: [...next.layout, ...others],
        })
      );
      if (!valid() || sealed.length > limit) return failure;
      // If this throws, the new file may be there all the same. The next read tells.
      known?.(here, null);
      if (!local) keepEarlier(path);
      writeWhole(path, sealed);
      known?.(here, next.layout);
      return {
        ok: true,
        value: { layout: next.layout, revision: next.revision },
      };
    }
    const result = tail.then(run).catch(() => failure);
    tail = result.then(() => {});
    return result;
  };
}

export function layoutTable(
  folder: string,
  keys: Keychain,
  scope: () => LayoutScope | null,
  earlier?: (person: string) => Promise<Layout>
): OwnTable & { open: OpenHome } {
  /** The cards that the file is known to hold, and of which Home. */
  let last: { here: LayoutScope; layout: Layout | null } | null = null;
  const run = layoutAccess(
    folder,
    keys,
    scope,
    false,
    earlier,
    (here, layout) => {
      last = { here, layout };
    }
  );
  return {
    names: ['home.layout', 'home.customize'],
    afterClick: ['home.customize'],
    run,
    async open(session) {
      const here = scope();
      const answer = await run('home.layout', { session }, () => true);
      if (!here || !answer.ok) return () => null;
      return () =>
        isSame(scope(), here) && last && isSame(last.here, here)
          ? last.layout
          : null;
    },
  };
}

export function localLayout(folder: string, keys: Keychain) {
  const session = randomUUID();
  const access = layoutAccess(
    folder,
    keys,
    () => ({ person: '', workspace: '', session }),
    true
  );
  return async (name: string, value: object, current: () => boolean) => {
    const result = await access(
      name === 'homeLayout' ? 'home.layout' : 'home.customize',
      { ...value, session },
      current
    );
    if (result.ok) return result;
    return {
      ok: false as const,
      why:
        result.why === 'changed' ? ('changed' as const) : ('failed' as const),
    };
  };
}
