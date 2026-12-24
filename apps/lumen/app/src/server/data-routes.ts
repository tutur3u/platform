import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { Store } from '../db/store';
import { LIMITS } from '../domain/fields';
import { LumenError } from '../errors';
import { modelSetting } from '../generate/chosen-model';
import type { GenerationService } from '../generate/service';
import { isCodeMime } from '../data/code-types';
import { Eraser } from '../data/erase';
import { HistoryStore } from '../data/history';
import { LensStore } from '../data/lenses';
import type { MediaExtraction } from '../data/media';
import { DataProcessing } from '../data/process';
import { RecordTimelines } from '../data/record-timeline';
import { RelationshipHistory } from '../data/relationship-history';
import { exportResearch } from '../data/research-export';
import { RawStore } from '../data/raw-store';
import { RAW_MAX_BYTES, RAW_MAX_TEXT } from '../data/raw-types';
import { classifyFile, extractDocument, readApart } from '../data/text-extract';
import { fetchPublicDocument } from '../data/url-source';
import { tableKind } from '../previews/kinds';
import type { TablePreview } from '../previews/table-types';
import type { Route } from './router';
import { returning } from '../secrets/hidden';

const modelChoice = z.object({
  provider: z.string().max(120).optional(), model: z.string().max(200).optional(),
  lensId: z.string().max(100).optional(), locale: z.string().max(10).optional(), recordId: z.string().max(100).optional(),
});
const intake = modelChoice.extend({
  collectionId: z.string().min(1).max(100), source: z.enum(['text', 'file', 'url', 'synthetic', 'chat']),
  value: z.string().min(1).max(Math.ceil(RAW_MAX_BYTES * 4 / 3) + 16),
  name: z.string().max(200).optional(), origin: z.string().max(1_000).optional(),
  prepare: z.boolean().optional(), review: z.boolean().optional(),
});
const eraseChoice = z.strictObject({
  token: z.string().length(64), confirm: z.literal(true),
  chats: z.array(z.string().min(1).max(160)).max(1_000).default([]), backup: z.boolean().default(false),
});
const mediaChoice = z.object({
  provider: z.enum(['google', 'openai']).optional(), consent: z.boolean().optional(), locale: z.string().max(10).optional(),
});

function valid<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success) throw new LumenError('data_invalid');
  return result.data;
}

