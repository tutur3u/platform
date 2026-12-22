import { LumenError } from '../errors';
import { macViewer, type NativeKeyViewer, viewKey } from '../secrets/key-viewer';
import { labeledKeys } from '../secrets/labeled-keys';
import type { SecretStore } from '../secrets/store';
import type { Route } from './router';

/**
 * Keys can be saved, labeled, chosen and removed through the API, never read back.
 * Viewing a key happens in a window of the operating system, never in an answer here.
 */
export function keyRoutes(secrets: SecretStore, viewer: NativeKeyViewer = macViewer): Route[] {
  const provider = (params: Record<string, string | undefined>) => params.provider as string;
  const slot = (params: Record<string, string | undefined>) => params.slot as string;
  return [
    { method: 'GET', path: '/api/keys', handle: () => secrets.status() },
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
      handle: ({ params }) => secrets.delete(params.name as string),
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
      handle: ({ params }) => labeledKeys.remove(secrets, provider(params), slot(params)),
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
        if (body.store === 'file') await secrets.useFile();
        else if (body.store === 'keychain') await secrets.useKeychain();
        else throw new LumenError('invalid_request');
        return { ok: true };
      },
    },
  ];
}
