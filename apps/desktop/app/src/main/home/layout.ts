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
};
const failure: OwnAnswer = { ok: false, why: 'failed' };
const limit = 64 * 1024;
type Saved = { version: 1; id: string; revision: string; layout: Layout };

/** A page may echo its short-lived session, never select a workspace or path. */
function layoutAccess(
  folder: string,
  keys: Keychain,
  scope: () => LayoutScope | null,
  local: boolean,
  earlier?: (person: string) => Promise<Layout>
) {
  let tail = Promise.resolve();
  const available = local ? localCards : undefined;
  return async (
    name: string,
    value: unknown,
    current: () => boolean
  ): Promise<OwnAnswer> => {
    const here = scope();
    if (
      !here ||
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !('session' in value) ||
      value.session !== here.session
    )
      return failure;
    const { person } = here;
    const valid = () => {
      const active = scope();
      return (
        current() &&
        active?.session === here.session &&
        active.person === person &&
        active.workspace === here.workspace
      );
    };
    const owner = createHash('sha256')
      .update(
        JSON.stringify(
          local ? ['local'] : ['workspace', here.person, here.workspace]
        )
      )
      .digest('hex');
    const path = join(folder, 'home-layout-' + owner);
    async function run(): Promise<OwnAnswer> {
      if (!valid()) return failure;
      let state: Saved | undefined;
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
          layout: readLayout(record.layout, available),
        };
      }
      const revision = state?.revision ?? 'new';
      if (name === 'home.layout' && Object.keys(value as object).length === 1) {
        const layout =
          state?.layout ??
          (local ? defaults(localCards) : ((await earlier?.(person)) ?? null));
        return valid() ? { ok: true, value: { layout, revision } } : failure;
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
        layout: checkedLayout(value.layout, available),
      };
      const sealed = await keys.encryptStringAsync(
        JSON.stringify({ owner, ...next })
      );
      if (!valid() || sealed.length > limit) return failure;
      writeWhole(path, sealed);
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
): OwnTable {
  return {
    names: ['home.layout', 'home.customize'],
    afterClick: ['home.customize'],
    run: layoutAccess(folder, keys, scope, false, earlier),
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
