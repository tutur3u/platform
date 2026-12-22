import type { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import type { GenerationService } from '../generate/service';
import { PlanService } from '../plans/service';
import type { Route } from './router';

export function planRoutes(store: Store, relationships: RelationshipStore, generation: GenerationService): Route[] {
  const plans = new PlanService(store, relationships, generation);
  const path = '/api/plans/:threadId/turns/:id';
  return [
    {
      method: 'GET', path: '/api/plans/:threadId',
      handle: ({ params }) => plans.list(params.threadId!),
    },
    {
      method: 'POST', path: `${path}/generate`, bodyLimit: 40_960,
      handle: ({ params, body, signal }) => plans.generate(params.threadId!, params.id!, body, signal),
    },
    {
      method: 'POST', path, bodyLimit: 65_536,
      handle: ({ params, body, signal }) => plans.act(params.threadId!, params.id!, body, signal),
    },
  ];
}
