import { createHash, randomBytes } from 'node:crypto';
import {
  CONTACTS_EDUCATION_EXTRAS,
  CONTACTS_PARENT_ACCOUNTS,
} from '@tuturuuu/users-core/lib/education-extras';
import { z } from 'zod';
import { staffPortalAccess } from './staff-access';
import { sendParentInvite } from './staff-accounts-email';
import {
  defaultRpc,
  fail,
  reply,
  type RpcError,
  STAFF_PARENT_PORTAL_PARTNER,
  type StaffRpc,
} from './staff-parent-portal';

export const PARENT_INVITE_DAYS = 14;
export const ACCOUNTS_PAGE_SIZE = 50;

// Any ID the database holds, including seeded ones.
const id = z.guid().transform((value) => value.toLowerCase());
const count = z.number().int().min(0);
const state = z.enum(['attention', 'none', 'invited', 'verified']);

const listQuery = z.strictObject({
  q: z.string().trim().min(1).max(100).optional(),
  classId: id.optional(),
  state: state.optional(),
  offset: z
    .string()
    .regex(/^\d{1,6}$/u)
    .transform(Number)
    .optional(),
});
const change = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('invite'),
    contactId: id,
    /** Set to invite a recorded parent again. */
    guardianId: id.optional(),
    /** Set to replace a link that has no record and no account. */
    linkId: id.optional(),
    name: z.string().trim().min(1).max(120),
    email: z.string().trim().max(320).pipe(z.email()),
  }),
  z.strictObject({ action: z.literal('cancel'), guardianId: id }),
  z.strictObject({ action: z.literal('disconnect'), linkId: id }),
  z.strictObject({
    action: z.literal('rename'),
    guardianId: id.optional(),
    linkId: id.optional(),
    name: z.string().trim().min(1).max(120),
  }),
  z.strictObject({
    action: z.literal('remove'),
    guardianId: id.optional(),
    linkId: id.optional(),
  }),
]);

const accounts = z.strictObject({
  counts: z.strictObject({
    all: count,
    attention: count,
    none: count,
    invited: count,
    verified: count,
  }),
  students: z.array(
    z.strictObject({
      contactId: z.guid(),
      name: z.string().nullable(),
      hasAccount: z.boolean(),
      state,
      classes: z.array(z.string()),
      parents: z.array(
        z.strictObject({
          guardianId: z.guid().nullable(),
          linkId: z.guid().nullable(),
          verificationId: z.guid().nullable(),
          name: z.string().nullable(),
          email: z.string().nullable(),
          status: z.enum([
            'invited',
            'expired',
            'cancelled',
            'to_verify',
            'verified',
            'stopped',
            'unavailable',
            'account_deleted',
          ]),
          linkActive: z.boolean(),
          invitedAt: z.string().nullable(),
          expiresAt: z.string().nullable(),
          verifiedAt: z.string().nullable(),
        })
      ),
    })
  ),
});

const refusals: Record<string, [code: string, status: number]> = {
  parent_portal_guardian_exists: ['parent_exists', 409],
  parent_portal_guardian_limit: ['parent_limit', 409],
  parent_portal_guardian_linked: ['parent_linked', 409],
  parent_portal_invite_recent: ['invite_recent', 429],
};
function refuse(error: RpcError) {
  const known = refusals[error?.message ?? ''];
  return known
    ? reply({ error: known[0], code: known[0] }, known[1])
    : fail(error);
}

/**
 * Who the parents of each student are and how far each one is: invited,
 * waiting for staff, verified, or without an account. It shows names and
 * emails, so it is for managers only. Inviting shares nothing; staff still
 * verify the parent after they accept.
 */
