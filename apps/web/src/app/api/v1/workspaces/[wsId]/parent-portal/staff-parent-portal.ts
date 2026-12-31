import { CONTACTS_EDUCATION_EXTRAS } from '@tuturuuu/users-core/lib/education-extras';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { invoiceDetails } from '../../../partners/parent-portal-invoices';
import {
  reportMark,
  reportRecords,
  reportLesson,
} from '../../../partners/parent-portal-reports';
import { isWithinClasses, staffPortalAccess } from './staff-access';

// Staff can only write the real center, never the parent app's staging one.
export const STAFF_PARENT_PORTAL_PARTNER = 'easy';

export type RpcError = { code?: string; message?: string } | null;
export type StaffRpc = (
  fn: string,
  args: Record<string, unknown>
) => PromiseLike<{ data: unknown; error: RpcError }>;

// A missing migration may precede this Web release. Never retry a failed
// transaction or a stale preview through the compatibility RPC.
async function checkedRpc(
  rpc: StaffRpc,
  name: 'preview' | 'publish',
  args: Record<string, unknown>
) {
  const answer = await rpc(`staff_parent_portal_${name}_checked`, args);
  if (name === 'publish' || answer.error?.code !== 'PGRST202') return answer;
  return rpc('staff_parent_portal_preview_details', args);
}

const id = z.uuid().transform((value) => value.toLowerCase());
const kind = z.enum(['report', 'attempt', 'metric', 'invoice']);
const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const verifyBody = z.strictObject({ linkId: id });
const publishBody = z.strictObject({
  items: z
    .array(
      z.strictObject({
        kind,
        id,
        digest,
        // Reports only: the class records staff previewed with it.
        recordsDigest: digest.optional(),
        // Invoices only: the details staff previewed with it.
        detailsDigest: digest.optional(),
      })
    )
    .min(1)
    .max(100),
});
const commented = { kind: z.enum(['attempt', 'metric']), id };
const commentText = z.string().max(2000);
// Without an action the comment is saved for staff only, and a blank one clears
// it. Sharing repeats the saved text, so staff share exactly what they saw.
const commentBody = z.union([
  z.strictObject({ ...commented, comment: commentText }),
  z.strictObject({
    ...commented,
    action: z.literal('share'),
    comment: commentText.min(1),
  }),
  z.strictObject({ ...commented, action: z.literal('stop_sharing') }),
]);
// A family-wide withdrawal must be asked for explicitly. An empty, null or
// unreadable body is refused rather than read as "revoke everything".
const revokeBody = z.union([
  z.strictObject({ releaseId: id }),
  z.strictObject({ scope: z.literal('family') }),
]);

// The guardian read returns at most this many results and invoices per child,
// so staff never hold more releases than a family can read back.
export const GUARDIAN_LIST_LIMIT = 50;
const FAMILIES_PAGE_SIZE = 50;
const PREVIEW_PAGE_SIZE = 100;

const digits = (max: number) =>
  z
    .string()
    .regex(/^\d{1,6}$/u)
    .transform(Number)
    .pipe(z.number().int().min(0).max(max));
const pageOf = (maxLimit: number) => ({
  limit: digits(maxLimit).pipe(z.number().min(1)).optional(),
  offset: digits(1_000_000).optional(),
});
// Only these query parameters are accepted, each exactly once. Partner,
// workspace and actor always come from the route and the session.
const familiesQuery = z.strictObject({
  ...pageOf(100),
  q: z.string().trim().min(1).max(100).optional(),
});
const previewQuery = z.strictObject({ ...pageOf(200), kind: kind.optional() });

