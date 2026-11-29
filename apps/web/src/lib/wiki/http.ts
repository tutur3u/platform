import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  attachSupabaseAuthUser,
  createAppSessionUser,
  getAppSessionClaimsFromRequest,
  hasAppLogoutFence,
  hasSupportedSupabaseAuthCookie,
} from '@tuturuuu/auth/app-session';
import {
  CLI_APP_ACCESS_SCOPE,
  CLI_APP_TARGET_APP,
} from '@tuturuuu/auth/cli-session';
import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import {
  createAdminClient,
  createClient,
  getBearerAccessToken,
} from '@tuturuuu/supabase/next/server';
import type { Database } from '@tuturuuu/types/db';
import {
  checkUserSuspension,
  isUserCurrentlySuspended,
} from '@tuturuuu/utils/abuse-protection/user-suspension';
import { getBearerAppCoordinationToken } from '@tuturuuu/utils/app-coordination-token';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { getFeatureFlag } from '@tuturuuu/utils/feature-flags/core';
import {
  normalizeWorkspaceId,
  WorkspaceNotFoundError,
} from '@tuturuuu/utils/workspace-helper';
import {
  type WikiPutResult,
  type WikiSpaceAccess,
  type WikiSpaceRole,
  wikiSourcePathSchema,
  wikiSourceSpaceSlugSchema,
} from '@tuturuuu/wiki-core/source';
import { connection } from 'next/server';
import { z } from 'zod';
import {
  loadWikiSpaceForViewer,
  loadWikiWorkspaceViewer,
  WikiAccessError,
  type WikiWorkspaceViewer,
} from './access';
import { verifyConfiguredAppSessionRequest } from '../api-auth-app-session';
import { checkRateLimit } from '../rate-limit';
import { withoutAppSessionAuthHeaders } from '../supabase-session-request';
import type { WikiSpaceRow } from './db';
import { scopeWikiDisplayNames } from './name-scope';

export class WikiHttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

type WorkspaceParams = { wsId: string };
type SpaceParams = WorkspaceParams & { space: string };
type RouteContext<Params> = { params: Promise<Params> };

export interface WikiRequest {
  wsId: string;
  actorId: string;
  viewer: WikiWorkspaceViewer;
  query: URLSearchParams;
  shareToken: string | null;
  req: Request;
  supabase: SupabaseClient<Database>;
}

export interface WikiSpaceRequest extends WikiRequest {
  space: WikiSpaceRow;
  access: WikiSpaceAccess;
  spaceRole: WikiSpaceRole | null;
}

export function notFound(message = 'Wiki page not found'): never {
  throw new WikiHttpError(404, message);
}

export function wikiJson(data: unknown, status = 200) {
  return Response.json(data, { status });
}

export function wikiPutResponse(result: WikiPutResult) {
  const statuses = {
    created: 201,
    updated: 200,
    unchanged: 200,
    conflict: 409,
    parent_missing: 422,
  };
  return wikiJson(result, statuses[result.status]);
}

export function wikiInput<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown
): z.output<Schema> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path.join('.');
    const message = issue?.message ?? 'Invalid wiki request';
    throw new WikiHttpError(400, field ? `${field}: ${message}` : message);
  }
  return result.data;
}

async function readBoundedWikiJson(
  req: Request,
  maxBytes: number
): Promise<unknown> {
  const tooLarge = () =>
    new WikiHttpError(413, 'Wiki request body is too large');
  if (Number(req.headers.get('content-length')) > maxBytes) throw tooLarge();
  const reader = req.body?.getReader();
  if (!reader) throw new SyntaxError('Missing body');
  const decoder = new TextDecoder();
  let length = 0;
  const text: string[] = [];
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      text.push(decoder.decode(value, { stream: true }));
    }
    text.push(decoder.decode());
    return JSON.parse(text.join(''));
  } finally {
    reader.releaseLock();
  }
}

export async function wikiBody<Schema extends z.ZodType>(
  schema: Schema,
  req: Request,
  maxBytes?: number
) {
  let body: unknown;
  try {
    body =
      maxBytes === undefined
        ? await req.json()
        : await readBoundedWikiJson(req, maxBytes);
  } catch (error) {
    if (error instanceof WikiHttpError) throw error;
    throw new WikiHttpError(400, 'Expected a JSON body');
  }
  return wikiInput(schema, body);
}

export function wikiPath(query: URLSearchParams) {
  return wikiInput(wikiSourcePathSchema, query.get('path'));
}

const CLI_MUTATION_RATE_LIMIT = { windowMs: 60_000, maxRequests: 120 };

/**
 * `ttr wiki` signs in with a CLI app session: an `Authorization: Bearer
 * ttr_app_...` token carrying the `cli:access` scope. Only that bearer is
 * read here; app-session cookies never select this path, so a browser keeps
 * its Supabase session. A verified CLI user is checked for suspension (a
 * failed lookup refuses the request) and write rate limits, then resolves to an admin-backed client plus an explicit
 * principal so membership and space access are still checked for that user.
 */
