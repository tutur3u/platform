import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { Json } from '@tuturuuu/types';
import { isAuthBackendUnavailableError } from '@tuturuuu/utils/abuse-protection/backend-rate-limit';
import { resolveVerifiedSupabaseMfa } from '@tuturuuu/utils/required-mfa-supabase-session';
import { connection, type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';
import { getRequestBearerToken } from '@/lib/auth/mobile-client-credential';
import { readClassDay, withHandIns } from './parent-class-day';
import {
  finishHomeworkFile,
  saveHomework,
  startHomeworkFile,
} from './parent-homework';
import { readMessage } from './parent-message';
import {
  listNotices,
  markNoticesRead,
  removeDevice,
  saveDevice,
} from './parent-notices';
import {
  type Partner,
  partnerFor,
  SERVER_HEADER,
  serverOf,
  serversFor,
} from './parent-partner';
import { parseParentInvoice } from './parent-portal-invoices';
import { parseParentDaily, parseParentReports } from './parent-portal-reports';
import {
  callPrivate,
  notFound,
  type ParentHandler,
  type PortalParams,
  unavailable,
} from './parent-responses';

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

async function readReports(
  partner: Partner,
  parentId: string,
  childId: string,
  reportId?: string
) {
  const owner = {
    p_partner: partner,
    p_parent_id: parentId,
    p_child_id: childId,
  };
  const [{ data, error }, daily] = await Promise.all([
    callPrivate('read_partner_parent_reports', {
      ...owner,
      ...(reportId ? { p_report_id: reportId } : {}),
    }),
    reportId ? null : readDaily(owner, childId),
  ]);
  if (error) return unavailable();
  const body = parseParentReports(data, childId, reportId);
  return body
    ? NextResponse.json({ ...body, ...(daily && { daily }) })
    : notFound();
}

/** Null when they cannot be read, so the monthly reports still open. */
async function readDaily(owner: Record<string, string>, childId: string) {
  try {
    const { data, error } = await callPrivate(
      'read_partner_parent_daily',
      owner
    );
    if (error) throw error;
    return withHandIns(owner, parseParentDaily(data, childId));
  } catch (error) {
    console.error('Failed to read daily reports', {
      code: (error as { code?: unknown }).code,
    });
    return null;
  }
}

async function readInvoice(
  partner: Partner,
  parentId: string,
  childId: string,
  invoiceId: string
) {
  const { data, error } = await callPrivate('read_partner_parent_invoice', {
    p_partner: partner,
    p_parent_id: parentId,
    p_child_id: childId,
    p_invoice_id: invoiceId,
  });
  if (error) return unavailable();
  const body = parseParentInvoice(data, childId, invoiceId);
  return body ? NextResponse.json(body) : notFound();
}

/**
 * A route for one signed-in parent: Bearer only, with a verified session that
 * has passed the account's second step. The handler gets the parent's ID
 * and the center to read: the one the app asks for, if this account may.
 */
function parentRoute(
  handle: ParentHandler,
  { appWrite = false, maxRequests = 60 } = {}
) {
  const authorized = withSessionAuth<PortalParams>(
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
      const partner = partnerFor(user.id, request.headers.get(SERVER_HEADER));
      if (partner === 'invalid') {
        return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
      }
      if (partner === 'refused') {
        return NextResponse.json({ error: 'forbidden' }, { status: 403 });
      }
      const response = await handle(request, { id: user.id, partner }, params);
      // Lets the app drop an answer that is not from the server it chose.
      response.headers.set(SERVER_HEADER, serverOf(partner));
      return response;
    },
    {
      rateLimit: { windowMs: 60_000, maxRequests },
      // The parent app cannot solve the browser challenge that writes ask for.
      // These writes only mark the signed-in parent's own notices, set which
      // account a phone's push token belongs to, and hand in a linked child's
      // homework.
      // Rate limits, suspensions and server reputation challenges still apply.
      ...(appWrite && {
        stepUpExempt: async (user) => !user.is_anonymous,
      }),
    }
  );

  return async (
    request: NextRequest,
    context?: { params: Promise<PortalParams> }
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
    response.headers.append('Vary', `Authorization, Cookie, ${SERVER_HEADER}`);
    return response;
  };
}

const parentPortalGet = (
  view: 'list' | 'detail' | 'reports' | 'report' | 'invoice'
) =>
  parentRoute(async (_request, { id: parentId, partner }, params) => {
    if (view === 'list') return readPortal(partner, parentId);
    const id = z.uuid().safeParse(params.childId);
    if (!id.success) return notFound();
    const childId = id.data.toLowerCase();
    if (view === 'detail') return readPortal(partner, parentId, childId);
    if (view === 'reports') return readReports(partner, parentId, childId);
    const item = z
      .uuid()
      .safeParse(view === 'invoice' ? params.invoiceId : params.reportId);
    if (!item.success) return notFound();
    const itemId = item.data.toLowerCase();
    return view === 'invoice'
      ? readInvoice(partner, parentId, childId, itemId)
      : readReports(partner, parentId, childId, itemId);
  });

/** The app offers the choice only when there are two. */
export const listEasyServers = parentRoute(async (_request, { id }) =>
  NextResponse.json({ servers: serversFor(id) })
);
export const listEasyChildren = parentPortalGet('list');
export const getEasyChild = parentPortalGet('detail');
export const listEasyReports = parentPortalGet('reports');
export const getEasyReport = parentPortalGet('report');
export const getEasyInvoice = parentPortalGet('invoice');

export const listEasyNotices = parentRoute(listNotices);
export const getEasyMessage = parentRoute(readMessage);
export const markEasyNoticesRead = parentRoute(markNoticesRead, {
  appWrite: true,
});
export const saveEasyDevice = parentRoute(saveDevice, {
  appWrite: true,
});
export const removeEasyDevice = parentRoute(removeDevice, {
  appWrite: true,
});

/** Handing in several photos takes a few requests for each. */
const handingIn = { appWrite: true, maxRequests: 180 };
export const getEasyClassDay = parentRoute(readClassDay);
export const saveEasyHomework = parentRoute(saveHomework, handingIn);
export const startEasyHomeworkFile = parentRoute(startHomeworkFile, handingIn);
export const finishEasyHomeworkFile = parentRoute(
  finishHomeworkFile,
  handingIn
);