// The extra fields are optional so older rows and fixtures still parse. Only
// `active_releases` is what a guardian can read now; `hidden_releases` are on
// record but hidden until staff re-publish or withdraw them.
const family = z.object({
  link_id: z.uuid(),
  contact_id: z.uuid(),
  child_name: z.string().nullable(),
  parent_name: z.string().nullable(),
  accepted_at: z.string(),
  verification_id: z.uuid().nullable(),
  verified_at: z.string().nullable(),
  revoked_at: z.string().nullable(),
  active_releases: z.coerce.number().int().min(0),
  hidden_releases: z.coerce.number().int().min(0).default(0),
  eligible: z.boolean().default(true),
});
const familyRow = family.extend({
  total_families: z.coerce.number().int().min(0).optional(),
});
const familyEmptyMetaRow = z.object({
  link_id: z.null(),
  contact_id: z.null(),
  child_name: z.null(),
  parent_name: z.null(),
  accepted_at: z.null(),
  verification_id: z.null(),
  verified_at: z.null(),
  revoked_at: z.null(),
  active_releases: z.null(),
  hidden_releases: z.null(),
  eligible: z.null(),
  total_families: z.coerce.number().int().min(1),
});
const previewItem = z.object({
  kind,
  source_id: z.uuid(),
  title: z.string().nullable(),
  grade: z.string().nullable(),
  result: z.string().nullable(),
  feedback: z.string().nullable(),
  invoice_created_at: z.iso.datetime({ offset: true }).nullable(),
  amount: z.string().nullable(),
  paid_amount: z.string().nullable(),
  currency: z.string().nullable(),
  digest,
  release_id: z.uuid().nullable(),
  release_state: z.enum([
    'unpublished',
    'published',
    'changed',
    'revoked',
    'unavailable',
  ]),
  published_at: z.string().nullable(),
});
const previewRow = previewItem.extend({
  total_items: z.coerce.number().int().min(0).optional(),
  learning_used: z.union([z.null(), z.coerce.number().int().min(0)]).optional(),
  invoices_used: z.union([z.null(), z.coerce.number().int().min(0)]).optional(),
});
const previewEmptyMetaRow = z.object({
  kind: z.null(),
  source_id: z.null(),
  title: z.null(),
  grade: z.null(),
  result: z.null(),
  feedback: z.null(),
  invoice_created_at: z.null(),
  amount: z.null(),
  paid_amount: z.null(),
  currency: z.null(),
  digest: z.null(),
  release_id: z.null(),
  release_state: z.null(),
  published_at: z.null(),
  total_items: z.coerce.number().int().min(0),
  learning_used: z.union([z.null(), z.coerce.number().int().min(0)]),
  invoices_used: z.union([z.null(), z.coerce.number().int().min(0)]),
});

/** What a family reads with a shared item beyond its row, by release ID. */
const sharedCopies = z.record(
  z.string(),
  z.union([
    z.strictObject({ comment: z.string() }),
    z.strictObject({ details: z.enum(['current', 'edited', 'missing']) }),
  ])
);

const reportHeading = {
  className: z.string().nullable(),
  periodStart: z.iso.date(),
  periodEnd: z.iso.date(),
};
export const recordsPreview = z.strictObject({
  ...reportHeading,
  saved: z.boolean(),
  digest: digest.nullable(),
  records: reportRecords
    .extend({
      ...reportHeading,
      attendance: z
        .object({
          present: z.number(),
          late: z.number(),
          absent: z.number(),
        })
        .nullable(),
      marks: z
        .array(reportMark.extend({ commentNotShared: z.boolean() }))
        .max(100)
        .nullable(),
    })
    .nullable(),
  /** The scores this family can read now, for the change between reports. */
  reports: z
    .array(
      z.strictObject({
        ...reportHeading,
        id: z.uuid(),
        score: z.string().nullable(),
      })
    )
    .max(50),
});
const invoicePreview = z.strictObject({
  current: invoiceDetails,
  digest,
  shared: invoiceDetails.nullable(),
});

const noStore = { 'Cache-Control': 'private, no-store' };

export function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: noStore });
}

// Staff cannot verify, comment for or publish to a family they are a guardian of.
const ownFamilyRefusals = new Set([
  'parent_portal_self_verification',
  'parent_portal_self_publication',
]);

