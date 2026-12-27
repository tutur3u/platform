import { requireHiveAccess } from '@tuturuuu/auth/hive-access';
import { type NextRequest, NextResponse } from 'next/server';
import {
  getHiveSnapshot,
  isHiveUuid,
  mapHiveEvent,
  mapHiveNpc,
  mapHiveServer,
  toBase64,
} from '@/lib/hive/labs-db';

type Params = {
  params: Promise<{
    serverId: string;
  }>;
};

export async function GET(request: NextRequest, { params }: Params) {
  const result = await requireHiveAccess(request);
  if (!result.ok) return result.response;

  const { serverId } = await params;
  if (!isHiveUuid(serverId)) {
    return NextResponse.json(
      { error: 'Hive server not found' },
      { status: 404 }
    );
  }

  const snapshot = await getHiveSnapshot(serverId);
  const { server, state, events, npcs } = snapshot;

  if (!server || (!server.enabled && !result.access.isAdmin)) {
    return NextResponse.json(
      { error: 'Hive server not found' },
      { status: 404 }
    );
  }

  return NextResponse.json({
    crdt: {
      state: toBase64(state?.crdt_state),
      stateVector: toBase64(state?.crdt_state_vector),
    },
    crops: snapshot.crops,
    economy: {
      inventories: snapshot.inventories,
      totalCurrency: Number(server.total_currency ?? 0),
      warehouses: snapshot.warehouses,
    },
    events: events.map(mapHiveEvent),
    npcs: npcs.map(mapHiveNpc),
    revision: Number(state?.revision ?? state?.op_seq ?? 0),
    server: mapHiveServer(server),
    world: state?.world_data ?? { blocks: [], objects: [] },
  });
}
