import type { Store } from '../db/store';
import { Studio } from '../studio/service';
import type { Route } from './router';

export function studioRoutes(store: Store): Route[] {
  const studio = new Studio(store);
  return [
    { method: 'GET', path: '/api/studio', handle: () => studio.library() },
    { method: 'POST', path: '/api/studio/entries', bodyLimit: 16_384, handle: ({ body }) => studio.save(body, undefined, 'user') },
    {
      method: 'PUT', path: '/api/studio/entries/:id', bodyLimit: 16_384,
      handle: ({ params, body }) => studio.save(body, params.id!, 'user'),
    },
    {
      method: 'DELETE', path: '/api/studio/entries/:id',
      handle: ({ params, query }) => studio.remove(params.id!, query.get('revision')),
    },
    { method: 'GET', path: '/api/studio/chat/:id/status', handle: ({ params }) => studio.status(params.id!) },
    { method: 'GET', path: '/api/studio/chat/:id', handle: ({ params }) => studio.choices(params.id!) },
    {
      method: 'PUT', path: '/api/studio/chat/:id', bodyLimit: 1024,
      handle: ({ params, body }) => studio.select(params.id!, body),
    },
    { method: 'PUT', path: '/api/studio/tools', bodyLimit: 512, handle: ({ body }) => studio.configure(body) },
    { method: 'POST', path: '/api/studio/scan', bodyLimit: 512, handle: ({ body }) => studio.scan(body) },
    { method: 'POST', path: '/api/studio/approve', bodyLimit: 512, handle: ({ body }) => studio.approve(body) },
  ];
}
