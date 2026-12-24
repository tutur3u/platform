import { z } from 'zod';
import type { ChatFiles } from '../chat-files/service';
import type { FileGoes } from '../chat-files/goes';
import { FILE_LIMITS } from '../chat-files/types';
import { prepareReader, preparingReader, readerFailed } from '../data/picture-run';
import { LumenError } from '../errors';
import type { Route } from './router';

const file = z.strictObject({ name: z.string().min(1).max(1_000), data: z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/), locale: z.string().max(10).optional() });

/** Files in a chat: saving one, who gets what of it, what a preview draws, and the original behind a record. */
export function chatFileRoutes(files: ChatFiles, goes: FileGoes, saved: () => void): Route[] {
  return [
    {
      method: 'POST', path: '/api/chat-files', bodyLimit: Math.ceil(FILE_LIMITS.bytes * 4 / 3) + 8_192,
      handle: async ({ body, signal }) => {
        const input = file.safeParse(body);
        if (!input.success) throw new LumenError('data_invalid');
        const added = await files.add(input.data.name, Buffer.from(input.data.data, 'base64'), input.data.locale ?? 'en', signal);
        saved();
        return added;
      },
    },
    {
      method: 'GET', path: '/api/chat-files/goes',
      handle: ({ query }) => {
        const [provider, names, times] = [query.get('provider'), query.getAll('file'), query.getAll('asked')];
        if (names.length > FILE_LIMITS.files || names.some((name) => name.length > 200) || times.length > names.length || times.some((time) => !/^\d{0,15}$/.test(time))) throw new LumenError('invalid_request');
        return goes.of(provider ? { provider, model: query.get('model') ?? '' } : null, names, times.map((time) => time ? Number(time) : undefined));
      },
    },
    {
      // A chat box is open, so the next file can be a picture. What macOS needs for reading it is prepared once, and only then.
      method: 'GET', path: '/api/chat-files/reader',
      handle: async () => {
        // Where it was done before, it is over at once and nothing is said about it.
        await Promise.race([prepareReader().catch(() => {}), Bun.sleep(1_100)]);
        return { preparing: preparingReader(), failed: readerFailed() };
      },
    },
    { method: 'GET', path: '/api/chat-files/view/:id', handle: ({ params, signal }) => files.view(params.id!, signal) },
    {
      // A file that waits for its question. It is read and forgotten.
      method: 'POST', path: '/api/chat-files/view', bodyLimit: Math.ceil(FILE_LIMITS.bytes * 4 / 3) + 8_192,
      handle: ({ body, signal }) => {
        const input = file.safeParse(body);
        if (!input.success) throw new LumenError('data_invalid');
        return files.look(input.data.name, Buffer.from(input.data.data, 'base64'), signal);
      },
    },
    { method: 'GET', path: '/api/chat-files/record/:id', handle: ({ params }) => ({ original: files.original(params.id!) }) },
  ];
}
