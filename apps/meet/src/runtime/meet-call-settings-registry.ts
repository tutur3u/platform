import type { Endpoint } from './api-registry';
import { routeParam, type RouteParams } from './route-match';

const analytics = () =>
  import('../app/api/meet-call/[meetingId]/analytics/route');
const aiUsage = () => import('../app/api/meet-call/[meetingId]/ai-usage/route');
const settings = () =>
  import('../app/api/meet-call/[meetingId]/settings/route');

const meetingParams = (params: RouteParams) => ({
  params: Promise.resolve({ meetingId: routeParam(params, 'meetingId') }),
});

export const meetCallSettingsEndpoints: Endpoint[] = [
  {
    pattern: '/api/meet-call/[meetingId]/analytics',
    methods: {
      GET: async (request, params) =>
        (await analytics()).GET(request, meetingParams(params)),
    },
  },
  {
    pattern: '/api/meet-call/[meetingId]/ai-usage',
    methods: {
      GET: async (request, params) =>
        (await aiUsage()).GET(request, meetingParams(params)),
    },
  },
  {
    pattern: '/api/meet-call/[meetingId]/settings',
    methods: {
      GET: async (request, params) =>
        (await settings()).GET(request, meetingParams(params)),
      PATCH: async (request, params) =>
        (await settings()).PATCH(request, meetingParams(params)),
    },
  },
];
