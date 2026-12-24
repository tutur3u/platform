import { undoEntry } from '../chat-changes/undo-created';
import type { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import type { LearningService } from '../learning/service';
import type { Route } from './router';

const ORIGINS = new Set(['user', 'suggestion']);

/** Direct links between records: make, label, remove and restore, and graph edges. */
export function relationshipRoutes(relationships: RelationshipStore, store: Store): Route[] {
  return [
    /** Undo of an entry that was just saved. It looks here, not on the page, at what somebody added to it since. */
    { method: 'POST', path: '/api/records/:id/undo-new', optionalBody: true, bodyLimit: 16_384, handle: ({ params, body }) => undoEntry(store, relationships, params.id!, body) },
    { method: 'GET', path: '/api/records/:id/relationships', handle: ({ params }) => ({ relationships: relationships.forRecord(params.id!) }) },
    { method: 'GET', path: '/api/relationships/edges', handle: ({ query }) => ({ edges: relationships.edges(query.get('collection') ?? undefined) }) },
    {
      method: 'POST', path: '/api/relationships', bodyLimit: 4_096,
      handle: ({ body }) => {
        const origin = typeof body.origin === 'string' && ORIGINS.has(body.origin) ? body.origin as 'user' | 'suggestion' : 'user';
        return relationships.create({ sourceId: body.sourceId, targetId: body.targetId, label: body.label, origin, originRef: 'app' });
      },
    },
    { method: 'PATCH', path: '/api/relationships/:id', bodyLimit: 4_096, handle: ({ params, body }) => relationships.relabel(params.id!, body.label) },
    { method: 'DELETE', path: '/api/relationships/:id', handle: ({ params, query }) => relationships.remove(params.id!, query.has('revision') ? Number(query.get('revision')) : undefined) },
    { method: 'POST', path: '/api/relationships/:id/restore', optionalBody: true, handle: ({ params }) => relationships.restore(params.id!) },
  ];
}

/** Learning from chat: settings, a turn's proposals, and the user's answers to them. */
export function learningRoutes(learning: LearningService): Route[] {
  return [
    { method: 'GET', path: '/api/learning/settings', handle: () => learning.settings() },
    { method: 'PUT', path: '/api/learning/settings', bodyLimit: 4_096, handle: ({ body }) => learning.saveSettings(body) },
    { method: 'GET', path: '/api/learning/review', handle: ({ query }) => ({ items: learning.review(Number(query.get('limit') ?? 100) || 100) }) },
    { method: 'GET', path: '/api/learning/turns/:turnId', handle: ({ params }) => learning.list(params.turnId!) },
    {
      method: 'POST', path: '/api/learning/threads/:threadId/turns/:turnId/scan', optionalBody: true, bodyLimit: 1_024,
      handle: ({ params, body }) => learning.scan(params.threadId!, params.turnId!, body.apply === true),
    },
    {
      method: 'POST', path: '/api/learning/threads/:threadId/turns/:turnId/extract', bodyLimit: 4_096,
      handle: ({ params, body, signal }) => learning.extract(params.threadId!, params.turnId!, body, signal),
    },
    {
      method: 'POST', path: '/api/learning/items/:id/:action', optionalBody: true, bodyLimit: 8_192,
      handle: ({ params, body }) => {
        if (params.action === 'accept') return learning.accept(params.id!, body);
        if (params.action === 'skip') return learning.skip(params.id!);
        if (params.action === 'undo') return learning.undo(params.id!);
        throw new LumenError('not_found', 404);
      },
    },
  ];
}
