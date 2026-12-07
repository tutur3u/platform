import type { Endpoint } from './api-registry';
import { routeParam } from './route-match';

const apiParleyScenarios = () =>
  import('../app/api/meet-call/[meetingId]/parley-scenarios/route');
const apiParleyScenarioSnapshot = () =>
  import('../app/api/meet-call/[meetingId]/parley-scenarios/snapshot/route');
const apiScenarioCard = () =>
  import('../app/api/meet-call/[meetingId]/scenario/route');
const apiScenarioNotes = () =>
  import('../app/api/meet-call/[meetingId]/scenario/notes/route');

/** The Parley scenario picker, activity snapshot lock, immutable card, and facilitator notes. */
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
  {
    pattern: '/api/meet-call/[meetingId]/parley-scenarios/snapshot',
    methods: {
      POST: async (request, params) =>
        (await apiParleyScenarioSnapshot()).POST(request, {
          params: Promise.resolve({
            meetingId: routeParam(params, 'meetingId'),
          }),
        }),
    },
  },
  {
    pattern: '/api/meet-call/[meetingId]/scenario',
    methods: {
      GET: async (request, params) =>
        (await apiScenarioCard()).GET(request, {
          params: Promise.resolve({
            meetingId: routeParam(params, 'meetingId'),
          }),
        }),
    },
  },
  {
    pattern: '/api/meet-call/[meetingId]/scenario/notes',
    methods: {
      GET: async (request, params) =>
        (await apiScenarioNotes()).GET(request, {
          params: Promise.resolve({
            meetingId: routeParam(params, 'meetingId'),
          }),
        }),
      POST: async (request, params) =>
        (await apiScenarioNotes()).POST(request, {
          params: Promise.resolve({
            meetingId: routeParam(params, 'meetingId'),
          }),
        }),
    },
  },
];
