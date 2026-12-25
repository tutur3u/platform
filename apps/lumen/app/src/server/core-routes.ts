import { growChoice, growField } from '../actions/grow';
import { mergeFields } from '../actions/merge-fields';
import { convertRecords, undoConvert } from '../data/convert';
import { HistoryStore } from '../data/history';
import { linkRows } from '../data/import-links';
import { MIGRATIONS } from '../db/database';
import type { Store } from '../db/store';
import { EXPORT_FORMATS, exportCollection, exportFileName } from '../domain/export';
import { LIMITS } from '../domain/fields';
import { resolveRelations } from '../domain/resolve-relations';
import { LumenError } from '../errors';
import { copyFacts, originFacts, originsFrom } from '../facts/copy';
import type { GenerationService } from '../generate/service';
import type { ModelChoices } from '../models/choices';
import type { Place } from '../review/types';
import { asWritten } from '../secrets/hidden';
import { redactStoredText } from '../secrets/redact';
import { SWITCHES } from '../switches';
import type { Logger } from '../logs/logger';
import type { Route } from './router';

export interface CoreContext {
  store: Store;
  generation: GenerationService;
  version: string;
  logger?: Logger;
  choices?: ModelChoices;
  dataDir: string;
  /** Optional capabilities the UI shows sections for. */
  features: string[];
}

function generatedBy(body: Record<string, unknown>) {
  if (body.source !== 'generate' || typeof body.model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,199}$/.test(body.model)) return undefined;
  return redactStoredText(body.model) === body.model ? body.model : undefined;
}

