import { getAppSessionClaimsFromRequest } from '@tuturuuu/auth/app-session';
import { createClient } from '@tuturuuu/supabase/next/server';
import { isRecordChangedCode } from '@tuturuuu/utils/record-changed-code';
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

const revision = z.int().nonnegative();
const base = { requestId: id, revision };
const rule = z.enum(['allowed', 'blocked']);
const Change = z
  .discriminatedUnion('action', [
    z.strictObject({ ...base, action: z.literal('team'), isOn: z.boolean() }),
    z.strictObject({
      ...base,
      action: z.literal('except'),
      id,
      email: address,
      rule,
    }),
    z.strictObject({ ...base, action: z.literal('unexcept'), id }),
    z.strictObject({
      ...base,
      action: z.literal('invite'),
      id,
      email: outside,
      endsOn: z.iso.date(),
    }),
    z.strictObject({ ...base, action: z.literal('end'), id }),
    z.strictObject({ ...base, action: z.literal('forget'), id }),
  ])
  .refine(
    (c) => c.action !== 'except' || c.rule !== 'allowed' || isTeam(c.email)
  );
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
  revision,
  team: z.strictObject({
    isOn: z.boolean(),
    changedAt: time.nullable(),
    changedBy: z.string().nullable(),
  }),
  exceptions: z.array(
    z.strictObject({
      id,
      email: z.string(),
      rule,
      since: time,
      by: z.string().nullable(),
    })
  ),
  items: z.array(Item).max(25),
  more: z.boolean(),
  blocks: z.array(z.strictObject({ id, email: z.string(), blockedAt: time })),
});

const RecordPage = z.strictObject({
  more: z.boolean(),
  items: z
    .array(
      z.strictObject({
        id,
        at: time,
        by: z.string().nullable(),
        about: z.string().nullable(),
        from: z.string().nullable(),
        to: z.string().nullable(),
        action: z.enum([
          'team',
          'except',
          'unexcept',
          'invite',
          'accept',
          'end',
          'forget',
        ]),
      })
    )
    .max(25),
});
const Block = z.strictObject({ id, email: z.string().max(320) });
const Blocked = z.strictObject({
  ok: z.literal(false),
  code: z.literal('blocked'),
  block: Block,
});
const Installs = z.strictObject({
  next: id.nullable(),
  people: z
    .array(
      z
        .strictObject({
          personId: id,
          block: Block.nullable(),
          email: z.string(),
          access: z.enum(['team', 'allowed', 'invited', 'blocked', 'none']),
          installs: z
            .array(
              z.strictObject({
                key: id,
                channel: z.enum(['stable', 'nightly', 'canary']),
                version: z.string(),
                build: z.int().positive(),
                lastReportAt: time,
                state: z.enum(['recent', 'unknown']),
              })
            )
            .max(20),
        })
        .refine(
          (person) => (person.access === 'blocked') === (person.block !== null)
        )
    )
    .max(50),
});
const Result = z.strictObject({
  ok: z.literal(true),
  revision,
  item: Item.nullable().optional(),
});

type Functions = {
  rpc(
    name: string,
    args: Record<string, unknown>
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
  if (isRecordChangedCode(error.code)) return refuse(409, 'changed');
  switch (error.code) {
    case '42501':
      if (error.message === 'CANARY_SECOND_STEP')
        return refuse(403, 'second_step');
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

/**
 * The second step of this person. At tuturuuu.com/admin the sign-in is the
 * shared one, so it comes from there. Admin's own session carries its proof.
 */
async function sessionProof(request: Request, userId: string, now: number) {
  const claims = getAppSessionClaimsFromRequest(request, {
    targetApp: 'infra',
  });
  if (claims) return claims.sub === userId ? { proof: claims.mfa } : null;
  const { auth } = await createClient(request);
  const { data, error } = await auth.getClaims();
  if (
    error ||
    data?.claims?.sub !== userId ||
    data.claims.client_id !== undefined
  )
    return null;
  return { proof: mfaProofFromVerifiedClaims(data.claims, now) };
}

/** Who may use desktop Canary, for root administrators in Admin only. */
export const handleCanaryAccess = (request: Request) => handle(request, 'list');
export const handleCanaryRecord = (request: Request) =>
  handle(request, 'record');
export const handleCanaryInstalls = (request: Request) =>
  handle(request, 'installs');
async function handle(
  request: Request,
  view: 'list' | 'record' | 'installs'
): Promise<Response> {
  const isChange = request.method === 'POST';
  if ((isChange && view !== 'list') || (!isChange && request.method !== 'GET'))
    return refuse(405, 'method');
  if (process.env.DESKTOP_CANARY_ACCESS_ENABLED !== 'true')
    return refuse(404, 'off');
  try {
    const access = await (isChange
      ? authorizeAdminAccessChange(request)
      : authorizeAdminAccessManager(request));
    if (!access.ok) {
      const status = access.response.status;
      return status === 401
        ? refuse(401, 'sign_in')
        : status === 403
          ? refuse(403, 'forbidden')
          : refuse(503, 'unavailable');
    }
    const p_tenant = process.env.TUTURUUU_AZURE_TENANT_ID ?? null;
    const params = new URL(request.url).searchParams;
    if (
      (isChange && params.size) ||
      new Set(params.keys()).size !== params.size
    )
      return refuse(400, 'invalid');
    const { user, sbAdmin } = access;
    const db = sbAdmin.schema('private') as unknown as Functions;

    const now = Math.floor(Date.now() / 1000);
    const session = await sessionProof(request, user.id, now);
    if (!isChange) {
      if (!session) return refuse(401, 'sign_in');
      if (view === 'installs') {
        const query = z
          .strictObject({ after: id.optional() })
          .safeParse(Object.fromEntries(params));
        if (!query.success) return refuse(400, 'invalid');
        const { data, error } = await db.rpc('canary_install_list', {
          p_actor: user.id,
          p_tenant,
          p_after: query.data.after ?? null,
        });
        if (error) return failure(error);
        const page = Installs.safeParse(data);
        return page.success
          ? reply(200, page.data)
          : refuse(503, 'unavailable');
      }
      const query = Query.safeParse(Object.fromEntries(params));
      if (!query.success) return refuse(400, 'invalid');
      const { data, error } = await db.rpc(
        view === 'record' ? 'canary_record' : 'canary_admin_list',
        {
          p_actor: user.id,
          ...('before' in query.data && {
            p_before: query.data.before,
            p_before_id: query.data.beforeId,
          }),
        }
      );
      if (error) return failure(error);
      const page = (view === 'record' ? RecordPage : Page).safeParse(data);
      return page.success ? reply(200, page.data) : refuse(503, 'unavailable');
    }

    const proof = session?.proof;
    if (
      !proof ||
      !Number.isSafeInteger(proof.verifiedAt) ||
      proof.verifiedAt > now ||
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

    const { data, error } = await db.rpc('canary_change', {
      p_actor: user.id,
      p_tenant,
      p_change: change.data,
      p_valid_until: new Date(
        Math.min(
          proof.verifiedAt + FRESH_SECONDS,
          proof.expiresAt ?? Infinity
        ) * 1000
      ).toISOString(),
    });
    if (error) return failure(error);
    const blocked = Blocked.safeParse(data);
    if (blocked.success)
      return reply(409, {
        code: 'blocked',
        error: 'blocked',
        block: blocked.data.block,
      });
    const result = Result.safeParse(data);
    return result.success
      ? reply(200, result.data)
      : refuse(503, 'unavailable');
  } catch {
    return refuse(503, 'unavailable');
  }
}
