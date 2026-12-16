import 'server-only';

import type {
  OfficeAccess,
  OfficeContent,
  OfficeKind,
} from '@tuturuuu/internal-api/office';
import {
  normalizeWorkspaceId,
  WorkspaceAuthError,
  WorkspaceNotFoundError,
} from '@tuturuuu/utils/workspace-helper';
import { connection } from 'next/server';
import {
  RequestActorError,
  resolveRequestActor,
} from '@/lib/app-session-actor';
import {
  loadWikiWorkspaceViewer,
  type WikiWorkspaceViewer,
} from '@/lib/wiki/access';
import {
  loadOfficeItem,
  officeKindEnabled,
  officeShareTokenPattern,
} from './access';
import type { OfficeItemMetadata } from './db';
import { idInput } from './input';
import { notFound, officeError, OfficeHttpError } from './response';

type WorkspaceParams = { wsId: string };
type ItemParams = WorkspaceParams & { id: string };

/** Satellite app sessions and the one item kind each may reach. */
const OFFICE_APP_KINDS = { slides: 'slides', sheets: 'sheet' } as const;

type OfficeRequest = {
  wsId: string;
  viewer: WikiWorkspaceViewer;
  /** Set for a Slides or Sheets app session, which reaches only this kind. */
  appKind: OfficeKind | null;
  shareToken: string | null;
  req: Request;
  query: URLSearchParams;
};
export type SignedOfficeRequest = OfficeRequest & { actorId: string };
export type OfficeItemRequest = OfficeRequest & {
  item: OfficeItemMetadata & { content?: OfficeContent };
  memberAccess: boolean;
  access: OfficeAccess;
};

export function requireOfficeActor(
  context: OfficeRequest
): SignedOfficeRequest {
  if (!context.viewer.userId) throw new OfficeHttpError('unauthorized');
  return { ...context, actorId: context.viewer.userId };
}

export async function requireOfficeFlag(
  context: OfficeRequest,
  kind: OfficeKind
) {
  if (await officeKindEnabled(context.wsId, kind)) return;
  if (!context.viewer.workspaceMember) notFound();
  throw new OfficeHttpError('kind_disabled');
}

/** An app session only lists, creates and opens items of its own kind. */
export function requireOfficeAppKind(
  context: OfficeRequest,
  kind: OfficeKind | undefined
) {
  if (context.appKind && kind !== context.appKind) notFound();
}

async function loadReadableItem(
  context: OfficeRequest,
  id: string,
  includeContent = false
) {
  if (!idInput.safeParse(id).success) notFound();
  const result = await loadOfficeItem(
    context.wsId,
    id,
    context.viewer,
    context.shareToken,
    includeContent
  );
  if (!result) notFound();
  requireOfficeAppKind(context, result.item.kind);
  await requireOfficeFlag(context, result.item.kind);
  return result;
}

export async function requireOfficeParent(
  context: OfficeRequest,
  id: string,
  write = false
) {
  const { item, access } = await loadReadableItem(context, id);
  if (item.kind !== 'folder') notFound();
  if (write && !access.canEdit) throw new OfficeHttpError('forbidden');
  return access;
}

/**
 * Requires write access to a destination and reports whether the caller also
 * manages it, which sharing an item beyond the workspace requires.
 */
export async function requireOfficeDestination(
  context: OfficeRequest,
  parentId?: string | null
): Promise<{ canManage: boolean }> {
  if (parentId) {
    const access = await requireOfficeParent(context, parentId, true);
    return { canManage: access.canManage };
  }
  if (!context.viewer.workspaceMember) notFound();
  if (!context.viewer.canManageDocuments)
    throw new OfficeHttpError('forbidden');
  return { canManage: true };
}

function officeRoute<Params extends WorkspaceParams>(
  action: (
    context: OfficeRequest,
    params: Params
  ) => Response | Promise<Response>,
  { allowShareRead = false, history = false } = {}
) {
  return async (req: Request, { params }: { params: Promise<Params> }) => {
    try {
      await connection();
      if (history && req.headers.has('X-Office-Share-Token')) notFound();
      const resolved = await params;
      const actor = await resolveRequestActor(req, {
        appTargets: ['slides', 'sheets'],
        routeParams: resolved,
        rateLimitKeyPrefix: 'office',
        failClosedSupabaseSuspension: true,
      });
      const { supabase, request, principal } = actor;
      const actorId = actor.user?.id ?? null;
      const token = req.headers.get('X-Office-Share-Token');
      const shareToken =
        token && officeShareTokenPattern.test(token) ? token : null;
      if (!actorId && !(allowShareRead && shareToken)) {
        throw new OfficeHttpError('unauthorized');
      }
      const wsId = await normalizeWorkspaceId(resolved.wsId, supabase);
      if (!idInput.safeParse(wsId).success) notFound();
      const viewer = await loadWikiWorkspaceViewer({
        wsId,
        userId: actorId,
        request,
        principal,
      });
      return await action(
        {
          wsId,
          viewer,
          appKind: actor.kind === 'app' ? OFFICE_APP_KINDS[actor.target] : null,
          shareToken,
          req,
          query: new URL(req.url).searchParams,
        },
        resolved
      );
    } catch (error) {
      if (error instanceof RequestActorError) {
        const codes = {
          401: 'unauthorized',
          403: 'forbidden',
          429: 'too_many_requests',
        } as const;
        return officeError(new OfficeHttpError(codes[error.status]), req);
      }
      return officeError(
        error instanceof WorkspaceNotFoundError ||
          error instanceof WorkspaceAuthError
          ? new OfficeHttpError('not_found')
          : error,
        req
      );
    }
  };
}

export function officeWorkspaceRoute(
  action: (context: SignedOfficeRequest) => Promise<Response>
) {
  return officeRoute<WorkspaceParams>((context) =>
    action(requireOfficeActor(context))
  );
}

export function officeItemRoute<Params extends ItemParams = ItemParams>(
  permission: keyof OfficeAccess,
  action: (
    context: OfficeItemRequest,
    params: Params
  ) => Response | Promise<Response>,
  { includeContent = false, history = false } = {}
) {
  return officeRoute<Params>(
    async (context, params) => {
      const result = await loadReadableItem(context, params.id, includeContent);
      if (history && !result.memberAccess) notFound();
      if (!result.access[permission]) throw new OfficeHttpError('forbidden');
      return action({ ...context, ...result }, params);
    },
    { allowShareRead: permission === 'canRead', history }
  );
}
