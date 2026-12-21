import {
  getPermissions,
  isWorkspaceUuidLiteral,
} from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';

const policy = z
  .object({
    expectedProject: z.string().min(1).max(256),
    enabled: z.boolean(),
  })
  .strict();

function reply(status: number) {
  return new NextResponse(null, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

export const PUT = withSessionAuth<{ wsId: string }>(
  async (request, { user, supabase }, { wsId }) => {
    if (
      wsId.length !== 36 ||
      !isWorkspaceUuidLiteral(wsId) ||
      request.nextUrl.search
    )
      return reply(400);
    const parsed = policy.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return reply(400);
    const permissions = await getPermissions({ user, wsId });
    if (
      permissions?.membershipType !== 'MEMBER' ||
      !permissions.containsPermission('publish_external_projects')
    )
      return reply(403);
    // The session RPC independently enforces MEMBER and publish rights under the row lock.
    const { data, error } = await supabase.rpc('set_workspace_public_credits', {
      p_ws: wsId,
      p_project: parsed.data.expectedProject,
      p_enabled: parsed.data.enabled,
    });
    if (error) return reply(error.code === '42501' ? 403 : 503);
    return reply(data === true ? 204 : data === false ? 409 : 503);
  },
  { maxPayloadSize: 1024 }
);
