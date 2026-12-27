import {
  createHiveMindSimulation,
  getHiveSnapshot,
  getMyHiveAccessRequestStatus,
  listHiveResearchSessions,
  listHiveServers,
  requestHiveAccess,
} from '@tuturuuu/internal-api/hive';
import { listMindBoards } from '@tuturuuu/internal-api/mind';
import type { LabsNpcAgent } from '../components/labs/LabsNpcRosterPanel.tsx';
import type { ResearchSession } from '../components/labs/surface-copy.ts';
import type { WorldsDataSource } from './worlds-data.ts';
import { WorldsDataRequestError } from './worlds-data-errors.ts';

type PlatformNpc = Awaited<ReturnType<typeof getHiveSnapshot>>['npcs'][number];
type PlatformSession = Awaited<
  ReturnType<typeof listHiveResearchSessions>
>['sessions'][number];

export const labsImportWorkspaceId = 'personal';

function resolveMindWorkspaceId(mindWs?: string | null): string {
  return mindWs && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(mindWs)
    ? mindWs
    : labsImportWorkspaceId;
}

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
 * Labs reads Hive servers, NPCs, research sessions and access requests
 * through `@tuturuuu/internal-api/hive`. Server detail loads only for the
 * selected server; the simulation budget and economy summary stay empty
 * because the Hive API reports neither tick usage nor circulating supply.
 */
export const labsWorldsData = {
  async getLabsWorkspace(serverId, mindWs) {
    const [{ servers }, { boards }] = await Promise.all([
      listHiveServers(),
      // Boards only feed the import picker; losing them must not hide Labs.
      listMindBoards({ workspaceId: resolveMindWorkspaceId(mindWs) }).catch(
        () => ({ boards: [] })
      ),
    ]);
    const selected = servers.find((server) => server.id === serverId);
    const detail = selected
      ? await loadServerDetail(selected.id)
      : { agents: [], sessions: [] };
    return {
      servers: servers.map(({ id, name }) => ({ id, name })),
      budget: null,
      economy: null,
      importableBoards: boards.map(({ id, title }) => ({ id, title })),
      ...detail,
    };
  },
  async importMindBoard(serverId, boardId, mindWs) {
    if (!serverId) throw new WorldsDataRequestError(400);
    await createHiveMindSimulation(serverId, {
      boardId,
      workspaceId: resolveMindWorkspaceId(mindWs),
    });
  },
  async getLabsAccess() {
    const access = await getMyHiveAccessRequestStatus();
    return access.hasAccess ? 'approved' : access.status;
  },
  async requestLabsAccess(note) {
    await requestHiveAccess({ note: note.trim() || null });
  },
} satisfies Pick<
  WorldsDataSource,
  'getLabsWorkspace' | 'importMindBoard' | 'getLabsAccess' | 'requestLabsAccess'
>;
