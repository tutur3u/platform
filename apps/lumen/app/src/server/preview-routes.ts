import { z } from 'zod';
import type { WordFile } from '../chat-files/office-types';
import type { ChatFiles } from '../chat-files/service';
import { RAW_MAX_BYTES } from '../data/raw-types';
import { readApart } from '../data/text-extract';
import { LumenError } from '../errors';
import { secretName } from '../mind/secret-files';
import { isWord, tableKind } from '../previews/kinds';
import type { KeepFolder } from '../previews/keep-folder';
import type { SourceFiles } from '../previews/source-file';
import type { TablePreview } from '../previews/table-types';
import type { Route } from './router';

const given = z.strictObject({ name: z.string().min(1).max(1_000), data: z.string().min(1).regex(/^[A-Za-z0-9+/]*={0,2}$/) });

/** The file behind a record that stayed in its folder or zip. Each asks for a record; no request can name a path. */
export function previewRoutes(files: SourceFiles, originals: Pick<ChatFiles, 'keep'>, folders: KeepFolder): Route[] {
  return [
    // The same for all files of one folder or zip. It names a source that is connected, never a path.
    { method: 'GET', path: '/api/mind/sources/:id/keep', handle: ({ params }) => folders.about(params.id!) },
    { method: 'POST', path: '/api/mind/sources/:id/keep', optionalBody: true, bodyLimit: 256, handle: ({ params }) => folders.start(params.id!) },
    { method: 'DELETE', path: '/api/mind/sources/:id/keep', handle: ({ params }) => { folders.stop(params.id!); return folders.about(params.id!); } },
    { method: 'GET', path: '/api/records/:id/file', handle: async ({ params }) => ({ file: await files.about(params.id!), closed: files.closed(params.id!) }) },
    {
      method: 'GET', path: '/api/records/:id/file/content',
      handle: async ({ params }) => {
        const { name, bytes } = await files.read(params.id!);
        const encoded = encodeURIComponent(name.toWellFormed()).replace(/['()]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);
        // Never as what it says it is, so a browser neither shows it nor runs it.
        return new Response(new Uint8Array(bytes), { headers: { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename*=UTF-8''${encoded}` } });
      },
    },
    {
      method: 'GET', path: '/api/records/:id/file/table',
      handle: async ({ params, signal }) => {
        const { name, bytes } = await files.read(params.id!);
        const kind = tableKind(name);
        if (!kind) throw new LumenError('data_file_format', 415);
        return readApart<TablePreview>(bytes, `table:${kind}`, signal);
      },
    },
    {
      method: 'GET', path: '/api/records/:id/file/document',
      handle: async ({ params, signal }) => {
        const { name, bytes } = await files.read(params.id!);
        if (!isWord(name)) throw new LumenError('data_file_format', 415);
        return readApart<WordFile>(bytes, 'view:word', signal);
      },
    },
    // Points at the file in Finder. It is not opened.
    { method: 'POST', path: '/api/records/:id/file/show', optionalBody: true, bodyLimit: 256, handle: async ({ params }) => { await files.show(params.id!); return { shown: true }; } },
    {
      // Keeps a copy of the file as it is now at its place.
      method: 'POST', path: '/api/records/:id/file/keep', optionalBody: true, bodyLimit: 256,
      handle: async ({ params, signal }) => {
        const { name, bytes } = await files.read(params.id!);
        return { original: await originals.keep(params.id!, name, bytes, signal) };
      },
    },
    {
      // The original of a file that was added before Lumen kept them, chosen by the person.
      method: 'POST', path: '/api/records/:id/file/original', bodyLimit: Math.ceil(RAW_MAX_BYTES * 4 / 3) + 8_192,
      handle: async ({ params, body, signal }) => {
        const input = given.safeParse(body);
        if (!input.success) throw new LumenError('invalid_request');
        // As for a file at its place: a name that may mean passwords or keys keeps the original out, whichever of the two has it.
        if (files.closed(params.id!) || secretName(input.data.name)) throw new LumenError('mind_secret', 403);
        const bytes = Buffer.from(input.data.data, 'base64');
        if (!files.belongs(params.id!, input.data.name, bytes.length)) throw new LumenError('file_other', 409);
        return { original: await originals.keep(params.id!, input.data.name, bytes, signal) };
      },
    },
  ];
}
