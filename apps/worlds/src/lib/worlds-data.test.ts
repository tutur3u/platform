import { edufestHall } from '@tuturuuu/worlds/edufest-hall';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  platformWorldsData,
  provideWorldsData,
  unavailableWorldsData,
  WorldsDataRequestError,
  WorldsDataUnavailableError,
  worldsData,
} from './worlds-data.ts';

const mind = vi.hoisted(() => ({
  applyMindAiPatch: vi.fn(),
  createMindBoard: vi.fn(),
  getMindBoardGraphSnapshot: vi.fn(),
  listMindAiPatches: vi.fn(),
  listMindBoards: vi.fn(),
}));
const hive = vi.hoisted(() => ({
  createHiveMindSimulation: vi.fn(),
  getHiveSnapshot: vi.fn(),
  getMyHiveAccessRequestStatus: vi.fn(),
  listHiveResearchSessions: vi.fn(),
  listHiveServers: vi.fn(),
  requestHiveAccess: vi.fn(),
}));
const worlds = vi.hoisted(() => ({
  generateWorkspaceWorldDraft: vi.fn(),
  getWorkspaceWorldDraft: vi.fn(),
  saveWorkspaceWorldDraft: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/mind', () => mind);
vi.mock('@tuturuuu/internal-api/hive', () => hive);
vi.mock('@tuturuuu/internal-api/worlds', () => worlds);

const data = platformWorldsData;

const board = {
  id: 'b1',
  title: 'Roadmap',
  description: null,
  updatedAt: '2026-11-01T00:00:00Z',
  nodeCount: 3,
  edgeCount: 2,
  tagCount: 1,
  wsId: 'ws-1',
  status: 'active',
};
const draft = { revision: 4, world: edufestHall };

beforeEach(() => {
  for (const fn of [mind, hive, worlds].flatMap(Object.values)) fn.mockReset();
});

describe('Mind adapter', () => {
  it('lists boards for the workspace without platform-only fields', async () => {
    mind.listMindBoards.mockResolvedValue({ boards: [board] });
    await expect(data.listMindBoards('ws-1')).resolves.toEqual([
      {
        id: 'b1',
        title: 'Roadmap',
        description: null,
        updatedAt: '2026-11-01T00:00:00Z',
        nodeCount: 3,
        edgeCount: 2,
      },
    ]);
    expect(mind.listMindBoards).toHaveBeenCalledWith({ workspaceId: 'ws-1' });
  });

  it('creates a board with trimmed input and a null empty description', async () => {
    mind.createMindBoard.mockResolvedValue({ board });
    await data.createMindBoard('ws-1', { title: ' Plan ', description: '  ' });
    expect(mind.createMindBoard).toHaveBeenCalledWith(
      { title: 'Plan', description: null },
      { workspaceId: 'ws-1' }
    );
  });

  it('combines the graph snapshot with mapped AI patch proposals', async () => {
    mind.getMindBoardGraphSnapshot.mockResolvedValue({ board, nodes: [] });
    mind.listMindAiPatches.mockResolvedValue({
      patches: [
        {
          id: 'p1',
          status: 'draft',
          summary: '',
          patch: {
            summary: 'Add goals',
            operations: [
              { kind: 'create_node' },
              { kind: 'create_edge' },
              { kind: 'delete_node' },
              { kind: 'update_node' },
            ],
          },
        },
        { id: 'p2', status: 'rejected', summary: 'Old', patch: undefined },
      ],
    });
    await expect(data.getMindBoard('ws-1', 'b1')).resolves.toEqual({
      board: { id: 'b1', title: 'Roadmap' },
      patches: [
        {
          id: 'p1',
          summary: 'Add goals',
          additions: 2,
          removals: 1,
          state: 'pending',
        },
        {
          id: 'p2',
          summary: 'Old',
          additions: 0,
          removals: 0,
          state: 'discarded',
        },
      ],
    });
    expect(mind.getMindBoardGraphSnapshot).toHaveBeenCalledWith('ws-1', 'b1');
    expect(mind.listMindAiPatches).toHaveBeenCalledWith('ws-1', 'b1');
  });

  it('applies patches and rejects actions the Web API does not expose', async () => {
    mind.applyMindAiPatch.mockResolvedValue({ patch: {} });
    await data.applyMindPatch('ws-1', 'p1');
    expect(mind.applyMindAiPatch).toHaveBeenCalledWith('ws-1', 'p1');
    await expect(
      data.proposeMindPatch('ws-1', 'b1', 'x')
    ).rejects.toBeInstanceOf(WorldsDataUnavailableError);
    await expect(data.discardMindPatch('ws-1', 'p1')).rejects.toBeInstanceOf(
      WorldsDataUnavailableError
    );
  });
});

describe('Labs adapter', () => {
  beforeEach(() => {
    hive.listHiveServers.mockResolvedValue({
      isAdmin: false,
      servers: [{ id: 's1', name: 'Alpha', slug: 'alpha', enabled: true }],
    });
    mind.listMindBoards.mockResolvedValue({ boards: [board] });
  });

  it('loads servers and personal Mind boards without a selected server', async () => {
    await expect(data.getLabsWorkspace(null)).resolves.toEqual({
      servers: [{ id: 's1', name: 'Alpha' }],
      budget: null,
      economy: null,
      agents: [],
      sessions: [],
      importableBoards: [{ id: 'b1', title: 'Roadmap' }],
    });
    expect(mind.listMindBoards).toHaveBeenCalledWith({
      workspaceId: 'personal',
    });
    expect(hive.getHiveSnapshot).not.toHaveBeenCalled();
  });

  it('loads NPCs and research sessions for a known selected server', async () => {
    hive.getHiveSnapshot.mockResolvedValue({
      npcs: [
        { id: 'n1', name: 'Ada', role: 'farmer', status: 'active' },
        { id: 'n2', name: 'Bo', role: 'trader', status: 'archived' },
        { id: 'n3', name: 'Cy', role: 'guard', status: 'sleeping' },
      ],
    });
    hive.listHiveResearchSessions.mockResolvedValue({
      sessions: [
        {
          id: 'r1',
          name: 'Run',
          description: 'Pilot',
          startedAt: '2026-11-02',
        },
      ],
    });
    const workspace = await data.getLabsWorkspace('s1');
    expect(workspace.agents.map((agent) => agent.status)).toEqual([
      'active',
      'retired',
      'idle',
    ]);
    expect(workspace.sessions).toEqual([
      { id: 'r1', name: 'Run', note: 'Pilot', startedAt: '2026-11-02' },
    ]);
    expect(hive.getHiveSnapshot).toHaveBeenCalledWith('s1');

    await data.getLabsWorkspace('unknown');
    expect(hive.getHiveSnapshot).toHaveBeenCalledTimes(1);
  });

  it('imports a board into the selected server only', async () => {
    await expect(data.importMindBoard(null, 'b1')).rejects.toMatchObject({
      status: 400,
    });
    hive.createHiveMindSimulation.mockResolvedValue({});
    await data.importMindBoard('s1', 'b1');
    expect(hive.createHiveMindSimulation).toHaveBeenCalledWith('s1', {
      boardId: 'b1',
      workspaceId: 'personal',
    });
  });

  it.each([
    ['../evil', 'personal'],
    ['%2e%2e', 'personal'],
    [' ', 'personal'],
    ['workspace\n', 'personal'],
    ['team_workspace-1', 'team_workspace-1'],
    [
      '443beda5-06cd-4cc5-ab03-fa865f371c41',
      '443beda5-06cd-4cc5-ab03-fa865f371c41',
    ],
  ])(
    'uses the resolved Mind workspace for listing and importing (%j)',
    async (mindWs, workspaceId) => {
      await data.getLabsWorkspace(null, mindWs);
      expect(mind.listMindBoards).toHaveBeenCalledExactlyOnceWith({
        workspaceId,
      });

      await data.importMindBoard('s1', 'b1', mindWs);
      expect(hive.createHiveMindSimulation).toHaveBeenCalledExactlyOnceWith(
        's1',
        {
          boardId: 'b1',
          workspaceId,
        }
      );
    }
  );

  it('reports access status and submits trimmed notes', async () => {
    hive.getMyHiveAccessRequestStatus.mockResolvedValueOnce({
      hasAccess: true,
      status: 'none',
    });
    await expect(data.getLabsAccess()).resolves.toBe('approved');
    hive.getMyHiveAccessRequestStatus.mockResolvedValueOnce({
      hasAccess: false,
      status: 'pending',
    });
    await expect(data.getLabsAccess()).resolves.toBe('pending');
    await data.requestLabsAccess('   ');
    expect(hive.requestHiveAccess).toHaveBeenCalledWith({ note: null });
  });
});

describe('Studio adapter', () => {
  it('loads the draft and fails closed with only the status', async () => {
    worlds.getWorkspaceWorldDraft.mockResolvedValueOnce({
      status: 'ok',
      draft,
    });
    await expect(data.getStudioWorkspace('ws-1')).resolves.toEqual({
      draft,
      canEdit: true,
    });
    worlds.getWorkspaceWorldDraft.mockResolvedValueOnce({
      status: 'forbidden',
    });
    const error = await data.getStudioWorkspace('ws-1').catch((e) => e);
    expect(error).toBeInstanceOf(WorldsDataRequestError);
    expect(error.status).toBe(403);
  });

  it('saves geometry only and returns the platform save result', async () => {
    worlds.saveWorkspaceWorldDraft.mockResolvedValue({
      status: 'stale',
      draft,
    });
    const object = edufestHall.objects[0];
    if (!object) throw new Error('fixture has no objects');
    const result = await data.saveStudioDraft({
      wsId: 'ws-1',
      revision: 4,
      objects: [{ ...object, assetId: 'asset-1' }],
    });
    expect(result).toEqual({ status: 'stale', draft });
    const { id, x, z, width, depth, elevation, heading } = object;
    expect(worlds.saveWorkspaceWorldDraft).toHaveBeenCalledWith('ws-1', {
      revision: 4,
      geometry: [{ id, x, z, width, depth, elevation, heading }],
    });
  });

  it('generates with a stable scope id and an encoded attachment', async () => {
    worlds.generateWorkspaceWorldDraft
      .mockResolvedValueOnce({ status: 'ok', draft: edufestHall })
      .mockResolvedValueOnce({ status: 'credits-unavailable' })
      .mockResolvedValueOnce({ status: 'invalid' })
      .mockResolvedValueOnce({ status: 'invalid-output' })
      .mockResolvedValueOnce({ status: 'rate-limited' });
    const file = new File(['# Hall'], 'notes.md', { type: '' });
    await expect(
      data.generateStudioDraft('ws-1', {
        instruction: 'Add booths',
        attachment: { file, kind: 'file' },
      })
    ).resolves.toEqual({ status: 'preview', draft: edufestHall });
    const request = { instruction: 'Again', attachment: null };
    await expect(data.generateStudioDraft('ws-1', request)).resolves.toEqual({
      status: 'insufficient-credits',
    });
    await expect(data.generateStudioDraft('ws-1', request)).resolves.toEqual({
      status: 'failed',
      reason: 'invalid',
    });
    await expect(data.generateStudioDraft('ws-1', request)).resolves.toEqual({
      status: 'failed',
      reason: 'invalid-output',
    });
    await expect(data.generateStudioDraft('ws-1', request)).resolves.toEqual({
      status: 'failed',
      reason: 'unavailable',
    });

    const [first, second] = worlds.generateWorkspaceWorldDraft.mock.calls;
    expect(first?.[1]).toMatchObject({
      instruction: 'Add booths',
      attachment: { mediaType: 'text/markdown', data: btoa('# Hall') },
    });
    expect(second?.[1]).not.toHaveProperty('attachment');
    expect(first?.[1].worldId).toMatch(/^[0-9a-f-]{36}$/);
    expect(second?.[1].worldId).toBe(first?.[1].worldId);
    expect(second?.[1].requestId).not.toBe(first?.[1].requestId);
  });
});

describe('platform data source', () => {
  it('strips server messages from rejected requests', async () => {
    mind.listMindBoards.mockRejectedValueOnce(
      Object.assign(new Error('relation "mind_boards" leaked'), { status: 500 })
    );
    const error = await data.listMindBoards('ws-1').catch((e) => e);
    expect(error).toBeInstanceOf(WorldsDataRequestError);
    expect(error.status).toBe(500);
    expect(error.message).not.toContain('mind_boards');

    hive.getMyHiveAccessRequestStatus.mockRejectedValueOnce(new TypeError('x'));
    await expect(data.getLabsAccess()).rejects.toMatchObject({ status: null });
  });
});

describe('data source registry', () => {
  afterEach(() => provideWorldsData(unavailableWorldsData)());

  it('defaults to the unavailable source and restores it after injection', async () => {
    expect(worldsData()).toBe(unavailableWorldsData);
    const restore = provideWorldsData(data);
    expect(worldsData()).toBe(data);
    restore();
    await expect(worldsData().getLabsAccess()).rejects.toBeInstanceOf(
      WorldsDataUnavailableError
    );
  });
});
