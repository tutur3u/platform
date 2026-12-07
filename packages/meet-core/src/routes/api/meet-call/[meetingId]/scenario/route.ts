import { roomRoute } from '@tuturuuu/meet-core/features/call/server/room-service';
import { readScenarioCard } from '@tuturuuu/meet-core/features/call/server/scenario-card';
import { connection } from 'next/server';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  await connection();
  const { meetingId } = await params;
  return roomRoute(request, meetingId, (access) => readScenarioCard(access));
}
