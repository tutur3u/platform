import { carriesClientCredential } from '@/lib/admin-access/gate';
import { isSameOriginWrite } from '@/lib/admin-access/same-origin';
import { changeSchema, confirmsChange, portalSession } from '@/lib/easy-links';
import { authorizeInfrastructureAdminRequest } from '@/lib/infrastructure-admin-access';

function reply(status: number) {
  return Response.json(
    { saved: status === 200 },
    { status, headers: { 'Cache-Control': 'private, no-store' } }
  );
}

async function authorizeLinkChange() {
  const access = await authorizeInfrastructureAdminRequest(
    'manage_workspace_roles'
  );
  if (!access.ok) return access.response;
  if (!access.permissions?.containsPermission('view_infrastructure')) {
    return reply(403);
  }
  return access.user.id;
}

export async function POST(request: Request) {
  if (
    request.headers.get('origin') !== new URL(request.url).origin ||
    !isSameOriginWrite(request) ||
    carriesClientCredential(request)
  ) {
    return reply(403);
  }
  const type = request.headers.get('content-type')?.split(';')[0];
  if (type !== 'application/json') {
    return reply(415);
  }
  const parsed = changeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply(400);
  const change = parsed.data;
  if (change.partner === 'easy' && change.action === 'enable') {
    return reply(403);
  }

  try {
    const actor = await authorizeLinkChange();
    if (typeof actor !== 'string') return reply(actor.status);
    const client = await portalSession(actor);
    if (!client) return reply(401);

    // The transaction checks the live allowlist, permissions and version
    // under lock and records the Auth actor alongside the change.
    const { data, error } = await client.rpc('admin_set_parent_portal_link', {
      p_partner: change.partner,
      p_action: change.action,
      p_ws_id: change.ws_id,
      p_version: change.version,
    });
    if (!error) {
      return reply(confirmsChange(data, change, actor) ? 200 : 502);
    }
    switch (error.code) {
      case '42501':
        return reply(403);
      case '22023':
        return reply(400);
      case 'PT409':
        return reply(409);
      case '55P03':
        return reply(503);
      default:
        return reply(502);
    }
  } catch {
    return reply(502);
  }
}
