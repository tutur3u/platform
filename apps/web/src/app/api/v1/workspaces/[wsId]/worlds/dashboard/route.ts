import { connection } from 'next/server';
import { worldsStaffAccess } from '@/lib/worlds/staff-access';

const headers = { 'Cache-Control': 'no-store' };

export async function GET(
  request: Request,
  { params }: { params: Promise<{ wsId: string }> }
) {
  await connection();
  const access = await worldsStaffAccess((await params).wsId, request);
  return access
    ? Response.json({ wsId: access.wsId }, { headers })
    : new Response(null, { status: 403, headers });
}
