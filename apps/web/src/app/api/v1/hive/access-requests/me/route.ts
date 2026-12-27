import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { resolveLabsAccess } from '@/lib/hive/labs-access';
import {
  getHiveAccessRequestByUserId,
  mapHiveAccessRequest,
  mapHiveMember,
  upsertHiveAccessRequest,
} from '@/lib/hive/labs-db';

const hiveAccessRequestSchema = z.object({
  note: z.string().trim().max(1000).nullable().optional(),
});

export async function GET(request: NextRequest) {
  const result = await resolveLabsAccess(request);
  if (!result.ok) return result.response;

  const { hasAccess, member, user } = result.access;
  const accessRequest = await getHiveAccessRequestByUserId(user.id);

  return NextResponse.json({
    hasAccess,
    member: member ? mapHiveMember(member) : null,
    request: accessRequest ? mapHiveAccessRequest(accessRequest) : null,
    status: hasAccess ? 'approved' : (accessRequest?.status ?? 'none'),
  });
}

export async function POST(request: NextRequest) {
  const result = await resolveLabsAccess(request);
  if (!result.ok) return result.response;

  const body = await request.json().catch(() => null);
  const parsed = hiveAccessRequestSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid Hive access request payload' },
      { status: 400 }
    );
  }

  const { hasAccess, member, user } = result.access;

  if (hasAccess) {
    return NextResponse.json({
      hasAccess: true,
      member: member ? mapHiveMember(member) : null,
      request: null,
      status: 'approved',
    });
  }

  const accessRequest = await upsertHiveAccessRequest({
    email: user.email ?? null,
    note: parsed.data.note ?? null,
    userId: user.id,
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
