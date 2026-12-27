import { resolveHiveRequestUser } from '@tuturuuu/auth/hive-access';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  getHiveAccessRequestByUserId,
  getHiveMemberByUserId,
  mapHiveAccessRequest,
  mapHiveMember,
  upsertHiveAccessRequest,
} from '@/lib/hive/labs-db';

const hiveAccessRequestSchema = z.object({
  note: z.string().trim().max(1000).nullable().optional(),
});

export async function GET(request: NextRequest) {
  const resolved = await resolveHiveRequestUser(request);

  if (resolved.error || !resolved.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const [member, accessRequest] = await Promise.all([
    getHiveMemberByUserId(resolved.user.id),
    getHiveAccessRequestByUserId(resolved.user.id),
  ]);
  const hasAccess = member?.enabled === true;

  return NextResponse.json({
    hasAccess,
    member: member ? mapHiveMember(member) : null,
    request: accessRequest ? mapHiveAccessRequest(accessRequest) : null,
    status: hasAccess ? 'approved' : (accessRequest?.status ?? 'none'),
  });
}

export async function POST(request: NextRequest) {
  const resolved = await resolveHiveRequestUser(request);

  if (resolved.error || !resolved.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = hiveAccessRequestSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid Hive access request payload' },
      { status: 400 }
    );
  }

  const member = await getHiveMemberByUserId(resolved.user.id);

  if (member?.enabled) {
    return NextResponse.json({
      hasAccess: true,
      member: mapHiveMember(member),
      request: null,
      status: 'approved',
    });
  }

  const accessRequest = await upsertHiveAccessRequest({
    email: resolved.user.email ?? null,
    note: parsed.data.note ?? null,
    userId: resolved.user.id,
  });

  if (!accessRequest) {
    return NextResponse.json(
      { error: 'Failed to request Hive access' },
      { status: 500 }
    );
  }

  return NextResponse.json({
    hasAccess: false,
    member: null,
    request: mapHiveAccessRequest(accessRequest),
    status: accessRequest.status,
  });
}
