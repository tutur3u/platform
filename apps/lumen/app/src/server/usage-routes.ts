import type { ModelCatalog } from '../model-catalog/service';
import { LumenError } from '../errors';
import { USAGE_DIMENSIONS, type UsageDimension } from '../usage/types';
import type { UsageStore } from '../usage/service';
import type { Route } from './router';

export function usageRoutes(catalog: ModelCatalog, usage: UsageStore): Route[] {
  return [
    { method: 'GET', path: '/api/models/catalog', handle: () => catalog.list() },
    { method: 'POST', path: '/api/models/catalog', optionalBody: true, handle: () => catalog.refresh() },
    {
      method: 'GET', path: '/api/usage/events',
      handle: ({ query }) => {
        const end = Math.min(Number(query.get('end')) || Date.now(), Date.now());
        const start = Math.max(0, Number(query.get('start')) || end - 30 * 86_400_000, end - 366 * 86_400_000);
        const dimension = query.get('dimension');
        const name = query.get('name') ?? undefined;
        if (dimension && !Object.hasOwn(USAGE_DIMENSIONS, dimension) || name && name.length > 200) throw new LumenError('invalid_request');
        const before = Math.max(1, Math.trunc(Number(query.get('before'))) || Number.MAX_SAFE_INTEGER);
        return usage.events({ start, end, before, dimension: dimension as UsageDimension | undefined, name });
      },
    },
    {
      method: 'GET', path: '/api/usage',
      handle: ({ query }) => usage.overview(Math.max(1, Math.min(90, Math.trunc(Number(query.get('days'))) || 30)), query.get('timezone') ?? undefined),
    },
  ];
}
