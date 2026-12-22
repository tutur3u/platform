import { HistoryStore } from '../data/history';
import type { Store } from '../db/store';
import { EXPORT_FORMATS, exportCollection, exportFileName } from '../domain/export';
import { LIMITS } from '../domain/fields';
import { resolveRelations } from '../domain/resolve-relations';
import { LumenError } from '../errors';
import type { GenerationService } from '../generate/service';
import { redactStoredText } from '../secrets/redact';
import type { Logger } from '../logs/logger';
import type { Route } from './router';

export interface CoreContext {
  store: Store;
  generation: GenerationService;
  version: string;
  logger?: Logger;
  dataDir: string;
  /** Optional capabilities the UI shows sections for. */
  features: string[];
}

function generatedBy(body: Record<string, unknown>) {
  if (body.source !== 'generate' || typeof body.model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,199}$/.test(body.model)) return undefined;
  return redactStoredText(body.model) === body.model ? body.model : undefined;
}

export function coreRoutes({ store, generation, version, dataDir, features, logger }: CoreContext): Route[] {
  return [
    {
      method: 'GET',
      path: '/api/meta',
      handle: async () => ({
        version,
        dataDir,
        features,
        providers: await generation.providers(),
      }),
    },
    { method: 'GET', path: '/api/collections', handle: () => store.listCollections() },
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
        // Fields, name and icon change together or not at all.
        return store.db.transaction(() => {
          let updated = body.fields === undefined ? undefined : store.updateFields(id, body.fields);
          if (body.name !== undefined || (body.fields === undefined && body.icon === undefined)) {
            updated = store.renameCollection(id, body.name);
          }
          if (body.icon !== undefined) updated = store.setCollectionIcon(id, body.icon);
          return updated ?? store.getCollection(id);
        })();
      },
    },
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
      handle: ({ params, body }) => store.createRecords(params.id as string, [body.data])[0],
    },
    {
      method: 'POST',
      path: '/api/collections/:id/records/bulk',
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
          const records = store.createRecords(collectionId, resolved?.records ?? body.items, actor, generatedBy(body), {
            synthetic: actor === 'model' && body.synthetic === true,
          });
          logger?.log('info', source, 'records_bulk', 'Added records', { collectionId, count: records.length });
          return resolved ? { records, unresolved: resolved.unresolved } : records;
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
          return store.createRecords(record.collectionId, [record.data], 'user', undefined, { synthetic: record.synthetic })[0]!;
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
      handle: ({ query }) => store.links.graph(query.get('collection') || undefined),
    },
    { method: 'GET', path: '/api/records/:id', handle: ({ params }) => store.getRecord(params.id!) },
    {
      method: 'PUT',
      path: '/api/records/:id',
      handle: ({ params, body }) => store.updateRecord(params.id as string, body.data, generatedBy(body)),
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
      handle: ({ params, body, signal }) => generation.run(generateRequest(params.id as string, body), signal),
    },
    {
      method: 'POST',
      path: '/api/collections/:id/generate/stream',
      handle: ({ params, body, signal }) => generation.stream(generateRequest(params.id as string, body), signal),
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
