import type { Endpoint } from './api-registry';
import { routeParam, type RouteParams } from './route-match';

const apiActivityInstances = () =>
  import('../app/api/meet-call/[meetingId]/activity-instances/route');
const apiWorkspaceItems = () =>
  import('../app/api/meet-call/[meetingId]/workspace-items/route');
const apiWorkspaceItemContent = () =>
  import('../app/api/meet-call/[meetingId]/workspace-items/content/route');
const apiWorkspaceItemShare = () =>
  import('../app/api/meet-call/[meetingId]/workspace-items/share/route');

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

/** The workspace item picker and creator. */
export const meetWorkspaceItemsEndpoint: Endpoint = {
  pattern: '/api/meet-call/[meetingId]/workspace-items',
  methods: {
    GET: async (request, params) =>
      (await apiWorkspaceItems()).GET(request, activityInstanceParams(params)),
    POST: async (request, params) =>
      (await apiWorkspaceItems()).POST(request, activityInstanceParams(params)),
  },
};

/** Embedded workspace item content loader and revision-checked saver. */
export const meetWorkspaceItemContentEndpoint: Endpoint = {
  pattern: '/api/meet-call/[meetingId]/workspace-items/content',
  methods: {
    GET: async (request, params) =>
      (await apiWorkspaceItemContent()).GET(
        request,
        activityInstanceParams(params)
      ),
    PUT: async (request, params) =>
      (await apiWorkspaceItemContent()).PUT(
        request,
        activityInstanceParams(params)
      ),
  },
};

/** Explicit sharing settings for an embedded workspace item. */
export const meetWorkspaceItemShareEndpoint: Endpoint = {
  pattern: '/api/meet-call/[meetingId]/workspace-items/share',
  methods: {
    GET: async (request, params) =>
      (await apiWorkspaceItemShare()).GET(
        request,
        activityInstanceParams(params)
      ),
    POST: async (request, params) =>
      (await apiWorkspaceItemShare()).POST(
        request,
        activityInstanceParams(params)
      ),
  },
};
