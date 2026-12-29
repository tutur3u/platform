import { CONTACTS_EDUCATION_EXTRAS } from '@tuturuuu/users-core/lib/education-extras';
import { nameWithoutEmail } from '@tuturuuu/utils/person-names';
import { z } from 'zod';
import { eachOf, refusal } from './staff-batches';
import { staffPortalAccess } from './staff-access';
import {
  defaultRpc,
  fail,
  reply,
  STAFF_PARENT_PORTAL_PARTNER,
  type StaffRpc,
} from './staff-parent-portal';

/** One page of the reports list, which loads up to a hundred rows at a time. */
export const REPORT_TARGET_LIMIT = 100;

const id = z.guid().transform((value) => value.toLowerCase());
const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const wanted = { kind: z.enum(['report', 'daily']), id, contactId: id };
const keyOf = (item: { kind: string; id: string; contactId: string }) =>
  [item.kind, item.id, item.contactId].join('/');
const bodyOf = <
  T extends z.ZodType<{
    kind: string;
    id: string;
    contactId: string;
  }>,
>(
  item: T
) =>
  z.strictObject({
    items: z
      .array(item)
      .min(1)
      .max(REPORT_TARGET_LIMIT)
      .refine((all) => new Set(all.map(keyOf)).size === all.length),
  });
const statusBody = bodyOf(z.strictObject(wanted));
const sendBody = bodyOf(z.strictObject({ ...wanted, digest }));

const targets = z.strictObject({
  items: z.array(
    z.strictObject({
      ...wanted,
      childName: z.string().nullable(),
      digest: digest.nullable(),
      reason: z
        .enum([
          'pending',
          'rejected',
          'generating',
          'unfinished',
          'not_ticked',
          'too_old',
          'class_hidden',
          'no_parent',
          'not_verified',
          'ineligible',
        ])
        .nullable(),
      families: z.array(
        z.strictObject({
          verificationId: z.guid(),
          parentName: z.string().nullable(),
          digest: digest.nullable(),
          expectedVersion: z.guid().nullable(),
          attachmentDigest: digest.nullable(),
          state: z.enum(['new', 'changed', 'sent', 'seen']),
        })
      ),
    })
  ),
});

const answered = z.object({ published: z.number().int().min(0) });

/**
 * Sharing from the reports page, beside the email. It takes the permission the
 * email takes for each kind and reaches the classes the page lists. `status`
 * says for each report whether parents have it, or why it cannot be sent, and
 * `send` answers for each report on its own.
 */
export async function handleStaffReports(
  request: Request,
  user: { id: string; email?: string | null },
  rawWsId: string,
  action: 'status' | 'send',
  rpcFactory: () => Promise<StaffRpc> = defaultRpc
) {
  if (!CONTACTS_EDUCATION_EXTRAS) return reply({ error: 'not_found' }, 404);
  const access = await staffPortalAccess(request, user, rawWsId);
  if (!access) return reply({ error: 'not_found' }, 404);
  const { can, emails, wsId } = access;
  if (!emails.report && !emails.daily) {
    return reply({ error: 'forbidden' }, 403);
  }
  if (new URL(request.url).search) {
    return reply({ error: 'invalid_request' }, 400);
  }
  const raw = await request.json().catch(() => undefined);
  const sending = action === 'send' ? sendBody.safeParse(raw) : null;
  const body = sending ?? statusBody.safeParse(raw);
  if (!body.success) return reply({ error: 'invalid_request' }, 400);
  const { items } = body.data;
  if (items.some(({ kind }) => !emails[kind])) {
    return reply({ error: 'forbidden' }, 403);
  }

  const base = { p_partner: STAFF_PARENT_PORTAL_PARTNER, p_ws_id: wsId };
  // A monthly report goes with the class records this person may see. Marks are
  // shared one by one in the parent portal.
  const records = {
    p_include_posts: can('view_user_groups_posts'),
    p_include_attendance: can('check_user_attendance'),
  };
  const groupIds = await access.groupIds();
  const rpc = await rpcFactory();
  const { data, error } = await rpc('staff_parent_portal_targets', {
    ...base,
    p_items: items.map(({ contactId, id: itemId, kind }) => ({
      kind,
      id: itemId,
      contactId,
    })),
    p_actor: user.id,
        p_group_ids: groupIds,
    ...records,
  });
  if (error) return fail(error);
  const parsed = targets.safeParse(data);
  if (!parsed.success) return fail(null);
  const found = parsed.data.items;
  if (!sending?.success) {
    const named = can('view_users_private_info');
    return reply({
      items: found.map((item) => ({
        ...item,
        childName: named ? item.childName : nameWithoutEmail(item.childName),
        families: item.families.map(
          ({ parentName, state, verificationId }) => ({
            verificationId,
            parentName: named ? parentName : null,
            state,
          })
        ),
      })),
    });
  }

  const seen = new Map(sending.data.items.map((item) => [keyOf(item), item]));
  const known = new Map(found.map((item) => [keyOf(item), item]));
  const families = new Map<string, typeof found>();
  for (const item of found) {
    if (item.reason || item.digest !== seen.get(keyOf(item))?.digest) continue;
    for (const { state, verificationId } of item.families) {
      if (state === 'sent' || state === 'seen') continue;
      families.set(verificationId, [
        ...(families.get(verificationId) ?? []),
        item,
      ]);
    }
  }
  const errors = new Map(
    await eachOf([...families], async ([verificationId, chosen]) => {
      const { data: published, error: refused } = await rpc(
        'staff_parent_portal_publish_with_details',
        {
          ...base,
          p_verification_id: verificationId,
          p_actor: user.id,
          p_items: chosen.map((item) => {
            const family = item.families.find(
              (one) => one.verificationId === verificationId
            );
            return {
              kind: item.kind,
              id: item.id,
              digest: family?.digest,
              expectedVersion: family?.expectedVersion ?? null,
              attachmentDigest: family?.attachmentDigest ?? undefined,
            };
          }),
          p_include_scores: false,
          ...records,
        }
      );
      const failed = refused || !answered.safeParse(published).success;
      return [verificationId, failed ? await refusal(refused) : null] as const;
    })
  );
  return reply({
    results: sending.data.items.map((item) => {
      const { contactId, id: itemId, kind } = item;
      const answer = { kind, id: itemId, contactId };
      const target = known.get(keyOf(item));
      if (!target) return { ...answer, sent: 0, error: 'not_found' };
      if (target.reason) return { ...answer, sent: 0, error: target.reason };
      if (target.digest !== item.digest) {
        return { ...answer, sent: 0, error: 'preview_stale' };
      }
      const outcomes = target.families.flatMap(({ verificationId }) =>
        errors.has(verificationId) &&
        families.get(verificationId)?.includes(target)
          ? [errors.get(verificationId) ?? null]
          : []
      );
      return {
        ...answer,
        sent: outcomes.filter((outcome) => outcome === null).length,
        error: outcomes.find((outcome) => outcome !== null) ?? null,
      };
    }),
  });
}
