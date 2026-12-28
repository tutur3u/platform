import type { NextRequest } from 'next/server';
import {
  getHiveServer,
  isHiveUuid,
  listHiveResearchSessions,
} from '@/lib/hive/labs-db';
import { labsJson, requireLabsAccess } from '@/lib/hive/labs-access';

type Params = {
  params: Promise<{
    serverId: string;
  }>;
};

export async function GET(request: NextRequest, { params }: Params) {
  const access = await requireLabsAccess(request);
  if (!access.ok) return access.response;

  const { serverId } = await params;
  if (!isHiveUuid(serverId)) {
    return labsJson({ error: 'Hive server not found' }, 404);
  }

  const server = await getHiveServer(serverId);
  if (!server || (!server.enabled && !access.access.isAdmin)) {
    return labsJson({ error: 'Hive server not found' }, 404);
  }

  const sessions = await listHiveResearchSessions({ serverId });
  return labsJson({
    activeSession:
      sessions.find((session) => session.status === 'running') ?? null,
    sessions,
  });
}
