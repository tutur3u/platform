import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { Json } from '@tuturuuu/types';
import { isAuthBackendUnavailableError } from '@tuturuuu/utils/abuse-protection/backend-rate-limit';
import { resolveVerifiedSupabaseMfa } from '@tuturuuu/utils/required-mfa-supabase-session';
import { connection, type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';
import { getRequestBearerToken } from '@/lib/auth/mobile-client-credential';

type Partner = 'easy';

const child = z.strictObject({ id: z.uuid(), name: z.string().nullable() });
const list = z.strictObject({ children: z.array(child).max(100) });
const byName = new Intl.Collator('vi', {
  sensitivity: 'accent',
  numeric: true,
});

function parseChildren(data: Json) {
  const parsed = list.parse(data);
  parsed.children.sort((a, b) => {
    const left = a.name?.trim();
    const right = b.name?.trim();
    if (!left && right) return 1;
    if (left && !right) return -1;
    return byName.compare(left ?? '', right ?? '') || a.id.localeCompare(b.id);
  });
  return parsed;
}

const release = { id: z.uuid(), publishedAt: z.iso.datetime({ offset: true }) };
const decimal = /^-?\d+(?:\.\d{1,6})?$/;
const amount = z
  .union([z.string(), z.number(), z.null()])
  .transform((value) =>
    typeof value === 'string' && decimal.test(value) ? value : null
  );
const detail = z.strictObject({
  child,
  results: z
    .array(
      z.strictObject({
        ...release,
        title: z.string().min(1),
        result: z.string().nullable(),
        grade: z.string().nullable(),
        feedback: z.string().nullable(),
      })
    )
    .max(50),
  invoices: z
    .array(
      z.strictObject({
        ...release,
        amount,
        paidAmount: amount,
        currency: z.string().regex(/^[A-Z]{3}$/),
      })
    )
    .max(50),
});
const missing = z.strictObject({ child: z.null() });

function unavailable() {
  return NextResponse.json({ error: 'unavailable' }, { status: 503 });
}

function notFound() {
  return NextResponse.json({ error: 'not_found' }, { status: 404 });
}

async function readPortal(
  partner: Partner,
  parentId: string,
  childId?: string
) {
  const db = await createAdminClient({ noCookie: true });
  const { data, error } = await db
    .schema('private')
    .rpc('read_partner_parent_portal', {
      p_partner: partner,
      p_parent_id: parentId,
      ...(childId ? { p_child_id: childId } : {}),
    });
  if (error) return unavailable();
  if (!childId) return NextResponse.json(parseChildren(data));
  if (missing.safeParse(data).success) return notFound();
  const record = detail.parse(data);
  if (record.child.id !== childId) return unavailable();
  const invoices = record.invoices.filter(
    ({ amount, paidAmount }) => amount !== null && paidAmount !== null
  );
  return NextResponse.json({
    ...record,
    invoices,
    ...(invoices.length < record.invoices.length && {
      invoicesIncomplete: true,
    }),
  });
}

function parentPortalGet(partner: Partner, view: 'list' | 'detail') {
  const authorized = withSessionAuth<{ childId?: string }>(
    async (request, { user, supabase }, params) => {
      const token = getRequestBearerToken(request.headers);
      if (user.is_anonymous || request.headers.has('cookie') || !token) {
        return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
      }
      if (request.nextUrl.search) {
        return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
      }
      // The mobile request client is stateless. Verify the same bearer
      // explicitly instead of asking Auth to find a persisted session.
      const { data, error } = await supabase.auth.getClaims(token);
      if (isAuthBackendUnavailableError(error)) return unavailable();
      const claims = data?.claims;
      if (
        error ||
        !claims ||
        claims.sub !== user.id ||
        claims.role !== 'authenticated' ||
        claims.is_anonymous ||
        typeof claims.session_id !== 'string' ||
        !claims.session_id
      ) {
        return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
      }
      const assurance = await resolveVerifiedSupabaseMfa(claims, request);
      if (
        assurance.status !== 'allowed' ||
        assurance.userId !== user.id ||
        (!assurance.proof &&
          claims.aal !== 'aal2' &&
          user.factors?.some((factor) => factor.status === 'verified'))
      ) {
        return NextResponse.json({ error: 'forbidden' }, { status: 403 });
      }
      if (view === 'list') return readPortal(partner, user.id);
      const id = z.uuid().safeParse(params.childId);
      if (!id.success) return notFound();
      return readPortal(partner, user.id, id.data.toLowerCase());
    },
    { rateLimit: { windowMs: 60_000, maxRequests: 60 } }
  );

  return async (
    request: NextRequest,
    context?: { params: Promise<{ childId?: string }> }
  ) => {
    await connection();
    let response: NextResponse;
    try {
      response = await authorized(request, context);
    } catch {
      response = unavailable();
    }
    if (response.status === 403) {
      response = NextResponse.json({ error: 'forbidden' }, { status: 403 });
    }
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.append('Vary', 'Authorization, Cookie');
    return response;
  };
}

export const listEasyChildren = parentPortalGet('easy', 'list');
export const getEasyChild = parentPortalGet('easy', 'detail');
