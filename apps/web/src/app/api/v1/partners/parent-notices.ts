import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { takesPhones } from './parent-partner';
import { type ParentHandler, unavailable } from './parent-responses';

/**
 * What a guardian is told about, as private.read_partner_parent_notices
 * returns it. Strict on purpose: a column added in SQL never reaches a family
 * before it is reviewed here.
 */
const common = {
  id: z.uuid(),
  createdAt: z.iso.datetime({ offset: true }),
  read: z.boolean(),
};
const text = z.string().nullable();
const notices = z.strictObject({
  notices: z
    .array(
      z.discriminatedUnion('kind', [
        z.strictObject({
          ...common,
          kind: z.enum(['report', 'daily', 'homework', 'grade', 'invoice']),
          /** True when every item was already shared and has been corrected. */
          updated: z.boolean(),
          childId: z.uuid(),
          childName: text,
          count: z.number().int().min(1),
          /** Null when the notice covers several items. */
          itemId: z.uuid().nullable(),
          title: text,
          amount: text,
          currency: text,
        }),
        z.strictObject({
          ...common,
          kind: z.literal('announcement'),
          title: z.string().min(1),
          body: z.string().min(1),
          /** Has formatted text, images or videos to read in full. */
          rich: z.literal(true).optional(),
        }),
      ])
    )
    .max(50),
});

const readBody = z.strictObject({
  ids: z
    .array(z.uuid().transform((id) => id.toLowerCase()))
    .min(1)
    .max(50),
});
const token = z
  .string()
  .min(20)
  .max(1024)
  .regex(/^[A-Za-z0-9_:.-]+$/u);
const deviceBody = z.strictObject({
  token,
  platform: z.enum(['ios', 'android']),
  language: z.enum(['en', 'vi']),
});
const removeBody = z.strictObject({ token });

const MAX_BODY = 4_096;

async function bodyOf<T>(request: NextRequest, schema: z.ZodType<T>) {
  const raw = await request.text();
  if (raw.length > MAX_BODY) return null;
  try {
    return schema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function call(fn: string, args: Record<string, unknown>) {
  const db = await createAdminClient({ noCookie: true });
  // The generated database types do not list these functions yet.
  const scoped = db.schema('private') as unknown as {
    rpc: (
      fn: string,
      args: Record<string, unknown>
    ) => PromiseLike<{ data: unknown; error: unknown }>;
  };
  return scoped.rpc(fn, args);
}

const invalid = () =>
  NextResponse.json({ error: 'invalid_request' }, { status: 400 });
const done = () => NextResponse.json({ ok: true });
const notRegistered = () =>
  NextResponse.json({ error: 'not_found' }, { status: 404 });

export const listNotices: ParentHandler = async (
  _request,
  { id: parentId, partner }
) => {
  const { data, error } = await call('read_partner_parent_notices', {
    p_partner: partner,
    p_parent_id: parentId,
  });
  return error ? unavailable() : NextResponse.json(notices.parse(data));
};

export const markNoticesRead: ParentHandler = async (
  request,
  { id: parentId, partner }
) => {
  const body = await bodyOf(request, readBody);
  if (!body) return invalid();
  const { error } = await call('mark_partner_parent_notices_read', {
    p_partner: partner,
    p_parent_id: parentId,
    p_ids: body.ids,
  });
  return error ? unavailable() : done();
};

export const saveDevice: ParentHandler = async (
  request,
  { id: parentId, partner }
) => {
  const body = await bodyOf(request, deviceBody);
  if (!body) return invalid();
  if (!takesPhones(partner)) return notRegistered();
  const { data, error } = await call('save_partner_parent_device', {
    p_partner: partner,
    p_parent_id: parentId,
    p_token: body.token,
    p_platform: body.platform,
    p_language: body.language,
  });
  if (error) return unavailable();
  // An account with no linked child has nothing to be told about.
  return data === true ? done() : notRegistered();
};

export const removeDevice: ParentHandler = async (
  request,
  { id: parentId, partner }
) => {
  const body = await bodyOf(request, removeBody);
  if (!body) return invalid();
  const { error } = await call('remove_partner_parent_device', {
    p_partner: partner,
    p_parent_id: parentId,
    p_token: body.token,
  });
  return error ? unavailable() : done();
};