async function resolveWikiActor(req: Request, routeParams: WorkspaceParams) {
  const bearer = getBearerAppCoordinationToken(req);
  const preferSupabase =
    !bearer &&
    (getBearerAccessToken(req) || hasSupportedSupabaseAuthCookie(req));
  // Explicit app bearers cannot fall back to a companion app cookie.
  const wikiRequest = bearer
    ? {
        headers: new Headers({ authorization: `Bearer ${bearer}` }),
        url: req.url,
      }
    : req;
  if (
    !preferSupabase &&
    (!bearer || !hasAppLogoutFence(req)) &&
    getAppSessionClaimsFromRequest(wikiRequest, { targetApp: 'wiki' })
  ) {
    const { resolveSessionAuthContext } = await import('@/lib/api-auth');
    const session = await resolveSessionAuthContext(wikiRequest, {
      allowAppSessionAuth: { targetApp: 'wiki' },
    });
    if (!session.ok) throw new WikiHttpError(401, 'Unauthorized');
    if (await isUserCurrentlySuspended(session.user.id))
      throw new WikiHttpError(403, 'Account suspended');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const limit = await checkRateLimit(
        `wiki:app:mutate:${session.user.id}`,
        CLI_MUTATION_RATE_LIMIT
      );
      if (!('allowed' in limit))
        throw new WikiHttpError(429, 'Too many Wiki requests');
    }
    return {
      user: session.user,
      supabase: session.supabase,
      appSession: true,
    };
  }
  if (bearer) {
    const verification = await verifyConfiguredAppSessionRequest(
      {
        headers: new Headers({ authorization: `Bearer ${bearer}` }),
        url: req.url,
      },
      { targetApp: CLI_APP_TARGET_APP, requiredScope: CLI_APP_ACCESS_SCOPE },
      routeParams
    );
    if (!verification.ok) throw new WikiHttpError(401, 'Unauthorized');
    const user = createAppSessionUser(verification.claims);
    if (await isUserCurrentlySuspended(user.id))
      throw new WikiHttpError(403, 'Account suspended');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const limit = await checkRateLimit(
        `wiki:cli:mutate:${user.id}`,
        CLI_MUTATION_RATE_LIMIT
      );
      if (!('allowed' in limit))
        throw new WikiHttpError(429, 'Too many Wiki requests');
    }
    const admin = (await createAdminClient({
      noCookie: true,
    })) as SupabaseClient<Database>;
    const supabase = attachSupabaseAuthUser(
      admin,
      user
    ) as SupabaseClient<Database>;
    return {
      user,
      supabase,
      appSession: true,
    };
  }
  const request = preferSupabase
    ? new Request(req.url, {
        method: req.method,
        headers: withoutAppSessionAuthHeaders(req),
      })
    : req;
  const supabase = await createClient(request);
  const { user, authError } = await resolveAuthenticatedSessionUser(supabase);
  if (!user || authError) throw new WikiHttpError(401, 'Unauthorized');
  if ((await checkUserSuspension(user.id)).suspended)
    throw new WikiHttpError(403, 'Account suspended');
  return { user, supabase, appSession: false, request };
}

export function wikiRoute<Params extends WorkspaceParams>(
  action: (context: WikiRequest, params: Params) => Promise<Response>,
  hidden?: (query: URLSearchParams) => Response
) {
  return async (req: Request, { params }: RouteContext<Params>) => {
    let response: Response;
    try {
      await connection();
      const resolvedParams = await params;
      const { user, supabase, appSession, request } = await resolveWikiActor(
        req,
        resolvedParams
      );

      const wsId = await normalizeWorkspaceId(resolvedParams.wsId, supabase);
      if (!z.guid().safeParse(wsId).success) notFound('Workspace not found');
      const viewer = await loadWikiWorkspaceViewer({
        wsId,
        userId: user.id,
        request,
        principal: appSession
          ? { user: { id: user.id, email: user.email ?? null }, supabase }
          : undefined,
      });
      if (appSession)
        scopeWikiDisplayNames(supabase, {
          wsId,
          actorId: user.id,
          actorIsMember: viewer.workspaceMember,
        });
      const rootRead =
        wsId === ROOT_WORKSPACE_ID &&
        (req.method === 'GET' || req.method === 'HEAD');
      const query = new URL(req.url).searchParams;
      if (!rootRead && !(await getFeatureFlag(wsId, 'ENABLE_WIKI'))) {
        if (viewer.workspaceMember)
          throw new WikiHttpError(403, 'Wiki is disabled');
        response =
          hidden?.(query) ?? wikiJson({ message: 'Wiki space not found' }, 404);
      } else {
        response = await action(
          {
            wsId,
            actorId: user.id,
            viewer,
            query,
            shareToken: req.headers.get('X-Wiki-Share-Token'),
            req,
            supabase,
          },
          resolvedParams
        );
      }
    } catch (error) {
      if (error instanceof WorkspaceNotFoundError) {
        response = wikiJson({ message: 'Workspace not found' }, 404);
      } else if (
        error instanceof WikiHttpError ||
        (error instanceof WikiAccessError && error.status < 500)
      ) {
        response = wikiJson({ message: error.message }, error.status);
      } else {
        console.error(
          'Wiki request failed',
          error instanceof Error ? error.name : 'Database error',
          typeof error === 'object' && error && 'code' in error
            ? error.code
            : undefined
        );
        response = wikiJson({ message: 'Wiki request failed' }, 500);
      }
    }
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  };
}

export function wikiSpaceRoute<Params extends SpaceParams = SpaceParams>(
  permission: keyof WikiSpaceAccess | 'member',
  action: (context: WikiSpaceRequest, params: Params) => Promise<Response>
) {
  return wikiRoute<Params>(async (context, params) => {
    const slug = wikiSourceSpaceSlugSchema.safeParse(params.space);
    if (!slug.success) notFound('Wiki space not found');
    const result = await loadWikiSpaceForViewer({
      wsId: context.wsId,
      slug: slug.data,
      viewer: context.viewer,
      shareToken: context.shareToken,
    });
    if (!result || result.space.archived_at) notFound('Wiki space not found');
    const allowed =
      permission === 'member'
        ? context.viewer.workspaceMember || result.spaceRole !== null
        : result.access[permission];
    if (!allowed) throw new WikiHttpError(403, 'Forbidden');
    return action({ ...context, ...result }, params);
  });
}
