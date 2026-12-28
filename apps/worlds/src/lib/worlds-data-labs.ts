import {
  getHiveSnapshot,
  listHiveResearchSessions,
  listHiveServers,
} from '@tuturuuu/internal-api/hive';
import type { LabsNpcAgent } from '../components/labs/LabsNpcRosterPanel.tsx';
import type { ResearchSession } from '../components/labs/surface-copy.ts';
import type { WorldsDataSource } from './worlds-data.ts';
import { WorldsDataRequestError } from './worlds-data-errors.ts';

type PlatformNpc = Awaited<ReturnType<typeof getHiveSnapshot>>['npcs'][number];
type PlatformSession = Awaited<
  ReturnType<typeof listHiveResearchSessions>
>['sessions'][number];

export function toLabsAgent(npc: PlatformNpc): LabsNpcAgent {
  const status =
    npc.status === 'active' || npc.status === undefined
      ? 'active'
      : npc.status === 'retired' || npc.status === 'archived'
        ? 'retired'
        : 'idle';
  // Hive snapshots carry no NPC wallet balance, so agents report zero.
  return {
    id: npc.id,
    name: npc.name,
    role: npc.role,
    walletBalance: 0,
    status,
  };
}

export function toResearchSession(session: PlatformSession): ResearchSession {
  return {
    id: session.id,
    name: session.name,
    note: session.description,
    startedAt: session.startedAt,
  };
}

async function loadServerDetail(serverId: string) {
  const [snapshot, { sessions }] = await Promise.all([
    getHiveSnapshot(serverId),
    listHiveResearchSessions(serverId),
  ]);
  return {
    agents: snapshot.npcs.map(toLabsAgent),
    sessions: sessions.map(toResearchSession),
  };
}

/**
 * Labs reads Hive servers, NPCs, research sessions
 * through `@tuturuuu/internal-api/hive`. Server detail loads only for the
 * selected server; the simulation budget and economy summary stay empty
 * because the Hive API reports neither tick usage nor circulating supply.
 */
export const labsWorldsData = {
  async getLabsWorkspace(serverId) {
    const { isAdmin, servers } = await listHiveServers();
    if (isAdmin !== true) throw new WorldsDataRequestError(403);
    const selected = servers.find((server) => server.id === serverId);
    const detail = selected
      ? await loadServerDetail(selected.id)
      : { agents: [], sessions: [] };
    return {
      servers: servers.map(({ id, name }) => ({ id, name })),
      budget: null,
      economy: null,
      ...detail,
    };
  },
} satisfies Pick<WorldsDataSource, 'getLabsWorkspace'>;
