import { z } from 'zod';
import { LumenError } from '../errors';
import type { Autopilot } from '../mind/autopilot';
import type { Route } from './router';

const seen = z.strictObject({ link: z.string().min(1).max(80), seen: z.number().int().nonnegative() });

/** What Lumen improves, what it did run by run, and the way back. */
export function improveRoutes({ improvements }: Pick<Autopilot, 'improvements'>): Route[] {
  return [
    { method: 'GET', path: '/api/improve', handle: () => improvements.summary() },
    { method: 'GET', path: '/api/improve/runs', handle: ({ query }) => improvements.runs(Number(query.get('before')) || undefined) },
    { method: 'GET', path: '/api/improve/runs/:id', handle: ({ params }) => ({ links: improvements.links(params.id!) }) },
    { method: 'POST', path: '/api/improve/runs/:id/undo', optionalBody: true, handle: ({ params }) => improvements.undoRun(params.id!) },
    { method: 'POST', path: '/api/improve/links/:id/undo', bodyLimit: 256, handle: ({ params, body }) => {
      const input = seen.safeParse(body);
      const id = Number(params.id);
      if (!input.success || !Number.isSafeInteger(id)) throw new LumenError('invalid_request');
      return improvements.undoLink(id, input.data.link, input.data.seen);
    } },
  ];
}