export async function handleStaffAccounts(
  request: Request,
  user: { id: string; email?: string | null },
  rawWsId: string,
  rpcFactory: () => Promise<StaffRpc> = defaultRpc,
  send: typeof sendParentInvite = sendParentInvite
) {
  if (!CONTACTS_EDUCATION_EXTRAS && !CONTACTS_PARENT_ACCOUNTS) {
    return reply({ error: 'not_found' }, 404);
  }
  const access = await staffPortalAccess(request, user, rawWsId);
  if (!access) return reply({ error: 'not_found' }, 404);
  if (!access.manager) return reply({ error: 'forbidden' }, 403);
  const base = {
    p_partner: STAFF_PARENT_PORTAL_PARTNER,
    p_ws_id: access.wsId,
  };
  const params = new URL(request.url).searchParams;

  if (request.method === 'GET') {
    const keys = [...params.keys()];
    const query = listQuery.safeParse(Object.fromEntries(params));
    if (!query.success || new Set(keys).size !== keys.length) {
      return reply({ error: 'invalid_request' }, 400);
    }
    const offset = query.data.offset ?? 0;
    const rpc = await rpcFactory();
    const { data, error } = await rpc('staff_parent_portal_accounts', {
      ...base,
      p_search: query.data.q ?? null,
      p_group_id: query.data.classId ?? null,
      p_state: query.data.state ?? null,
      p_limit: ACCOUNTS_PAGE_SIZE,
      p_offset: offset,
    });
    if (error) return fail(error);
    const parsed = accounts.safeParse(data);
    if (!parsed.success) return fail(null);
    const { counts, students } = parsed.data;
    return reply({
      counts,
      students,
      page: {
        limit: ACCOUNTS_PAGE_SIZE,
        offset,
        total: counts[query.data.state ?? 'all'],
      },
    });
  }

  const parsed = change.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success || params.size > 0) {
    return reply({ error: 'invalid_request' }, 400);
  }
  const body = parsed.data;
  const rpc = await rpcFactory();
  const actor = { ...base, p_actor: user.id };

  switch (body.action) {
    case 'invite': {
      // Only the email holds the token; the database keeps its hash.
      const token = randomBytes(32).toString('hex');
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const { data, error } = await rpc('staff_parent_portal_invite', {
        ...actor,
        p_contact_id: body.contactId,
        p_guardian_id: body.guardianId ?? null,
        p_link_id: body.linkId ?? null,
        p_name: body.name,
        p_email: body.email,
        p_token_hash: tokenHash,
        p_expires_at: new Date(
          Date.now() + PARENT_INVITE_DAYS * 24 * 60 * 60 * 1000
        ).toISOString(),
      });
      if (error) return refuse(error);
      const guardianId = id.safeParse(data);
      if (!guardianId.success) return fail(null);
      const sent = await send({
        actorId: user.id,
        email: body.email,
        guardianId: guardianId.data,
        token,
        wsId: access.wsId,
      });
      if (sent) return reply({ guardianId: guardianId.data }, 201);
      // Nobody holds the link. The parent stays listed, ready to invite again.
      const cancelled = await rpc('staff_parent_portal_cancel_invite', {
        ...actor,
        p_guardian_id: guardianId.data,
        p_token_hash: tokenHash,
      });
      if (cancelled.error) {
        console.error('Failed to cancel unsent parent invite', cancelled.error);
      }
      return reply({ error: 'email_failed', code: 'email_failed' }, 502);
    }
    case 'cancel': {
      const { error } = await rpc('staff_parent_portal_cancel_invite', {
        ...actor,
        p_guardian_id: body.guardianId,
      });
      return error ? refuse(error) : reply({ cancelled: true });
    }
    case 'disconnect': {
      const { error } = await rpc('staff_parent_portal_disconnect', {
        ...actor,
        p_link_id: body.linkId,
      });
      return error ? refuse(error) : reply({ disconnected: true });
    }
    case 'rename': {
      const { error } = await rpc('staff_parent_portal_rename_parent', {
        ...actor,
        p_guardian_id: body.guardianId ?? null,
        p_link_id: body.linkId ?? null,
        p_name: body.name,
      });
      return error ? refuse(error) : reply({ renamed: true });
    }
    case 'remove': {
      const { error } = await rpc('staff_parent_portal_remove_guardian', {
        ...actor,
        p_guardian_id: body.guardianId ?? null,
        p_link_id: body.linkId ?? null,
      });
      return error ? refuse(error) : reply({ removed: true });
    }
  }
}
