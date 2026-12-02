import type { Endpoint } from './api-registry';
import { routeParam, type RouteParams } from './route-match';

const apiMiraActivityDraft = () =>
  import('../app/api/meet-call/[meetingId]/live-activities/mira-draft/route');
const apiMiraActivityAnalysis = () =>
  import('../app/api/meet-call/[meetingId]/live-activities/mira-analysis/route');

const meetingParams = (params: RouteParams) => ({
  params: Promise.resolve({ meetingId: routeParam(params, 'meetingId') }),
});

/** Private Mira for live activities: drafting and the assessment analysis. */
export const meetActivityMiraEndpoints: Endpoint[] = [
  {
    pattern: '/api/meet-call/[meetingId]/live-activities/mira-draft',
    methods: {
      POST: async (request, params) =>
        (await apiMiraActivityDraft()).POST(request, meetingParams(params)),
    },
  },
  {
    pattern: '/api/meet-call/[meetingId]/live-activities/mira-analysis',
    methods: {
      POST: async (request, params) =>
        (await apiMiraActivityAnalysis()).POST(request, meetingParams(params)),
    },
  },
];
