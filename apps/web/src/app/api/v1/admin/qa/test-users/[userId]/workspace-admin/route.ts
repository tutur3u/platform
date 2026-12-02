import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { connection } from 'next/server';
import { z } from 'zod';
import { requireQaOperator } from '@/lib/qa-test-users/authorization';
import { qaErrorResponse, qaJson, readQaJson } from '@/lib/qa-test-users/http';
import {
  grantQaWorkspaceAdminSchema,
  revokeQaWorkspaceAdminSchema,
} from '@/lib/qa-test-users/policy';
import { createQaStore } from '@/lib/qa-test-users/store';

const userIdSchema = z.uuid();

function hasJsonContentType(request: Request): boolean {
  return (
    request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ===
    'application/json'
  );
}

function refuseNonStaffPrincipal(principalKind: string) {
  if (principalKind !== 'staff') {
    return qaJson(
      { error: 'QA workspace admin grants require a staff operator session' },
      403
    );
  }
  return null;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ userId: string }> }
) {
  await connection();
  const access = await requireQaOperator(request);
  if (!access.ok) return access.response;
  const refused = refuseNonStaffPrincipal(access.principal.kind);
  if (refused) return refused;

  const userId = userIdSchema.safeParse((await params).userId);
  if (!userId.success) return qaJson({ error: 'Invalid QA user ID' }, 400);

  const includeRevoked =
    new URL(request.url).searchParams.get('includeRevoked') === '1';
  try {
    const grants = await createQaStore(access.admin).listWorkspaceAdminGrants({
      runId: null,
      userId: userId.data,
      includeRevoked,
    });
    return qaJson({ grants });
  } catch (error) {
    return qaErrorResponse(error, 'workspace-admin-list');
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ userId: string }> }
) {
  const access = await requireQaOperator(request);
  if (!access.ok) return access.response;
  const refused = refuseNonStaffPrincipal(access.principal.kind);
  if (refused) return refused;

  const userId = userIdSchema.safeParse((await params).userId);
  if (!userId.success) return qaJson({ error: 'Invalid QA user ID' }, 400);

  const parsed = grantQaWorkspaceAdminSchema.safeParse(
    hasJsonContentType(request) ? await readQaJson(request) : undefined
  );
  if (!parsed.success) {
    return qaJson({ error: 'Invalid QA workspace admin grant request' }, 400);
  }
  if (parsed.data.workspaceId === ROOT_WORKSPACE_ID) {
    return qaJson(
      { error: 'QA workspace admin grants cannot target the root workspace' },
      403
    );
  }

  try {
    const grant = await createQaStore(access.admin).grantWorkspaceAdmin({
      userId: userId.data,
      workspaceId: parsed.data.workspaceId,
      operatorUserId: access.operator.id,
      ttlSeconds: parsed.data.ttlSeconds,
    });
    console.info('[qa-workspace-admin] granted', {
      grantId: grant.grantId,
      runId: grant.runId,
      workspaceId: grant.workspaceId,
      userId: grant.userId,
      roleId: grant.roleId,
      operatorUserId: access.operator.id,
      expiresAt: grant.expiresAt,
    });
    return qaJson(grant, 201);
  } catch (error) {
    console.warn('[qa-workspace-admin] grant refused', {
      userId: userId.data,
      workspaceId: parsed.data.workspaceId,
      operatorUserId: access.operator.id,
      errorType: error instanceof Error ? error.name : 'unknown',
    });
    return qaErrorResponse(error, 'workspace-admin-grant');
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ userId: string }> }
) {
  const access = await requireQaOperator(request);
  if (!access.ok) return access.response;
  const refused = refuseNonStaffPrincipal(access.principal.kind);
  if (refused) return refused;

  const userId = userIdSchema.safeParse((await params).userId);
  if (!userId.success) return qaJson({ error: 'Invalid QA user ID' }, 400);

  const queryIds = new URL(request.url).searchParams.getAll('workspaceId');
  const queryWorkspaceId = queryIds[0];
  if (
    queryIds.length > 1 ||
    (queryWorkspaceId !== undefined &&
      !userIdSchema.safeParse(queryWorkspaceId).success)
  ) {
    return qaJson({ error: 'Invalid workspace ID' }, 400);
  }

  const rawBody = hasJsonContentType(request)
    ? await readQaJson(request)
    : request.body === null && !request.headers.has('content-type')
      ? {}
      : undefined;
  const parsed = revokeQaWorkspaceAdminSchema.safeParse(rawBody);
  if (
    !parsed.success ||
    (parsed.data.workspaceId !== undefined &&
      queryWorkspaceId !== undefined &&
      parsed.data.workspaceId.toLowerCase() !== queryWorkspaceId.toLowerCase())
  ) {
    return qaJson({ error: 'Invalid QA workspace admin revoke request' }, 400);
  }
  const workspaceId = parsed.data.workspaceId ?? queryWorkspaceId ?? null;

  try {
    const result = await createQaStore(access.admin).revokeWorkspaceAdmin({
      userId: userId.data,
      workspaceId,
      actor: 'operator',
      actorUserId: access.operator.id,
      reason: 'manual',
    });
    console.info('[qa-workspace-admin] revoked', {
      userId: userId.data,
      workspaceId,
      operatorUserId: access.operator.id,
      revokedCount: result.revokedCount,
    });
    return qaJson(result);
  } catch (error) {
    return qaErrorResponse(error, 'workspace-admin-revoke');
  }
}
