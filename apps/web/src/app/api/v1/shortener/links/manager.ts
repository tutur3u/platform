import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import type { Database } from '@tuturuuu/types';
import { MAX_COLOR_LENGTH, ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { nanoid } from 'nanoid';
import { connection, NextResponse } from 'next/server';
import { z } from 'zod';

const fields = 'id,slug,link,domain,created_at,expires_at';
const input = z.strictObject({
  url: z
    .string()
    .trim()
    .max(4096)
    .pipe(z.url({ protocol: /^https?$/ })),
  customSlug: z
    .string()
    .max(MAX_COLOR_LENGTH)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
});
const pageSize = 50;

function json(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

function failure(error: string, status: number) {
  return json({ error }, status);
}

type ManagerOperation = (
  db: Awaited<ReturnType<typeof createAdminClient<Database>>>,
  actorId: string
) => Promise<Response>;

async function withManager(request: Request, operation: ManagerOperation) {
  await connection();
  try {
    const session = await createClient(request);
    const { user, authError } = await resolveAuthenticatedSessionUser(session);
    if (authError || !user?.id) return failure('unauthenticated', 401);
    if (!isVerifiedTuturuuuStaffSession(user)) return failure('forbidden', 403);
    if (
      request.method !== 'GET' &&
      request.method !== 'HEAD' &&
      request.headers.get('origin') !== new URL(request.url).origin
    ) {
      return failure('forbidden', 403);
    }
    const membership = await verifyWorkspaceMembershipType({
      wsId: ROOT_WORKSPACE_ID,
      userId: user.id,
      supabase: session,
    });
    if (membership.error === 'membership_lookup_failed')
      return failure('unavailable', 500);
    if (!membership.ok) return failure('forbidden', 403);
    const db = await createAdminClient({
      noCookie: true,
      auditActorId: user.id,
    });
    return await operation(db, user.id);
  } catch {
    console.error('Shortener manager operation failed');
    return failure('unavailable', 500);
  }
}

export function listLinks(request: Request) {
  return withManager(request, async (db, actorId) => {
    const after = new URL(request.url).searchParams.get('after');
    const cursor = z.uuid().nullable().safeParse(after);
    if (!cursor.success) return failure('invalid_input', 400);

    let query = db
      .from('shortened_links')
      .select(fields)
      .eq('ws_id', ROOT_WORKSPACE_ID)
      .eq('creator_id', actorId)
      .is('meet_meeting_id', null)
      .order('id')
      .limit(pageSize + 1);
    if (cursor.data) query = query.gt('id', cursor.data);
    const { data, error } = await query;
    if (error) return failure('unavailable', 500);
    const links = data.slice(0, pageSize);
    return json({
      links,
      nextCursor: data.length > pageSize ? (links.at(-1)?.id ?? null) : null,
    });
  });
}

export function createLink(request: Request) {
  return withManager(request, async (db, actorId) => {
    const parsed = input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return failure('invalid_input', 400);
    const { url, customSlug } = parsed.data;
    const destination = new URL(url);
    if (destination.username || destination.password)
      return failure('invalid_input', 400);
    for (let attempt = 0; attempt < 10; attempt++) {
      const { data, error } = await db
        .from('shortened_links')
        .insert({
          link: url,
          domain: destination.hostname,
          slug: customSlug ?? nanoid(6),
          ws_id: ROOT_WORKSPACE_ID,
          creator_id: actorId,
        })
        .select(fields)
        .single();
      if (!error) return json(data, 201);
      if (error.code !== '23505') return failure('unavailable', 500);
      if (customSlug) return failure('slug_taken', 409);
    }
    return failure('unavailable', 500);
  });
}

export function deleteLink(
  request: Request,
  params: Promise<{ linkId: string }>
) {
  return withManager(request, async (db, actorId) => {
    const id = z.uuid().safeParse((await params).linkId);
    if (!id.success) return failure('invalid_input', 400);
    const { data, error } = await db
      .from('shortened_links')
      .delete()
      .eq('id', id.data)
      .eq('ws_id', ROOT_WORKSPACE_ID)
      .eq('creator_id', actorId)
      .is('meet_meeting_id', null)
      .select('id')
      .maybeSingle();
    if (error) return failure('unavailable', 500);
    if (!data) return failure('not_found', 404);
    return new Response(null, {
      status: 204,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  });
}