export function dataRoutes(home: string, store: Store, generation: GenerationService, media: MediaExtraction, sounds?: ConstructorParameters<typeof Eraser>[3]) {
  const raw = new RawStore(home, store);
  const lenses = new LensStore(store);
  const history = new HistoryStore(store);
  const links = new RelationshipHistory(store.db);
  const timelines = new RecordTimelines(store);
  const eraser = new Eraser(home, store, raw, sounds);
  eraser.finish();
  const processing = new DataProcessing(store, raw, lenses, generation);

  const routes: Route[] = [
    { method: 'GET', path: '/api/data/research-export', handle: () => exportResearch(store, raw) },
    {
      method: 'GET', path: '/api/data/raw',
      handle: ({ query }) => raw.list(query.get('collection'), query.get('q') ?? '', query.get('status')),
    },
    { method: 'GET', path: '/api/data/raw/:id', handle: ({ params }) => raw.detail(params.id!) },
    {
      method: 'GET', path: '/api/data/raw/:id/download',
      handle: ({ params }) => {
        const input = raw.get(params.id!);
        const file = Bun.file(raw.path(input.hash));
        const name = encodeURIComponent(input.title).replace(/['()]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);
        return new Response(file, { headers: { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename*=UTF-8''${name}` } });
      },
    },
    {
      method: 'GET', path: '/api/data/raw/:id/table',
      handle: async ({ params, signal }) => {
        const input = raw.get(params.id!);
        const kind = tableKind(input.title, input.mime);
        if (!kind) throw new LumenError('data_file_format', 415);
        return readApart<TablePreview>(await readFile(raw.path(input.hash)), `table:${kind}`, signal);
      },
    },
    {
      method: 'POST', path: '/api/data/raw', bodyLimit: Math.ceil(RAW_MAX_BYTES * 4 / 3) + 2_048,
      handle: async ({ body, signal }) => {
        const input = valid(intake, body);
        // Taken before anything is fetched, written or asked for.
        const setting = modelSetting(store, 'generate');
        const lens = input.lensId ? lenses.get(input.lensId) : lenses.forCollection(input.collectionId);
        let title = input.name?.trim() ?? '';
        let origin = input.origin?.trim() ?? '';
        let mime = 'text/plain';
        let kind: RawStoreInput['kind'] = input.source;
        let text: string | undefined;
        let bytes: Buffer;
        let error: string | undefined;
        if (input.source === 'file') {
          if (!title || !/^[A-Za-z0-9+/]*={0,2}$/.test(input.value)) throw new LumenError('data_file_invalid');
          bytes = Buffer.from(input.value, 'base64');
          const type = classifyFile(title);
          mime = type.mime;
          kind = type.media ? 'media' : 'file';
          if (type.media) error = 'data_media_needs_setup';
          else {
            try {
              text = (await extractDocument(bytes, mime, signal, undefined, { locale: input.locale })).text;
              if (!text.trim()) error = 'data_empty_text';
            } catch (failure) {
              error = failure instanceof LumenError ? failure.code : 'data_file_invalid';
              // Any other file that cannot be read is kept as it is. Code is kept only when all of it was searched and no key was found.
              if (isCodeMime(mime)) throw new LumenError(error);
            }
          }
        } else if (input.source === 'url') {
          const result = await fetchPublicDocument(input.value, signal);
          bytes = result.bytes;
          mime = result.mime;
          origin = result.url;
          const read = await extractDocument(bytes, mime, signal);
          title ||= read.title ?? result.title;
          text = read.text;
          if (read.site || read.date) {
            text = [read.site, read.date, '', text].filter((value) => value !== undefined).join('\n');
          }
        } else if (input.source === 'synthetic') {
          if (!input.provider || input.value.length > 4_000) throw new LumenError('invalid_instruction');
          const result = await generation.workspaceText({
            provider: input.provider, model: input.model ?? '', setting, operation: 'generate', datasetId: input.collectionId, lensId: lens.id,
            system: 'Create a single fictional example of raw material such as an email, note or transcript. Use invented identities. Return only the raw material.',
            prompt: JSON.stringify({ instruction: input.value, lens, collection: store.getCollection(input.collectionId).name, locale: input.locale }),
          }, signal);
          text = result.text;
          origin = result.model;
          bytes = Buffer.from(text);
        } else {
          if (input.value.length > RAW_MAX_TEXT) throw new LumenError('data_size', 413);
          text = input.value;
          bytes = Buffer.from(text);
        }
        title ||= text?.split(/\r?\n/).find((line) => line.trim())?.slice(0, 120) ?? '';
        signal?.throwIfAborted();
        const result = raw.put({ collectionId: input.collectionId, kind, body: bytes, mime, title, origin, text, lens, error });
        if (kind === 'media' && !result.duplicate) {
          try {
            const text = await media.process(raw.path(result.input.hash), mime, title, { locale: input.locale ?? 'en' }, signal);
            raw.extracted(result.input.id, text, null);
          } catch (error) {
            raw.extracted(result.input.id, null, error instanceof LumenError ? error.code : 'data_media_extract_failed');
          }
        }
        // The whole text stays with the input, but a record made from it holds only the beginning.
        const reply = () => ({ ...result, input: { ...raw.get(result.input.id), cut: (raw.detail(result.input.id).text?.trim().length ?? 0) > LIMITS.longtext } });
        if (input.prepare && !result.duplicate && raw.detail(result.input.id).text?.trim()) {
          try {
            const draft = await processing.prepare(result.input.id, input, signal, setting);
            if (input.review === false && input.source !== 'synthetic') processing.approve(draft.id, undefined, true);
          } catch (error) {
            return { ...reply(), processingError: error instanceof LumenError ? error.code : 'data_processing_failed' };
          }
        }
        return reply();
      },
    },
    {
      method: 'POST', path: '/api/data/raw/:id/extract',
      handle: async ({ params, body, signal }) => {
        const input = raw.get(params.id!);
        if (input.kind !== 'media') throw new LumenError('data_invalid');
        const choice = valid(mediaChoice, body);
        const text = await media.process(raw.path(input.hash), input.mime, input.title, { ...choice, locale: choice.locale ?? 'en' }, signal);
        raw.extracted(input.id, text, null);
        return raw.detail(input.id);
      },
    },
    { method: 'POST', path: '/api/data/raw/:id/process', handle: ({ params, body, signal }) => processing.prepare(params.id!, valid(modelChoice, body), signal) },
    { method: 'POST', path: '/api/data/reviews/:id/accept', optionalBody: true, handle: ({ params, body }) => processing.approve(params.id!, body.data) },
    {
      method: 'POST', path: '/api/data/reviews/:id/discard', optionalBody: true,
      handle: ({ params }) => { raw.finish(params.id!, 'discarded', raw.review(params.id!).recordId); return { ok: true }; },
    },
    { method: 'GET', path: '/api/data/lenses', handle: () => lenses.all() },
    { method: 'POST', path: '/api/data/lenses', handle: ({ body }) => lenses.save(body) },
    { method: 'GET', path: '/api/collections/:id/lens', handle: ({ params }) => lenses.forCollection(params.id!) },
    { method: 'PUT', path: '/api/collections/:id/lens', handle: ({ params, body }) => lenses.assign(params.id!, String(body.id ?? '')) },
    {
      method: 'GET', path: '/api/data/relationships',
      handle: ({ query }) => query.get('only') === 'start' ? links.empty(history.start) : links.frame(history.start, integer(query.get('at')) ?? Date.now(),
        integer(query.get('since')) ?? undefined, query.get('collection') ?? undefined, query.get('record') ?? undefined),
    },
    {
      method: 'GET', path: '/api/records/:id/history/at',
      handle: ({ params, query }) => {
        const at = integer(query.get('at'));
        if (at === null) throw new LumenError('invalid_request');
        return history.at(params.id!, at);
      },
    },
    { method: 'GET', path: '/api/records/:id/history/version/:version', handle: ({ params }) => ({ data: history.find(params.id!, integer(params.version ?? null) ?? -1).data }) },
    { method: 'GET', path: '/api/records/:id/history', handle: ({ params, query }) => history.list(params.id!, integer(query.get('before')) ?? undefined) },
    { method: 'POST', path: '/api/records/:id/history/restore', handle: ({ params, query, body }) => returning(query, () => history.restoreWithUndo(params.id!, integer(body.id) ?? -1, integer(body.expect) ?? undefined)) },
    { method: 'GET', path: '/api/records/:id/timeline', handle: ({ params, query }) => timelines.read(params.id!, query.get('before')) },
    { method: 'GET', path: '/api/deleted-records', handle: ({ query }) => eraser.deleted(Math.min(integer(query.get('limit')) ?? 20, 1_000)) },
    { method: 'GET', path: '/api/records/:id/erase', handle: ({ params }) => eraser.plan(params.id!) },
    { method: 'POST', path: '/api/records/:id/erase', handle: ({ params, body }) => eraser.erase(params.id!, valid(eraseChoice, body)) },
    {
      method: 'GET', path: '/api/collections/:id/snapshot',
      handle: ({ params, query }) => history.snapshot(params.id!, integer(query.get('at')) ?? Date.now()),
    },
    {
      method: 'POST', path: '/api/collections/:id/snapshot',
      handle: ({ params, body }) => {
        const at = integer(body.at);
        if (!at || at > Date.now() + 60_000) throw new LumenError('data_invalid');
        const snapshot = history.snapshot(params.id!, at);
        const originals = [...new Set(snapshot.records.flatMap((record) => record.rawId ? [record.rawId] : []))]
          .flatMap((id) => {
            try {
              const { input, text } = raw.detail(id);
              return [{ input, text }];
            } catch (error) {
              if (error instanceof LumenError && error.code === 'not_found') return [];
              throw error;
            }
          });
        const value = { ...snapshot, id: randomUUID(), originals };
        store.db.query('INSERT INTO dataset_snapshots VALUES (?, ?, ?, ?)').run(value.id, params.id!, Date.now(), JSON.stringify(value));
        return value;
      },
    },
  ];
  return { routes, raw, lenses, history };
}

type RawStoreInput = Parameters<RawStore['put']>[0];
function integer(value: unknown) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
