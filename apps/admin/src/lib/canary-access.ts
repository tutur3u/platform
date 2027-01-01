import { getAppSessionClaimsFromRequest } from '@tuturuuu/auth/app-session';
import { createClient } from '@tuturuuu/supabase/next/server';
import { bindCurrentMfaFactor } from '@tuturuuu/utils/required-mfa-lineage';
import {
  mfaProofFromVerifiedClaims,
  readRequiredMfaPolicy,
  satisfiesRequiredMfaPolicy,
} from '@tuturuuu/utils/required-mfa-policy';
import { z } from 'zod';
import {
  authorizeAdminAccessChange,
  authorizeAdminAccessManager,
} from './admin-access/manager';

/** A change needs a second step from the last ten minutes. */
const FRESH_SECONDS = 600;

const id = z.uuid();
const time = z.iso.datetime({ offset: true });
const address = z.string().trim().toLowerCase().pipe(z.email().max(320));
const isTeam = (value: string) => value.endsWith('@tuturuuu.com');
const outside = address.refine((value) => !isTeam(value));
const team = address.refine(isTeam);

// Addresses travel in the body only, so no address reaches a URL or its logs.
const Change = z.discriminatedUnion('action', [
  // The caller makes the ID, so a repeated request invites once.
  z.strictObject({
    action: z.literal('invite'),
    id,
    email: outside,
    /** The day on which access ends, in UTC. */
    endsOn: z.iso.date(),
  }),
  z.strictObject({ action: z.literal('end'), id }),
  z.strictObject({ action: z.literal('forget'), id }),
  z.strictObject({ action: z.literal('block'), id, email: team }),
  z.strictObject({ action: z.literal('unblock'), id }),
]);
const Query = z.union([
  z.strictObject({}),
  z.strictObject({ before: time, beforeId: id }),
]);

const Item = z.strictObject({
  id,
  email: z.string(),
  state: z.enum(['invited', 'active', 'ended']),
  invitedAt: time,
  acceptedAt: time.nullable(),
  openUntil: time,
  endsAt: time,
  endedAt: time.nullable(),
});
const Page = z.strictObject({
  items: z.array(Item).max(25),
  more: z.boolean(),
  blocks: z.array(z.strictObject({ id, email: z.string(), blockedAt: time })),
});

type Functions = {
  rpc(
    name: string,
    args: Record<string, string>
  ): PromiseLike<{
    data: unknown;
    error: { code?: string; message?: string } | null;
  }>;
};

const reply = (status: number, body: unknown) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
const refuse = (status: number, code: string) =>
  reply(status, { code, error: code });

function failure(error: { code?: string; message?: string }) {
  switch (error.code) {
    case '42501':
      return refuse(403, 'forbidden');
    case '23505':
      return refuse(
        409,
        error.message === 'CANARY_ALREADY_INVITED'
          ? 'already_invited'
          : 'id_used'
      );
    case '22023':
    case '23514':
      return refuse(400, 'invalid');
    default:
      return refuse(503, 'unavailable');
  }
}

function call(db: Functions, actor: string, change: z.infer<typeof Change>) {
  const base = { p_actor: actor, p_id: change.id };
  switch (change.action) {
    case 'invite':
      return db.rpc('canary_invite', {
        ...base,
        p_email: change.email,
        p_ends_at: `${change.endsOn}T00:00:00Z`,
      });
    case 'block':
      return db.rpc('canary_block', { ...base, p_email: change.email });
    default:
      return db.rpc(`canary_${change.action}`, base);
  }
}

/**
 * The second step of this person. At tuturuuu.com/admin the sign-in is the
 * shared one, so it comes from there. Admin's own session carries its proof.
 */
async function secondStep(request: Request, userId: string, now: number) {
  const claims = getAppSessionClaimsFromRequest(request, {
    targetApp: 'infra',
  });
  if (claims) return claims.sub === userId ? claims.mfa : undefined;
  const { auth } = await createClient(request);
  const { data, error } = await auth.getClaims();
  if (error || data?.claims?.sub !== userId) return undefined;
  return mfaProofFromVerifiedClaims(data.claims, now);
}

/** Who may use desktop Canary, for root administrators in Admin only. */
export async function handleCanaryAccess(request: Request): Promise<Response> {
  const isChange = request.method === 'POST';
  if (!isChange && request.method !== 'GET') return refuse(405, 'method');
  if (process.env.DESKTOP_CANARY_ACCESS_ENABLED !== 'true')
    return refuse(404, 'off');
  try {
    const access = await (isChange
      ? authorizeAdminAccessChange(request)
      : authorizeAdminAccessManager(request));
    if (!access.ok) return refuse(access.response.status, 'forbidden');
    const { user, sbAdmin } = access;
    const db = sbAdmin.schema('private') as unknown as Functions;

    if (!isChange) {
      const params = new URL(request.url).searchParams;
      const query = Query.safeParse(Object.fromEntries(params));
      if (!query.success || new Set(params.keys()).size !== params.size)
        return refuse(400, 'invalid');
      const { data, error } = await db.rpc('canary_list', {
        p_actor: user.id,
        ...('before' in query.data && {
          p_before: query.data.before,
          p_before_id: query.data.beforeId,
        }),
      });
      if (error) return failure(error);
      const page = Page.safeParse(data);
      return page.success ? reply(200, page.data) : refuse(503, 'unavailable');
    }

    const now = Math.floor(Date.now() / 1000);
    const proof = await secondStep(request, user.id, now);
    if (
      !proof ||
      now - proof.verifiedAt > FRESH_SECONDS ||
      !satisfiesRequiredMfaPolicy(
        { ...readRequiredMfaPolicy(user.app_metadata), required: true },
        proof,
        now
      ) ||
      !(await bindCurrentMfaFactor(sbAdmin, user.id, proof, true))
    )
      return refuse(403, 'second_step');

    const change = Change.safeParse(await request.json().catch(() => null));
    if (!change.success) return refuse(400, 'invalid');
    // The checks above take time, so the step has to be fresh at the change.
    const late = Math.floor(Date.now() / 1000);
    if (
      late - proof.verifiedAt > FRESH_SECONDS ||
      (proof.expiresAt !== undefined && proof.expiresAt <= late)
    )
      return refuse(403, 'second_step');
    const { data, error } = await call(db, user.id, change.data);
    if (error) return failure(error);
    const { action } = change.data;
    if (action !== 'invite' && action !== 'end')
      return reply(200, { ok: true });
    const item = Item.nullable().safeParse(data);
    return item.success
      ? reply(200, { ok: true, item: item.data })
      : refuse(503, 'unavailable');
  } catch {
    console.error('Canary access request failed');
    return refuse(503, 'unavailable');
  }
}
