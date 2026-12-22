import type { EmbeddingService } from '../embeddings/service';
import { LumenError } from '../errors';
import type { Route } from './router';

export function embeddingRoutes(embeddings: EmbeddingService): Route[] {
  return [
    { method: 'GET', path: '/api/embeddings/status', handle: () => embeddings.status() },
    {
      method: 'POST', path: '/api/embeddings/index', optionalBody: true,
      handle: ({ body, signal }) => {
        if (body.collectionId !== undefined && (typeof body.collectionId !== 'string' || !body.collectionId)) {
          throw new LumenError('invalid_request');
        }
        return embeddings.index(body.collectionId ?? null, signal);
      },
    },
    {
      method: 'GET', path: '/api/records/:id/related',
      handle: ({ params, query }) => embeddings.related(params.id as string, query.get('limit')),
    },
  ];
}
