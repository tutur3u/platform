import { LumenError } from '../errors';
import type { Engines } from '../local-ai/engines';
import type { LocalJobs } from '../local-ai/jobs';
import type { Route } from './router';

/** The programs that run models on this computer. */
export function engineRoutes(engines: Engines, jobs: LocalJobs): Route[] {
  return [
    { method: 'GET', path: '/api/local-ai/engines', handle: () => engines.list() },
    { method: 'POST', path: '/api/local-ai/engines/:id/open', handle: async ({ params }) => { await engines.open(params.id as string); return { ok: true }; } },
    { method: 'POST', path: '/api/local-ai/engines/lmstudio/check', handle: async () => ({ updates: await engines.check() }) },
    {
      method: 'POST', path: '/api/local-ai/engines/lmstudio/update',
      handle: ({ body }) => {
        if (body.consent !== true) throw new LumenError('local_consent_required', 409);
        // The same place as a download, so the two never run at once.
        return jobs.start('lmstudio', async ({ signal }) => { await engines.update(signal); return undefined; }, { phase: 'updating' });
      },
    },
  ];
}
