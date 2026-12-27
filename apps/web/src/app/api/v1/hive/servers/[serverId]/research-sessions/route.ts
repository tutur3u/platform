import { type NextRequest, NextResponse } from 'next/server';
import {
  getHiveServer,
  isHiveUuid,
  listHiveResearchSessions,
} from '@/lib/hive/labs-db';
import { requireLabsAccess } from '@/lib/hive/labs-access';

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
    return NextResponse.json(
      { error: 'Hive server not found' },
      { status: 404 }
    );
  }

  const server = await getHiveServer(serverId);
  if (!server || (!server.enabled && !access.access.isAdmin)) {
    return NextResponse.json(
      { error: 'Hive server not found' },
      { status: 404 }
    );
  }

  const sessions = await listHiveResearchSessions({ serverId });
  return NextResponse.json({
    activeSession:
      sessions.find((session) => session.status === 'running') ?? null,
    sessions,
  });
}
