import { LumenError } from '../errors';
import { askedKey } from '../generate/asked-key';
import { macViewer, type NativeKeyViewer, viewKey } from '../secrets/key-viewer';
import { labeledKeys } from '../secrets/labeled-keys';
import { storageName } from '../secrets/key-slots';
import type { SignedNotice } from '../secrets/signed-notice';
import type { SecretStore } from '../secrets/store';
import type { Route } from './router';

/**
 * Keys can be saved, labeled, chosen and removed through the API, never read back.
 * Viewing a key happens in a window of the operating system, never in an answer here.
 * `leaving` is told before any removal which providers lose their key in use, so nothing goes on with a key saved later.
 * When it throws, no key is removed.
 */
export function keyRoutes(secrets: SecretStore, viewer: NativeKeyViewer = macViewer, notice?: SignedNotice, leaving?: (providers: string[]) => void): Route[] {
  const provider = (params: Record<string, string | undefined>) => params.provider as string;
  const slot = (params: Record<string, string | undefined>) => params.slot as string;
  /** Before a removal: `takes` says whether it takes `used`, the key in use for provider `name`. Another key changes nothing. */
  const removing = (takes: (used: string, name: string) => boolean) => {
    leaving?.(secrets.definitions.map(({ name }) => name).filter((name) => {
      let used: string | null;
      // A list of keys that cannot be read must not stop the removal, so the key counts as taken.
      try { used = secrets.inUse(name); } catch { used = name; }
      return used && takes(used, name);
    }));
  };
  return [
    { method: 'GET', path: '/api/keys', handle: async () => ({ ...(await secrets.status()), notice: notice?.pending() ?? false }) },
    { method: 'POST', path: '/api/keys/notice', optionalBody: true, handle: () => { notice?.seen(); return { ok: true }; } },
    {
      // The person lets the system ask for this provider's key now: after a refusal, or for background work.
      // The key stays in memory; the answer says only that it is there.
      method: 'POST',
      path: '/api/keys/:provider/allow',
      optionalBody: true,
      handle: async ({ params, signal }) => {
        const name = provider(params);
        if (!secrets.definitions.some((definition) => definition.name === name)) throw new LumenError('unknown_provider', 404);
        await askedKey(secrets, name, signal);
        return { ok: true };
      },
    },
    {
      method: 'PUT',
      path: '/api/keys/:name',
      handle: async ({ params, body }) => {
        await secrets.set(params.name as string, body.value);
        return { ok: true };
      },
    },
    {
      method: 'DELETE',
      path: '/api/keys/:name',
      // `removed: false` comes from the removal itself, under the key file lock, when neither
      // store held a key to remove.
      handle: ({ params }) => {
        removing((used, name) => params.name === used || params.name === name);
        return secrets.delete(params.name as string);
      },
    },
    {
      method: 'POST',
      path: '/api/keys/:provider/slots',
      handle: ({ params, body }) => labeledKeys.add(secrets, provider(params), body.label, body.value),
    },
    {
      method: 'PUT',
      path: '/api/keys/:provider/slots/:slot',
      handle: async ({ params, body }) => {
        if (body.label === undefined && body.value === undefined) throw new LumenError('invalid_request');
        if (body.label !== undefined) await labeledKeys.rename(secrets, provider(params), slot(params), body.label);
        if (body.value !== undefined) await labeledKeys.replace(secrets, provider(params), slot(params), body.value);
        return { ok: true };
      },
    },
    {
      method: 'DELETE',
      path: '/api/keys/:provider/slots/:slot',
      handle: ({ params }) => {
        removing((used, name) => name === provider(params) && used === storageName(name, slot(params)));
        return labeledKeys.remove(secrets, provider(params), slot(params));
      },
    },
    {
      method: 'PUT',
      path: '/api/keys/:provider/active',
      handle: async ({ params, body }) => {
        if (typeof body.slot !== 'string') throw new LumenError('invalid_request');
        await labeledKeys.use(secrets, provider(params), body.slot);
        return { ok: true };
      },
    },
    {
      method: 'POST',
      path: '/api/keys/:provider/slots/:slot/view',
      handle: ({ params, body }) => viewKey(secrets, viewer, provider(params), slot(params), body.language),
    },
    {
      method: 'PUT',
      path: '/api/key-store',
      handle: async ({ body }) => {
        // The other store starts without the keys of this one, and a key file is deleted with its keys.
        if ((body.store === 'file' || body.store === 'keychain') && body.store !== secrets.backend) removing(() => true);
        if (body.store === 'file') await secrets.useFile();
        else if (body.store === 'keychain') await secrets.useKeychain();
        else throw new LumenError('invalid_request');
        return { ok: true };
      },
    },
  ];
}