export function fail(error: RpcError) {
  switch (error?.code) {
    case 'P0002':
      return reply({ error: 'not_found' }, 404);
    case '40001':
    case 'PT409':
      return reply({ error: 'preview_stale' }, 409);
    case '23505':
      return reply({ error: 'already_verified' }, 409);
    case '42501':
      if (ownFamilyRefusals.has(error.message ?? '')) {
        return reply({ error: 'own_family', code: 'own_family' }, 403);
      }
      return reply({ error: 'forbidden' }, 403);
    case '22023':
      return reply({ error: 'invalid_request' }, 400);
    // The workspace's portal is switched off or not provisioned for it.
    case '0A000':
      return reply({ error: 'portal_disabled', code: 'portal_disabled' }, 403);
    // The family is not currently eligible (archived, rebound, suspended).
    case '55000':
      return reply(
        { error: 'family_unavailable', code: 'family_unavailable' },
        409
      );
    // Publishing would exceed what the guardian read can return.
    case '54000':
      return reply({ error: 'guardian_limit', code: 'guardian_limit' }, 409);
    default:
      return reply({ error: 'unavailable' }, 503);
  }
}

function readQuery<T extends z.ZodType>(request: Request, schema: T) {
  const params = new URL(request.url).searchParams;
  const keys = [...params.keys()];
  // A repeated key is ambiguous, so it is refused rather than guessed.
  if (new Set(keys).size !== keys.length) return null;
  const parsed = schema.safeParse(Object.fromEntries(params));
  return parsed.success ? (parsed.data as z.infer<T>) : null;
}

export async function defaultRpc(): Promise<StaffRpc> {
  const db = await createAdminClient({ noCookie: true });
  const scoped = db.schema('private') as unknown as { rpc: StaffRpc };
  return (fn, args) => scoped.rpc(fn, args);
}

export type StaffParentPortalAction =
  | { type: 'families' }
  | { type: 'verify' }
  | { type: 'preview'; verificationId: string }
  | { type: 'records'; verificationId: string; reportId: string }
  | { type: 'daily'; verificationId: string; postId: string }
  | { type: 'invoice'; verificationId: string; invoiceId: string }
  | { type: 'comment'; verificationId: string }
  | { type: 'publish'; verificationId: string }
  | { type: 'revoke'; verificationId: string };

/**
 * Staff side of the parent portal. Requires manage_users and
 * view_users_private_info in the workspace, plus the permission for each kind
 * of item: reports need view_user_groups_reports, test attempts and metrics
 * need view_user_groups_scores, invoices need view_invoices. Commenting on a
 * test or mark, and sharing that comment, also needs update_user_groups_scores.
 * A report's class records leave out the scores, class posts and attendance
 * that staff without the matching permission cannot see. Staff with none
 * of the three are refused, except that they can still withdraw: stopping
 * sharing discloses nothing and is never blocked. Nothing is disclosed until
 * staff publish named items for one verified family. Staff who may only send
 * report emails can preview, comment on and withdraw single items of their own
 * classes; the rest is for managers.
 */
