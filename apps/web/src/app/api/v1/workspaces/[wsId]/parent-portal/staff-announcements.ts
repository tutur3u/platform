import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { z } from 'zod';
import {
  defaultRpc,
  fail,
  reply,
  STAFF_PARENT_PORTAL_PARTNER,
  type StaffRpc,
} from './staff-parent-portal';

const id = z.uuid().transform((value) => value.toLowerCase());
const count = z.number().int().min(0);
const announceBody = z.strictObject({
  /** One per message the screen composes, so a repeated request sends once. */
  requestId: id,
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(2000),
});
const listed = z.strictObject({
  recipients: count,
  announcements: z.array(
    z.strictObject({
      id: z.uuid(),
      title: z.string(),
      body: z.string(),
      sentAt: z.iso.datetime({ offset: true }),
      withdrawn: z.boolean(),
      recipients: count,
      read: count,
    })
  ),
});
const sent = z.strictObject({ id: z.uuid(), recipients: count });

const itemKinds = [
  'view_user_groups_reports',
  'view_user_groups_scores',
  'view_invoices',
] as const;

export type StaffAnnouncementAction =
  | { type: 'list' }
  | { type: 'announce' }
  | { type: 'withdraw'; announcementId: string };

/**
 * Messages to every verified family of the workspace. Needs the same access as
 * the parent portal page: manage_users, view_users_private_info and at least
 * one kind of shared item. The SQL limits how many can be sent in a day.
 */
export async function handleStaffAnnouncements(
  request: Request,
  user: { id: string; email?: string | null },
  rawWsId: string,
  action: StaffAnnouncementAction,
  rpcFactory: () => Promise<StaffRpc> = defaultRpc
) {
  const permissions = await getPermissions({
    wsId: rawWsId,
    user: { id: user.id, email: user.email ?? null },
    request,
  });
  if (!permissions) return reply({ error: 'not_found' }, 404);
  if (
    !permissions.containsPermission('manage_users') ||
    !permissions.containsPermission('view_users_private_info') ||
    !itemKinds.some((kind) => permissions.containsPermission(kind))
  ) {
    return reply({ error: 'forbidden' }, 403);
  }
  if (new URL(request.url).search) {
    return reply({ error: 'invalid_request' }, 400);
  }
  const base = {
    p_partner: STAFF_PARENT_PORTAL_PARTNER,
    p_ws_id: permissions.wsId,
  };

  if (action.type === 'list') {
    const rpc = await rpcFactory();
    const { data, error } = await rpc(
      'staff_parent_portal_announcements',
      base
    );
    if (error) return fail(error);
    const parsed = listed.safeParse(data);
    return parsed.success ? reply(parsed.data) : fail(null);
  }

  if (action.type === 'withdraw') {
    const announcementId = id.safeParse(action.announcementId);
    if (!announcementId.success) return reply({ error: 'not_found' }, 404);
    const rpc = await rpcFactory();
    const { error } = await rpc('staff_parent_portal_withdraw_announcement', {
      ...base,
      p_actor: user.id,
      p_announcement_id: announcementId.data,
    });
    return error ? fail(error) : reply({ withdrawn: true });
  }

  const body = announceBody.safeParse(
    await request.json().catch(() => undefined)
  );
  if (!body.success) return reply({ error: 'invalid_request' }, 400);
  const rpc = await rpcFactory();
  const { data, error } = await rpc('staff_parent_portal_announce', {
    ...base,
    p_actor: user.id,
    p_request_id: body.data.requestId,
    p_title: body.data.title,
    p_body: body.data.body,
  });
  if (error?.code === '54000') {
    return reply({ error: 'daily_limit', code: 'daily_limit' }, 429);
  }
  if (error?.code === '55000') {
    return reply({ error: 'no_recipients', code: 'no_recipients' }, 409);
  }
  if (error) return fail(error);
  const parsed = sent.safeParse(data);
  return parsed.success ? reply(parsed.data, 201) : fail(null);
}
