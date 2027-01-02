import { CONTACTS_EDUCATION_EXTRAS } from '@tuturuuu/users-core/lib/education-extras';
import { nameWithoutEmail } from '@tuturuuu/utils/person-names';
import { z } from 'zod';
import { invoiceDetails } from '../../../partners/parent-portal-invoices';
import {
  isWithinClasses,
  PORTAL_KINDS,
  staffPortalAccess,
} from './staff-access';
import { eachOf, refusal } from './staff-batches';
import {
  defaultRpc,
  fail,
  GUARDIAN_LIST_LIMIT,
  recordsPreview,
  reply,
  STAFF_PARENT_PORTAL_PARTNER,
  type StaffRpc,
} from './staff-parent-portal';

const id = z.uuid().transform((value) => value.toLowerCase());
const count = z.number().int().min(0);
const kind = z.enum(PORTAL_KINDS);
const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const month = z
  .string()
  .regex(/^\d{4}-\d{2}$/u)
  .nullable();

/** Stands for the families of students who are in no listed class. */
const NO_CLASS = 'none';
/** Families sent in one request; staff screens send larger groups in parts. */
export const BULK_FAMILY_LIMIT = 25;
export const BULK_RELEASE_LIMIT = 100;

const unique = (keys: string[]) => new Set(keys).size === keys.length;
const publishBody = z.strictObject({
  /** Adds each report's class records and each invoice's details. */
  details: z.boolean(),
  families: z
    .array(
      z.strictObject({
        verificationId: id,
        items: z
          .array(
            z.strictObject({
              kind,
              id,
              digest,
              expectedVersion: z.guid().nullable(),
              attachmentDigest: digest.optional(),
            })
          )
          .min(1)
          .max(100),
      })
    )
    .min(1)
    .max(BULK_FAMILY_LIMIT)
    .refine((all) => unique(all.map((family) => family.verificationId))),
});
const withdrawBody = z.strictObject({
  releases: z
    .array(z.strictObject({ verificationId: id, releaseId: id, version: id }))
    .min(1)
    .max(BULK_RELEASE_LIMIT)
    .refine((all) => unique(all.map((release) => release.releaseId))),
});

// Any ID the database holds. Seeded accounts have IDs outside the UUID versions
// that `z.uuid` accepts, and one of them must not fail the whole class.
const storedId = z.guid();
const classList = z.strictObject({
  classes: z.array(
    z.strictObject({
      id: storedId,
      name: z.string(),
      published: z.boolean(),
      students: count,
      linked: count,
    })
  ),
  unclassed: count,
});
const classItem = z.strictObject({
  kind,
  source_id: storedId,
  expectedVersion: storedId.nullable(),
  attachment: z.union([recordsPreview.shape.records, invoiceDetails]).nullish(),
  attachmentDigest: digest.nullish(),
  title: z.string().nullable(),
  grade: z.string().nullable(),
  amount: z.string().nullable(),
  paid_amount: z.string().nullable(),
  currency: z.string().nullable(),
  digest,
  release_id: storedId.nullable(),
  release_state: z.enum([
    'unpublished',
    'published',
    'changed',
    'revoked',
    'unavailable',
  ]),
  published_at: z.string().nullable(),
  invoice_created_at: z.string().nullable(),
  /** A report's overview; its teacher comment is the feedback. */
  result: z.string().nullish(),
  feedback: z.string().nullable(),
  shared_comment: z.string().nullable(),
  shared_details: z.enum(['current', 'edited', 'missing']).nullable(),
  month,
  /** The day of a class post. */
  day: z.iso.date().nullable(),
  /** Approved before the workspace began sharing reports this way. */
  older: z.boolean(),
  homework: z.boolean(),
  seen: z.boolean(),
});
const classFamilies = z.strictObject({
  families: z.array(
    z.strictObject({
      contactId: storedId,
      childName: z.string().nullable(),
      linkId: storedId.nullable(),
      parentId: storedId.nullable(),
      parentName: z.string().nullable(),
      verificationId: storedId.nullable(),
      revoked: z.boolean(),
      eligible: z.boolean(),
      learningUsed: count.nullable(),
      invoicesUsed: count.nullable(),
      items: z.array(classItem),
      pending: z.array(
        z.strictObject({
          kind: z.enum(['report', 'daily']),
          id: storedId,
          title: z.string().nullable(),
          month,
          day: z.iso.date().nullable(),
          reason: z.enum([
            'pending',
            'rejected',
            'generating',
            'unfinished',
            'not_ticked',
          ]),
        })
      ),
    })
  ),
});

export type StaffClassAction =
  | { type: 'classes' }
  | { type: 'class'; classId: string }
  | { type: 'publish' }
  | { type: 'withdraw' };

/**
 * The parent portal by class. Managers reach every class, and staff who send
 * report emails reach their own. Kinds a staff member cannot see are neither
 * listed nor published. Publishing answers for each family on its own, because one that
 * changed or is no longer eligible must not hold back the others. Withdrawing
 * discloses nothing, so it needs no permission for the kind.
 */
