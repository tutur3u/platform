import { requireHiveAccess } from '@tuturuuu/auth/hive-access';
import { type NextRequest, NextResponse } from 'next/server';
import { listHiveServers, mapHiveServer } from '@/lib/hive/labs-db';

export async function GET(request: NextRequest) {
  const result = await requireHiveAccess(request);
  if (!result.ok) return result.response;

  try {
    const servers = await listHiveServers(result.access.isAdmin);
    return NextResponse.json({
      isAdmin: result.access.isAdmin,
      servers: servers.map(mapHiveServer),
    });
  } catch {
    return NextResponse.json(
      { error: 'Failed to list Hive servers' },
      { status: 500 }
    );
  }
}
