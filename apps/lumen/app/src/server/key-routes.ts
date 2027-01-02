import { LumenError } from '../errors';
import { askedKey } from '../generate/asked-key';
import { GENERATION_LIMITS, withinBound } from '../generate/limits';
import { canCheck, checkKey } from '../llm/key-check';
import type { Fetch } from '../net/pinned-fetch';
import { macViewer, type NativeKeyViewer, viewKey } from '../secrets/key-viewer';
import { labeledKeys } from '../secrets/labeled-keys';
import { storageName } from '../secrets/key-slots';
import type { SignedNotice } from '../secrets/signed-notice';
import type { Removed, SecretStore } from '../secrets/store';
import type { KeyCopies } from '../shared/key-copies';
import type { ProjectKeys } from '../shared/keys';
import type { Route } from './router';

/**
 * Keys can be saved, labeled, chosen and removed through the API, never read back.
 * Viewing a key happens in a window of the operating system, never in an answer here.
 * Every project that uses a key is told before it is removed, so nothing goes on with a key saved later.
 * When one of them throws, no key is removed. `keys` says whose keys the project uses: its own or the ones for all.
 */
export function keyRoutes(keys: ProjectKeys, viewer: NativeKeyViewer = macViewer, notice?: SignedNotice, copies?: KeyCopies, fetcher?: Fetch): Route[] {
  const provider = (params: Record<string, string | undefined>) => params.provider as string;
  const slot = (params: Record<string, string | undefined>) => params.slot as string;
  /** Before a removal: `takes` says whether it takes `used`, the key in use for provider `name`. Another key changes nothing. */
  const removing = (secrets: SecretStore, takes: (used: string, name: string) => boolean) => {
    const names = secrets.definitions.map(({ name }) => name).filter((name) => {
      let used: string | null;
      // A list of keys that cannot be read must not stop the removal, so the key counts as taken.
      try { used = secrets.inUse(name); } catch { used = name; }
      return used && takes(used, name);
    });
    for (const tell of secrets.leaving) tell(names);
  };
  /** Removes a key, and for one that every project uses also the one it was copied from. The answer says where. */
  const remove = async (secrets: SecretStore, name: string | null, run: () => Promise<Removed>) => {
    const copy = name && secrets === keys.shared ? await copies?.before(secrets, name) : undefined;
    const result = await run();
    return result.removed === false ? result : { ...result, copy: await copy?.() };
  };
  return [
    { method: 'GET', path: '/api/keys', handle: async () => ({ ...(await keys.status()), notice: notice?.pending() ?? false }) },
    { method: 'POST', path: '/api/keys/notice', optionalBody: true, handle: () => { notice?.seen(); return { ok: true }; } },
    {
      // The person lets the system ask for this provider's key now. With "Allow key" background work may read it by
      // itself from then on, also when they had ended that. `again`, after a refusal, only reads the key: whether
      // background work may use it stays as it was. The key stays in memory; the answer says only that it is there.
      method: 'POST',
      path: '/api/keys/:provider/allow',
      optionalBody: true,
      handle: async ({ params, body, signal }) => {
        const name = provider(params);
        if (!keys.definitions.some((definition) => definition.name === name)) throw new LumenError('unknown_provider', 404);
        const again = body.again === true;
        const key = await askedKey(keys, name, signal, again ? 'again' : 'person');
        if (again) return { ok: true };
        const secrets = keys.of(name);
        const used = secrets.inUse(name);
        if (used) secrets.background.allow(used, key);
        return { ok: true };
      },
    },
    {
      // Background work stops using this provider's keys. What the person asks for themselves still works.
      method: 'DELETE',
      path: '/api/keys/:provider/allow',
      handle: ({ params }) => {
        const name = provider(params);
        if (!keys.definitions.some((definition) => definition.name === name)) throw new LumenError('unknown_provider', 404);
        keys.of(name).background.withdraw(name);
        return { ok: true };
      },
    },
    {
      method: 'PUT',
      path: '/api/keys/:name',
      handle: async ({ params, body }) => {
        // `again`: for a key of the project's own that cannot be read. It is never saved for all by this.
        if (body.again === true) await keys.enterAgain(params.name as string, body.value);
        else await keys.of(params.name as string).set(params.name as string, body.value);
        return { ok: true };
      },
    },
    {
      method: 'DELETE',
      path: '/api/keys/:name',
      // `removed: false` comes from the removal itself, under the key file lock, when neither
      // store held a key to remove.
      handle: ({ params }) => {
        const secrets = keys.of(params.name as string);
        removing(secrets, (used, name) => params.name === used || params.name === name);
        return remove(secrets, secrets.inUse(params.name as string), () => secrets.delete(params.name as string));
      },
    },
    {
      method: 'POST',
      path: '/api/keys/:provider/slots',
      handle: ({ params, body }) => labeledKeys.add(keys.of(provider(params)), provider(params), body.label, body.value),
    },
    {
      method: 'PUT',
      path: '/api/keys/:provider/slots/:slot',
      handle: async ({ params, body }) => {
        if (body.label === undefined && body.value === undefined) throw new LumenError('invalid_request');
        if (body.label !== undefined) await labeledKeys.rename(keys.of(provider(params)), provider(params), slot(params), body.label);
        if (body.value !== undefined) await labeledKeys.replace(keys.of(provider(params)), provider(params), slot(params), body.value);
        return { ok: true };
      },
    },
    {
      method: 'DELETE',
      path: '/api/keys/:provider/slots/:slot',
      handle: ({ params }) => {
        const secrets = keys.of(provider(params));
        removing(secrets, (used, name) => name === provider(params) && used === storageName(name, slot(params)));
        return remove(secrets, storageName(provider(params), slot(params)), () => labeledKeys.remove(secrets, provider(params), slot(params)));
      },
    },
    { method: 'DELETE', path: '/api/keys/:provider/older', handle: ({ params }) => {
      if (!keys.definitions.some(({ name }) => name === provider(params))) throw new LumenError('unknown_provider', 404);
      return keys.removeOlder(provider(params));
    } },
    {
      method: 'PUT',
      path: '/api/keys/:provider/active',
      handle: async ({ params, body }) => {
        if (typeof body.slot !== 'string') throw new LumenError('invalid_request');
        await labeledKeys.use(keys.of(provider(params)), provider(params), body.slot);
        return { ok: true };
      },
    },
    {
      method: 'POST',
      path: '/api/keys/:provider/slots/:slot/view',
      handle: ({ params, body }) => viewKey(keys.of(provider(params)), viewer, provider(params), slot(params), body.language),
    },
    {
      // The person asks whether the provider takes this key. Only this reads it for that and sends it, to that provider
      // alone. The answer is one fixed word.
      method: 'POST',
      path: '/api/keys/:provider/slots/:slot/check',
      optionalBody: true,
      handle: async ({ params, signal }) => {
        const name = provider(params);
        if (!canCheck(name) || !keys.definitions.some((definition) => definition.name === name)) throw new LumenError('unknown_provider', 404);
        const { value, still } = await withinBound(keys.one(name, slot(params)), GENERATION_LIMITS.answerMs, signal);
        return { answer: await checkKey(name, value, { still, signal, fetcher }) };
      },
    },
    {
      method: 'PUT',
      path: '/api/key-store',
      handle: async ({ body }) => {
        // Where keys are kept is the same for every project.
        const secrets = keys.shared;
        // The other store starts without the keys of this one, and a key file is deleted with its keys.
        if ((body.store === 'file' || body.store === 'keychain') && body.store !== secrets.backend) removing(secrets, () => true);
        if (body.store === 'file') await secrets.useFile();
        else if (body.store === 'keychain') await secrets.useKeychain();
        else throw new LumenError('invalid_request');
        return { ok: true };
      },
    },
  ];
}