export async function handleStaffParentPortal(
  request: Request,
  user: { id: string; email?: string | null },
  rawWsId: string,
  action: StaffParentPortalAction,
  rpcFactory: () => Promise<StaffRpc> = defaultRpc
) {
  if (
    !CONTACTS_EDUCATION_EXTRAS &&
    ['records', 'invoice', 'daily', 'comment'].includes(action.type)
  ) {
    return reply({ error: 'not_found' }, 404);
  }
  const access = await staffPortalAccess(request, user, rawWsId);
  if (!access) return reply({ error: 'not_found' }, 404);
  const { can, canSee, manager } = access;
  if (
    !manager &&
    !(
      access.allowed &&
      ['records', 'daily', 'comment', 'revoke'].includes(action.type)
    )
  ) {
    return reply({ error: 'forbidden' }, 403);
  }
  const canSeeInvoices = canSee.invoice;
  const canSeeReports = canSee.report;
  const canSeeScores = canSee.metric;
  if (action.type !== 'revoke' && !Object.values(canSee).some(Boolean)) {
    return reply({ error: 'forbidden' }, 403);
  }
  // Parts of a report's class records, in the preview and in what is shared.
  const canSeePosts = can('view_user_groups_posts');
  const canSeeAttendance = can('check_user_attendance');
  const canComment =
    CONTACTS_EDUCATION_EXTRAS &&
    canSeeScores &&
    can('update_user_groups_scores');
  const canSeeKind = (value: z.infer<typeof kind>) =>
    value === 'invoice'
      ? canSeeInvoices
      : value === 'report'
        ? canSeeReports
        : canSeeScores;
  // Kinds this staff member cannot see are dropped in SQL, so totals, counts
  // and pages never include them.
  const kindFilter = {
    p_include_invoices: canSeeInvoices,
    p_include_reports: canSeeReports,
    p_include_scores: canSeeScores,
  };
  // Only the two list reads take (validated) query parameters.
  if (
    new URL(request.url).search &&
    action.type !== 'families' &&
    action.type !== 'preview'
  ) {
    return reply({ error: 'invalid_request' }, 400);
  }

  const verificationId =
    'verificationId' in action ? id.safeParse(action.verificationId) : null;
  if (verificationId && !verificationId.success) {
    return reply({ error: 'not_found' }, 404);
  }

  let body: unknown;
  if (request.method === 'POST') {
    body = await request.json().catch(() => undefined);
  }

  const base = {
    p_partner: STAFF_PARENT_PORTAL_PARTNER,
    p_ws_id: access.wsId,
  };
  const within = async (
    rpc: StaffRpc,
    item: { kind: string; id: string } | { releaseId: string }
  ) =>
    isWithinClasses(
      rpc,
      user.id,
      base,
      await access.groupIds(),
      verificationId?.data,
      [item],
      access.canShare
    );

  switch (action.type) {
    case 'families': {
      const query = readQuery(request, familiesQuery);
      if (!query) return reply({ error: 'invalid_request' }, 400);
      const limit = query.limit ?? FAMILIES_PAGE_SIZE;
      const offset = query.offset ?? 0;
      const rpc = await rpcFactory();
      const { data, error } = await rpc('staff_parent_portal_families', {
        ...base,
        p_search: query.q ?? null,
        p_limit: limit,
        p_offset: offset,
        ...kindFilter,
      });
      if (error) return fail(error);
      if (Array.isArray(data) && data.length === 0) {
        return reply({
          families: [],
          page: { limit, offset, total: 0 },
        });
      }
      if (Array.isArray(data) && data.length === 1) {
        const meta = familyEmptyMetaRow.safeParse(data[0]);
        if (meta.success) {
          return reply({
            families: [],
            page: { limit, offset, total: meta.data.total_families },
          });
        }
      }
      const parsed = z.array(familyRow).safeParse(data);
      if (!parsed.success) return fail(null);
      return reply({
        families: parsed.data.map((row) => family.parse(row)),
        page: {
          limit,
          offset,
          total: parsed.data[0]?.total_families ?? parsed.data.length,
        },
      });
    }
    case 'verify': {
      const parsed = verifyBody.safeParse(body);
      if (!parsed.success) return reply({ error: 'invalid_request' }, 400);
      const rpc = await rpcFactory();
      const { data, error } = await rpc('staff_parent_portal_verify', {
        ...base,
        p_link_id: parsed.data.linkId,
        p_actor: user.id,
      });
      if (error) return fail(error);
      const verified = id.safeParse(data);
      if (!verified.success) return fail(null);
      return reply({ verificationId: verified.data }, 201);
    }
    case 'preview': {
      const query = readQuery(request, previewQuery);
      if (!query) return reply({ error: 'invalid_request' }, 400);
      const limit = query.limit ?? PREVIEW_PAGE_SIZE;
      const offset = query.offset ?? 0;
      const rpc = await rpcFactory();
      // Hidden kinds are dropped in SQL, so totals and pages never count rows
      // this staff member cannot see. The filter below is defence in depth.
      const { data, error } = await checkedRpc(rpc, 'preview', {
        ...base,
        p_verification_id: verificationId?.data,
        p_kind: query.kind ?? null,
        ...kindFilter,
        p_limit: limit,
        p_offset: offset,
      });
      if (error) return fail(error);
      if (Array.isArray(data) && data.length === 0) {
        return reply({ error: 'not_found' }, 404);
      }
      const visibility = {
        canViewInvoices: canSeeInvoices,
        canViewReports: canSeeReports,
        canViewScores: canSeeScores,
        canViewPosts: canSeePosts,
        canViewAttendance: canSeeAttendance,
        canComment,
      };
      // Guardian slot usage counts every kind, so it is shown only to staff
      // who can see every kind it counts; otherwise it is unknown (null).
      const usageOf = (row: {
        learning_used?: number | null;
        invoices_used?: number | null;
      }) =>
        row.learning_used === undefined ||
        row.learning_used === null ||
        !canSeeReports ||
        !canSeeScores
          ? null
          : {
              learning: row.learning_used,
              learningMax: GUARDIAN_LIST_LIMIT,
              invoices: canSeeInvoices ? (row.invoices_used ?? 0) : null,
              invoicesMax: GUARDIAN_LIST_LIMIT,
            };
      if (Array.isArray(data) && data.length === 1) {
        const meta = previewEmptyMetaRow.safeParse(data[0]);
        if (meta.success) {
          return reply({
            items: [],
            page: { limit, offset, total: meta.data.total_items },
            ...visibility,
            usage: usageOf(meta.data),
          });
        }
      }
      const parsed = z.array(previewRow).safeParse(data);
      if (!parsed.success) return fail(null);
      const first = parsed.data[0];
      const items = parsed.data
        .filter((item) => canSeeKind(item.kind))
        .map((row) => previewItem.parse(row));
      const copies =
        CONTACTS_EDUCATION_EXTRAS &&
        items.some((item) => item.release_id !== null)
          ? await rpc('staff_parent_portal_shared_copies', {
              ...base,
              p_verification_id: verificationId?.data,
              p_include_scores: canSeeScores,
              p_include_invoices: canSeeInvoices,
            })
          : { data: {}, error: null };
      if (copies.error) return fail(copies.error);
      const shared = sharedCopies.safeParse(copies.data);
      if (!shared.success) return fail(null);
      return reply({
        items: items.map((item) => {
          const copy = shared.data[item.release_id ?? ''];
          return {
            ...item,
            feedback:
              item.kind === 'report' || CONTACTS_EDUCATION_EXTRAS
                ? item.feedback
                : null,
            shared_comment: copy && 'comment' in copy ? copy.comment : null,
            shared_details: copy && 'details' in copy ? copy.details : null,
          };
        }),
        page: { limit, offset, total: first?.total_items ?? items.length },
        ...visibility,
        // Also unknown (null) before the parity migration or in legacy fixtures.
        usage: first ? usageOf(first) : null,
      });
    }
    case 'records': {
      if (!access.canShare.report) return reply({ error: 'forbidden' }, 403);
      const reportId = id.safeParse(action.reportId);
      if (!reportId.success) return reply({ error: 'not_found' }, 404);
      const rpc = await rpcFactory();
      if (!(await within(rpc, { kind: 'report', id: reportId.data }))) {
        return reply({ error: 'not_found' }, 404);
      }
      const { data, error } = await rpc('staff_parent_portal_report_records', {
        ...base,
        p_verification_id: verificationId?.data,
        p_actor: user.id,
        p_report_id: reportId.data,
        p_include_scores: canSeeScores,
        p_include_posts: canSeePosts,
        p_include_attendance: canSeeAttendance,
        p_group_ids: await access.groupIds(),
      });
      if (error) return fail(error);
      const parsed = recordsPreview.safeParse(data);
      return parsed.success ? reply(parsed.data) : fail(null);
    }
    case 'daily': {
      if (!access.canShare.daily) return reply({ error: 'forbidden' }, 403);
      const postId = id.safeParse(action.postId);
      if (!postId.success) return reply({ error: 'not_found' }, 404);
      const rpc = await rpcFactory();
      if (!(await within(rpc, { kind: 'daily', id: postId.data }))) {
        return reply({ error: 'not_found' }, 404);
      }
      const { data, error } = await rpc('staff_parent_portal_daily', {
        ...base,
        p_verification_id: verificationId?.data,
        p_actor: user.id,
        p_group_ids: await access.groupIds(),
        p_post_id: postId.data,
      });
      if (error) return fail(error);
      const parsed = reportLesson.safeParse(data);
      return parsed.success ? reply(parsed.data) : fail(null);
    }
    case 'invoice': {
      if (!canSeeInvoices) return reply({ error: 'forbidden' }, 403);
      const invoiceId = id.safeParse(action.invoiceId);
      if (!invoiceId.success) return reply({ error: 'not_found' }, 404);
      const rpc = await rpcFactory();
      const { data, error } = await rpc('staff_parent_portal_invoice', {
        ...base,
        p_verification_id: verificationId?.data,
        p_invoice_id: invoiceId.data,
      });
      if (error) return fail(error);
      const parsed = invoicePreview.safeParse(data);
      return parsed.success ? reply(parsed.data) : fail(null);
    }
    case 'comment': {
      if (!canComment) return reply({ error: 'forbidden' }, 403);
      const parsed = commentBody.safeParse(body);
      if (!parsed.success) return reply({ error: 'invalid_request' }, 400);
      const rpc = await rpcFactory();
      const { kind: commentKind, id: commentId } = parsed.data;
      if (!(await within(rpc, { kind: commentKind, id: commentId }))) {
        return reply({ error: 'not_found' }, 404);
      }
      const { data, error } = await rpc(
        'action' in parsed.data
          ? 'staff_parent_portal_share_comment'
          : 'staff_parent_portal_comment',
        {
          ...base,
          p_verification_id: verificationId?.data,
          p_actor: user.id,
          p_kind: parsed.data.kind,
          p_source_id: parsed.data.id,
          p_comment: 'comment' in parsed.data ? parsed.data.comment : null,
        }
      );
      if (error) return fail(error);
      const saved = z.string().nullable().safeParse(data);
      return saved.success ? reply({ comment: saved.data }) : fail(null);
    }
    case 'publish': {
      const parsed = publishBody.safeParse(body);
      if (!parsed.success) return reply({ error: 'invalid_request' }, 400);
      if (
        !CONTACTS_EDUCATION_EXTRAS &&
        parsed.data.items.some(
          (item) => item.recordsDigest || item.detailsDigest
        )
      )
        return reply({ error: 'not_found' }, 404);
      if (parsed.data.items.some((item) => !access.canShare[item.kind])) {
        return reply({ error: 'forbidden' }, 403);
      }
      const rpc = await rpcFactory();
      const { data, error } = await checkedRpc(rpc, 'publish', {
        ...base,
        p_verification_id: verificationId?.data,
        p_actor: user.id,
        // Class records are copied only as far as this staff member may see
        // them, whatever the request says.
        p_items: parsed.data.items.map((item) => ({
          kind: item.kind,
          id: item.id,
          digest: item.digest,
          ...(item.kind === 'report' && item.recordsDigest
            ? {
                recordsDigest: item.recordsDigest,
                includeScores: canSeeScores,
                includePosts: canSeePosts,
                includeAttendance: canSeeAttendance,
              }
            : {}),
          ...(item.kind === 'invoice' && item.detailsDigest
            ? { detailsDigest: item.detailsDigest }
            : {}),
        })),
      });
      if (error) return fail(error);
      const published = z.number().int().min(0).safeParse(data);
      if (!published.success) return fail(null);
      return reply({ published: published.data });
    }
    case 'revoke': {
      const parsed = revokeBody.safeParse(body);
      if (!parsed.success) return reply({ error: 'invalid_request' }, 400);
      if (!manager && !('releaseId' in parsed.data)) {
        return reply({ error: 'forbidden' }, 403);
      }
      const rpc = await rpcFactory();
      if ('releaseId' in parsed.data && !(await within(rpc, parsed.data))) {
        return reply({ error: 'not_found' }, 404);
      }
      const { error } =
        'releaseId' in parsed.data
          ? await rpc('staff_parent_portal_revoke_release', {
              ...base,
              p_verification_id: verificationId?.data,
              p_release_id: parsed.data.releaseId,
              p_actor: user.id,
            })
          : await rpc('staff_parent_portal_revoke_family', {
              ...base,
              p_verification_id: verificationId?.data,
              p_actor: user.id,
            });
      if (error) return fail(error);
      return reply({ revoked: true });
    }
  }
}
