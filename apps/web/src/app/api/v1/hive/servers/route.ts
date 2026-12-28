import type { NextRequest } from 'next/server';
import { listHiveServers, mapHiveServer } from '@/lib/hive/labs-db';
import { labsJson, requireLabsAccess } from '@/lib/hive/labs-access';

export async function GET(request: NextRequest) {
  const result = await requireLabsAccess(request);
  if (!result.ok) return result.response;

  try {
    const servers = await listHiveServers(result.access.isAdmin);
    return labsJson({
      isAdmin: result.access.isAdmin,
      servers: servers.map(mapHiveServer),
    });
  } catch {
    return labsJson({ error: 'Failed to list Hive servers' }, 500);
  }
}
