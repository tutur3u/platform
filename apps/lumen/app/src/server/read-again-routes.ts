import { z } from 'zod';
import { LumenError } from '../errors';
import type { ReadAgain } from '../read-again/service';
import { AGAIN_AT_ONCE } from '../read-again/types';
import type { Route } from './router';
import { returning } from '../secrets/hidden';

const some = z.strictObject({ ids: z.array(z.string().min(1).max(1_100)).min(1).max(AGAIN_AT_ONCE).optional() });
const items = z.strictObject({ items: z.array(z.strictObject({ record: z.string().min(1).max(100), version: z.number().int().positive(), expect: z.number().int().positive() })).min(1).max(5_000) });

/** Files that an older version of Lumen read: which of them differ now, reading them again, and taking that back. */
export function readAgainRoutes(again: ReadAgain, changed: () => void): Route[] {
  const valid = <T>(schema: z.ZodType<T>, value: unknown) => {
    const result = schema.safeParse(value);
    if (!result.success) throw new LumenError('invalid_request');
    return result.data;
  };
  return [
    { method: 'GET', path: '/api/read-again', handle: () => again.state() },
    { method: 'POST', path: '/api/read-again', optionalBody: true, bodyLimit: 65_536, handle: async ({ body }) => {
      const done = await again.run(valid(some, body ?? {}).ids);
      changed();
      return done;
    } },
    { method: 'POST', path: '/api/read-again/undo/look', bodyLimit: 1_048_576, handle: ({ body }) => ({ asks: again.asks(valid(items, body).items) }) },
    { method: 'POST', path: '/api/read-again/undo', bodyLimit: 1_048_576, handle: ({ query, body }) => {
      const done = returning(query, () => again.undo(valid(items, body).items));
      changed();
      return done;
    } },
  ];
}