export function coreRoutes({ store, generation, version, dataDir, features, logger, choices }: CoreContext): Route[] {
  const growing = () => { if (!SWITCHES.growInPlace) throw new LumenError('not_found', 404); };
  // Who picks a model says where it was shown to run, as a server's address can change behind an open page.
  const checked = (id: string, body: Record<string, unknown>) => {
    const request = generateRequest(id, body);
    if (body.place !== undefined && !choices?.still({ provider: request.provider, model: request.model ?? '', place: body.place as Place })) throw new LumenError('suggest_model_changed', 409);
    return request;
  };
  return [
    {
      method: 'GET',
      path: '/api/meta',
      handle: async () => ({
        version,
        dataDir,
        // Which form the database has, so the Mac app can tell what may take it over.
        format: MIGRATIONS.length,
        features,
        providers: await generation.providers(),
      }),
    },
    {
      // One short question with no records in it, to see that a model answers and how fast.
      method: 'POST', path: '/api/models/test', bodyLimit: 1024,
      handle: async ({ body, signal }) => {
        if (typeof body.provider !== 'string' || typeof body.model !== 'string') throw new LumenError('invalid_request');
        const started = performance.now();
        const { model } = await generation.workspaceText({
          provider: body.provider, model: body.model, operation: 'ask',
          system: 'This is a connection check. Reply with one short word.', prompt: 'Reply with OK.',
        }, signal);
        return { model, ms: Math.round(performance.now() - started) };
      },
    },
    { method: 'GET', path: '/api/collections', handle: () => store.listCollections() },
    { method: 'GET', path: '/api/collections/changes', handle: () => store.collectionChanges() },
    {
      method: 'POST',
      path: '/api/collections',
      handle: ({ body }) => store.createCollection({ name: body.name, fields: body.fields, icon: body.icon }),
    },
    {
      method: 'PATCH',
      path: '/api/collections/:id',
      handle: ({ params, body }) => {
        const id = params.id as string;
        // Fields, name and icon change together or not at all. `was` is what a window with all fields got to begin with.
        return store.db.transaction(() => {
          let updated = body.fields === undefined ? undefined : store.updateFields(id, body.was === undefined ? body.fields : mergeFields(store, id, body.was, body.fields));
          if (body.name !== undefined || (body.fields === undefined && body.icon === undefined)) {
            updated = store.renameCollection(id, body.name);
          }
          if (body.icon !== undefined) updated = store.setCollectionIcon(id, body.icon);
          return updated ?? store.getCollection(id);
        }).immediate();
      },
    },
    // One field or one choice more. The fields that are there already are not sent, so none of them can be lost.
    { method: 'POST', path: '/api/collections/:id/fields', handle: ({ params, body }) => { growing(); return growField(store, params.id!, body); } },
    { method: 'POST', path: '/api/collections/:id/fields/:key/options', handle: ({ params, body }) => { growing(); return { option: growChoice(store, params.id!, params.key!, body.name) }; } },
    {
      method: 'DELETE',
      path: '/api/collections/:id',
      handle: ({ params }) => {
        store.deleteCollection(params.id as string);
        return { ok: true };
      },
    },
    {
      method: 'GET',
      path: '/api/collections/:id/records',
      handle: ({ params, query }) =>
        store.listRecords(params.id as string, {
          search: query.get('search') ?? undefined,
          limit: Number(query.get('limit')) || undefined,
          offset: Number(query.get('offset')) || undefined,
        }),
    },
    {
      method: 'POST',
      path: '/api/collections/:id/records',
      handle: ({ params, body }) => asWritten(() => store.createRecords(params.id as string, [body.data])[0]),
    },
    {
      method: 'POST',
      path: '/api/collections/:id/records/bulk',
      // A thousand rows, each with the longest source, still fit.
      bodyLimit: 8 * 1024 * 1024,
      handle: ({ params, body }) => {
        if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > LIMITS.bulk) {
          throw new LumenError('invalid_request');
        }
        const collectionId = params.id as string;
        const source = body.source === 'import' ? 'import' : 'app';
        try {
          const resolved = body.resolveRelations === true
            ? resolveRelations(store.getCollection(collectionId).fields, body.items, (target) => store.links.titlesInOrder(target))
            : undefined;
          const actor = source === 'import' ? 'import' : body.source === 'generate' ? 'model' : 'user';
          const items = resolved?.records ?? body.items as unknown[];
          const made = () => store.createRecords(collectionId, items, actor, generatedBy(body), { synthetic: actor === 'model' && body.synthetic === true });
          const create = () => actor === 'model' ? made() : asWritten(made);
          const origins = body.origins === undefined || source !== 'import' ? undefined : originsFrom(body.origins, items.length);
          const { records, unresolved } = source === 'import' ? store.db.transaction(() => {
            const made = create();
            const linked = resolved ? linkRows(store, collectionId, body.items as unknown[], made, resolved.unresolved) : { records: made, unresolved: undefined };
            if (origins) originFacts(store, linked.records, origins);
            return linked;
          }).immediate() : { records: create(), unresolved: resolved?.unresolved };
          logger?.log('info', source, 'records_bulk', 'Added records', { collectionId, count: records.length });
          return unresolved ? { records, unresolved } : records;
        } catch (error) {
          logger?.log('error', source, 'records_bulk', 'Could not add records', {
            collectionId, count: body.items.length,
            errorCode: error instanceof LumenError ? error.code : 'internal_error',
          });
          throw error;
        }
      },
    },
    {
      method: 'POST',
      path: '/api/records/delete',
      handle: ({ body }) => body.withUndo === true
        ? new HistoryStore(store).deleteWithUndo(body.ids)
        : { deleted: store.deleteRecords(body.ids) },
    },
    {
      method: 'POST',
      path: '/api/records/undo-delete',
      handle: ({ body }) => new HistoryStore(store).undoDelete(body.items),
    },
    { method: 'POST', path: '/api/collections/:id/convert', handle: ({ params, body }) => convertRecords(store, params.id!, body) },
    { method: 'POST', path: '/api/records/undo-convert', handle: ({ body }) => undoConvert(store, body) },
    {
      method: 'POST',
      path: '/api/records/duplicate',
      handle: ({ body }) => {
        const ids = body.ids;
        if (!Array.isArray(ids) || !ids.length || ids.length > LIMITS.bulk || ids.some((id) => typeof id !== 'string')) {
          throw new LumenError('invalid_request');
        }
        return store.db.transaction(() => ids.map((id) => {
          const record = store.getRecord(id);
          const copy = asWritten(() => store.createRecords(record.collectionId, [record.data], 'user', undefined, { synthetic: record.synthetic })[0]!);
          copyFacts(store, record.id, copy.id);
          return copy;
        })).immediate();
      },
    },
    {
      method: 'GET',
      path: '/api/records/:id/links',
      handle: ({ params }) => {
        store.getRecord(params.id as string);
        return store.links.links(params.id as string);
      },
    },
    {
      method: 'GET',
      path: '/api/titles',
      handle: ({ query }) =>
        store.links.titles(query.get('q') ?? '', query.get('collection') || undefined, Number(query.get('limit')) || 20),
    },
    {
      method: 'GET',
      path: '/api/graph',
      handle: ({ query }) => store.links.graph(query.get('collection') || undefined, undefined, query.get('first')?.split(',').slice(0, 200)),
    },
    { method: 'GET', path: '/api/records/:id', handle: ({ params }) => store.getRecord(params.id!) },
    {
      method: 'PUT',
      path: '/api/records/:id',
      // `changes` with the values they replace is safe beside other edits. Whole `data` replaces every field: an editor
      // that sends the revision it read is told when the record changed meanwhile.
      handle: ({ params, body }) => {
        const save = () => body.changes !== undefined ? store.changeRecord(params.id!, body.changes, body.base, generatedBy(body)) : store.db.transaction(() => {
          if (body.updatedAt !== undefined && store.getRecord(params.id!).updatedAt !== body.updatedAt) throw new LumenError('record_changed', 409);
          return store.updateRecord(params.id as string, body.data, generatedBy(body));
        }).immediate();
        return body.source === 'generate' ? save() : asWritten(save);
      },
    },
    {
      method: 'DELETE',
      path: '/api/records/:id',
      handle: ({ params }) => {
        store.deleteRecord(params.id as string);
        return { ok: true };
      },
    },
    {
      method: 'GET',
      path: '/api/collections/:id/export',
      handle: ({ params, query }) => {
        const format = EXPORT_FORMATS.find((item) => item === query.get('format'));
        if (!format) throw new LumenError('invalid_request');
        const collection = store.getCollection(params.id as string);
        const { records } = store.listRecords(collection.id, { limit: LIMITS.records });
        return {
          fileName: exportFileName(collection, format),
          content: exportCollection(collection, records, format),
        };
      },
    },
    {
      method: 'POST',
      path: '/api/collections/:id/generate',
      handle: ({ params, body, signal }) => generation.run(checked(params.id as string, body), signal),
    },
    {
      method: 'POST',
      path: '/api/collections/:id/generate/stream',
      handle: ({ params, body, signal }) => generation.stream(checked(params.id as string, body), signal),
    },
    {
      method: 'POST',
      path: '/api/collections/:id/ask',
      handle: ({ params, body, signal }) =>
        generation.ask(
          {
            collectionId: params.id as string,
            provider: String(body.provider ?? ''),
            model: typeof body.model === 'string' ? body.model : undefined,
            question: String(body.question ?? ''),
            recordIds: body.recordIds,
            locale: String(body.locale ?? 'en'),
          },
          signal
        ),
    },
  ];
}

function generateRequest(collectionId: string, body: Record<string, unknown>) {
  return {
    collectionId,
    provider: String(body.provider ?? ''),
    model: typeof body.model === 'string' ? body.model : undefined,
    instruction: String(body.instruction ?? ''),
    count: Number(body.count),
    locale: String(body.locale ?? 'en'),
    preview: body.preview === true,
    includeUsage: body.includeUsage === true,
    examples: body.examples,
  };
}
