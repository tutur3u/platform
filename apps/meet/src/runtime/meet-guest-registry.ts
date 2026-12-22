import type { Endpoint } from './api-registry';
import { routeParam, type RouteParams } from './route-match';

const guest = () => import('../app/api/meet-call/[meetingId]/guest/route');
const humanCheck = () =>
  import('../app/api/meet-call/[meetingId]/guest/human-check/route');
const humanCheckVerify = () =>
  import('../app/api/meet-call/[meetingId]/guest/human-check/verify/route');
const qaSession = () =>
  import('../app/api/meet-call/[meetingId]/guest/qa-session/route');

const meetingParams = (params: RouteParams) => ({
  params: Promise.resolve({ meetingId: routeParam(params, 'meetingId') }),
});

export const meetGuestEndpoints: Endpoint[] = [
  {
    pattern: '/api/meet-call/[meetingId]/guest/human-check',
    methods: {
      POST: async (request, params) =>
        (await humanCheck()).POST(request, meetingParams(params)),
    },
  },
  {
    pattern: '/api/meet-call/[meetingId]/guest/human-check/verify',
    methods: {
      POST: async (request, params) =>
        (await humanCheckVerify()).POST(request, meetingParams(params)),
    },
  },
  {
    pattern: '/api/meet-call/[meetingId]/guest/qa-session',
    methods: {
      POST: async (request, params) =>
        (await qaSession()).POST(request, meetingParams(params)),
      DELETE: async (request, params) =>
        (await qaSession()).DELETE(request, meetingParams(params)),
    },
  },
  {
    pattern: '/api/meet-call/[meetingId]/guest',
    methods: {
      POST: async (request, params) =>
        (await guest()).POST(request, meetingParams(params)),
      DELETE: async (request, params) =>
        (await guest()).DELETE(request, meetingParams(params)),
    },
  },
];
