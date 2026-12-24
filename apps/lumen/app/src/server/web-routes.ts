import { z } from 'zod';
import type { ChatStore } from '../chat/store';
import { LumenError } from '../errors';
import { labeledKeys } from '../secrets/labeled-keys';
import type { ProjectKeys } from '../shared/keys';
import { FIRECRAWL } from '../web/firecrawl';
import type { WebAccess } from '../web/service';
import { WEB_LIMITS } from '../web/types';
import type { Route } from './router';

const allowSchema = z.discriminatedUnion('allow', [z.strictObject({ allow: z.literal(true), words: z.string().min(1).max(WEB_LIMITS.query) }), z.strictObject({ allow: z.literal(false) })]);

export function webRoutes(web: WebAccess, keys: ProjectKeys, chats: Pick<ChatStore, 'get'>): Route[] {
  return [
    { method: 'GET', path: '/api/web', handle: () => web.status() },
    {
      // Words of Lumen's own, so nothing of the person's leaves.
      method: 'POST', path: '/api/web/test', optionalBody: true, bodyLimit: 128,
      handle: async ({ signal }) => {
        const { results } = await web.search('weather', AbortSignal.any([AbortSignal.timeout(WEB_LIMITS.ms), ...(signal ? [signal] : [])]));
        return { results: results.length };
      },
    },
    {
      method: 'POST', path: '/api/web/remove', optionalBody: true, bodyLimit: 128,
      handle: async () => {
        // Off first, so nothing leaves while the keys go.
        web.forget();
        // The key for all projects belongs to the others too, so it goes only where it is kept.
        const { own } = keys;
        if (!own.unreadable()) {
          const status = await own.status();
          for (const slot of status.providers.find(({ name }) => name === FIRECRAWL)?.slots ?? []) await labeledKeys.remove(own, FIRECRAWL, slot.id);
          if (await own.has(FIRECRAWL)) await own.delete(FIRECRAWL);
        }
        return web.status();
      },
    },
    // Throws for a chat that is not there.
    { method: 'GET', path: '/api/chat/:id/web', handle: ({ params }) => ({ words: web.waiting(chats.get(params.id!).id) }) },
    {
      // Room for the words in any script, also written as JSON.
      method: 'PUT', path: '/api/chat/:id/web', bodyLimit: 4_096,
      handle: ({ params, body }) => {
        const input = allowSchema.safeParse(body);
        if (!input.success) throw new LumenError('invalid_request');
        // Throws for a chat that is not there.
        const thread = chats.get(params.id!);
        if (input.data.allow) web.works();
        if (input.data.allow && !web.usable(thread.scope)) throw new LumenError('web_off', 409);
        web.agree(thread.id, input.data.allow, input.data.allow ? input.data.words : undefined);
        return { ok: true };
      },
    },
  ];
}
