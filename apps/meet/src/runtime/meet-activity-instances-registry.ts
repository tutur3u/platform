import type { Endpoint } from './api-registry';
import { routeParam, type RouteParams } from './route-match';

const apiActivityInstances = () =>
  import('../app/api/meet-call/[meetingId]/activity-instances/route');

const activityInstanceParams = (params: RouteParams) => ({
  params: Promise.resolve({ meetingId: routeParam(params, 'meetingId') }),
});

export const meetActivityInstancesEndpoint: Endpoint = {
  pattern: '/api/meet-call/[meetingId]/activity-instances',
  methods: {
    GET: async (request, params) =>
      (await apiActivityInstances()).GET(
        request,
        activityInstanceParams(params)
      ),
    POST: async (request, params) =>
      (await apiActivityInstances()).POST(
        request,
        activityInstanceParams(params)
      ),
  },
};
