import { z } from 'zod';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { filesRead } from '../mind/import-many';
import type { Autopilot } from '../mind/autopilot';
import type { WorkBoard } from '../work/board';
import { type WorkDetails, workDetails } from '../work/details';
import { type Work, WORK_ACTIONS } from '../work/types';
import type { Route } from './router';

const wanted = z.strictObject({ id: z.string().min(1).max(200), action: z.enum(WORK_ACTIONS) });

const reason = z.strictObject({ reason: z.string().regex(/^[a-z_]{1,64}$/) });

/** Everything that takes time, and what the person wants done with it. */
export function workRoutes(store: Store, mind: Autopilot, board: WorkBoard): Route[] {
  const { sources } = mind;
  const view = (): Work => ({ jobs: board.jobs(), files: filesRead(store, sources) });
  return [
    { method: 'GET', path: '/api/work', handle: view },
    { method: 'POST', path: '/api/work', bodyLimit: 1_024, handle: ({ body }) => {
      const input = wanted.safeParse(body);
      if (!input.success) throw new LumenError('invalid_request');
      board.act(input.data.id, input.data.action);
      return view();
    } },
    { method: 'GET', path: '/api/work/details', handle: (): WorkDetails => workDetails(store, sources, mind.finder.last) },
    { method: 'POST', path: '/api/work/again', bodyLimit: 1_024, handle: ({ body }) => {
      const input = reason.safeParse(body);
      if (!input.success) throw new LumenError('invalid_request');
      for (const { id, paused } of sources.list()) if (!paused) sources.retry(id, input.data);
      void mind.run(true);
      return view();
    } },
  ];
}