export async function handleStaffClasses(
  request: Request,
  user: { id: string; email?: string | null },
  rawWsId: string,
  action: StaffClassAction,
  rpcFactory: () => Promise<StaffRpc> = defaultRpc
) {
  if (!CONTACTS_EDUCATION_EXTRAS) return reply({ error: 'not_found' }, 404);
  const access = await staffPortalAccess(request, user, rawWsId);
  if (!access) return reply({ error: 'not_found' }, 404);
  const { can, canShare: canSee } = access;
  if (
    !access.allowed ||
    (action.type !== 'withdraw' && !Object.values(canSee).some(Boolean))
  ) {
    return reply({ error: 'forbidden' }, 403);
  }
  if (new URL(request.url).search) {
    return reply({ error: 'invalid_request' }, 400);
  }
  const base = {
    p_partner: STAFF_PARENT_PORTAL_PARTNER,
    p_ws_id: access.wsId,
  };
  const groupIds = await access.groupIds();
  const canSeePosts = can('view_user_groups_posts');
  const canSeeAttendance = can('check_user_attendance');

  switch (action.type) {
    case 'classes': {
      const rpc = await rpcFactory();
      const { data, error } = await rpc('staff_parent_portal_scoped_classes', {
        ...base,
        p_actor: user.id,
      });
      if (error) return fail(error);
      const parsed = classList.safeParse(data);
      if (!parsed.success) return fail(null);
      return reply(
        groupIds === null
          ? parsed.data
          : {
              classes: parsed.data.classes.filter((group) =>
                groupIds.includes(group.id)
              ),
              unclassed: 0,
            }
      );
    }
    case 'class': {
      const classId =
        action.classId === NO_CLASS ? null : id.safeParse(action.classId);
      if (classId && !classId.success) {
        return reply({ error: 'not_found' }, 404);
      }
      if (groupIds && !(classId && groupIds.includes(classId.data))) {
        return reply({ error: 'not_found' }, 404);
      }
      const rpc = await rpcFactory();
      const { data, error } = await rpc('staff_parent_portal_class', {
        ...base,
        p_group_id: classId?.data ?? null,
        p_include_invoices: canSee.invoice,
        p_include_reports: canSee.report,
        p_include_scores: canSee.metric,
        p_include_posts: canSeePosts,
        p_include_attendance: canSeeAttendance,
        p_include_daily: canSee.daily,
        p_actor: user.id,
        p_group_ids: groupIds,
      });
      if (error) return fail(error);
      const parsed = classFamilies.safeParse(data);
      if (!parsed.success) return fail(null);
      const named = can('view_users_private_info');
      return reply({
        families: parsed.data.families.map((family) => ({
          ...family,
          childName: named
            ? family.childName
            : nameWithoutEmail(family.childName),
          parentName: named ? family.parentName : null,
          items: family.items.filter((item) => canSee[item.kind]),
        })),
        listLimit: GUARDIAN_LIST_LIMIT,
        canViewDaily: canSee.daily,
        canViewInvoices: canSee.invoice,
        canViewReports: canSee.report,
        canViewScores: canSee.metric,
        canViewPosts: canSeePosts,
        canViewAttendance: canSeeAttendance,
        canComment: canSee.metric && can('update_user_groups_scores'),
      });
    }
    case 'publish': {
      const body = publishBody.safeParse(
        await request.json().catch(() => undefined)
      );
      if (!body.success) return reply({ error: 'invalid_request' }, 400);
      const { details, families } = body.data;
      if (
        families.some((family) =>
          family.items.some((item) => !canSee[item.kind])
        )
      ) {
        return reply({ error: 'forbidden' }, 403);
      }
      const rpc = await rpcFactory();
      return reply({
        results: await eachOf(families, async ({ items, verificationId }) => {
          if (
            !(await isWithinClasses(
              rpc,
              user.id,
              base,
              groupIds,
              verificationId,
              items,
              canSee
            ))
          ) {
            return { verificationId, error: 'not_found' };
          }
          const args = {
            ...base,
            p_verification_id: verificationId,
            p_actor: user.id,
            p_items: items,
          };
          const { data, error } = await rpc(
            'staff_parent_portal_publish_with_details',
            {
              ...args,
              p_items: details
                ? items
                : items.map(({ kind, id, digest, expectedVersion }) => ({
                    kind,
                    id,
                    digest,
                    expectedVersion,
                  })),
              p_include_scores: false,
              p_include_posts: canSeePosts,
              p_include_attendance: canSeeAttendance,
            }
          );
          const published = z
            .strictObject({
              published: count,
              added: z.array(z.strictObject({ releaseId: id, version: id })),
            })
            .safeParse(data);
          return error || !published.success
            ? { verificationId, error: await refusal(error) }
            : { verificationId, ...published.data };
        }),
      });
    }
    case 'withdraw': {
      const body = withdrawBody.safeParse(
        await request.json().catch(() => undefined)
      );
      if (!body.success) return reply({ error: 'invalid_request' }, 400);
      const rpc = await rpcFactory();
      const errors = await eachOf(
        body.data.releases,
        async ({ releaseId, verificationId, version }) => {
          if (
            !(await isWithinClasses(
              rpc,
              user.id,
              base,
              groupIds,
              verificationId,
              [{ releaseId }],
              canSee
            ))
          ) {
            return { code: '42501' };
          }
          const { error } = await rpc('staff_parent_portal_undo_release', {
            p_version: version,
            ...base,
            p_verification_id: verificationId,
            p_release_id: releaseId,
            p_actor: user.id,
          });
          // An inaccessible receipt does not confirm that the item was withdrawn.
          return error ? { code: '42501' } : null;
        }
      );
      const failed = errors.filter((error) => error !== null);
      return failed.length === errors.length
        ? fail(failed[0] ?? null)
        : reply({ failed: failed.length });
    }
  }
}
