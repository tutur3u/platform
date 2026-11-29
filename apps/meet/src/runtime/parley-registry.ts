import type { Endpoint } from './api-registry';
import { routeParam } from './route-match';

const apiParleyScenarios = () =>
  import('../app/api/meet-call/[meetingId]/parley-scenarios/route');

/** The Parley activity's scenario picker. */
export const parleyEndpoints: Endpoint[] = [
  {
    pattern: '/api/meet-call/[meetingId]/parley-scenarios',
    methods: {
      GET: async (request, params) =>
        (await apiParleyScenarios()).GET(request, {
          params: Promise.resolve({
            meetingId: routeParam(params, 'meetingId'),
          }),
        }),
    },
  },
];
