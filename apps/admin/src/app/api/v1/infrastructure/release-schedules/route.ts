import { NextResponse } from 'next/server';
import { authorizeInfrastructureAdminRequest } from '@/lib/infrastructure-admin-access';
import { getReleaseSchedules } from '@/lib/release-schedules/schedules.server';

const HEADERS = { 'Cache-Control': 'private, no-store' };

// Read-only, for infrastructure viewers only. Section grants do not apply.
export async function GET() {
  const auth = await authorizeInfrastructureAdminRequest('view_infrastructure');
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json(await getReleaseSchedules(auth.user.id), {
      headers: HEADERS,
    });
  } catch (error) {
    console.error(
      'Failed to read release schedules:',
      error instanceof Error ? error.name : 'unknown'
    );
    return NextResponse.json(
      { message: 'Failed to read release schedules' },
      { status: 500, headers: HEADERS }
    );
  }
}
