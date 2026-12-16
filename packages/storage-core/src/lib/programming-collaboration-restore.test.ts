import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playgroundCollaborationTicket } from './programming-collaboration';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  metadata: vi.fn(),
  read: vi.fn(),
  restore: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/realtime/collaboration', () => ({
  collaborationTicketSchema: { parse: (value: unknown) => value },
}));
vi.mock('@tuturuuu/realtime/core/opaque-ids', () => ({
  collaborationOwnerBinding: () => 'owner-binding',
  collaborationPresenceId: () => 'presence',
}));
vi.mock('@tuturuuu/realtime/core/token', () => ({
  signRealtimePayload: () => 'signed',
}));
vi.mock('@tuturuuu/utils/account-benefits-server', () => ({
  accountPrivateRpc: mocks.rpc,
  AccountServiceError: class extends Error {
    constructor(readonly status: number) {
      super('Rejected');
    }
  },
}));
vi.mock('./playground-service', () => ({
  getPlayground: mocks.read,
  getPlaygroundMetadata: mocks.metadata,
  getPlaygroundRun: vi.fn(),
  restorePlayground: mocks.restore,
  savePlayground: vi.fn(),
}));

const archivedAt = '2026-12-01T00:00:00Z';

describe('playgroundCollaborationTicket', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('MEET_REALTIME_TOKEN_SECRET', 'fixture-secret');
    // The room is already seeded, so no seed read runs.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ ready: true }))
    );
    mocks.metadata.mockResolvedValue({ id: 'project', archivedAt });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('restores an archived playground when its owner opens it', async () => {
    mocks.rpc.mockResolvedValue({ ownerId: 'owner', role: 'owner' });
    const ticket = await playgroundCollaborationTicket(
      'owner',
      'project',
      'Owner'
    );
    expect(mocks.restore).toHaveBeenCalledWith('owner', 'project');
    expect(ticket.project.archivedAt).toBeNull();
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it.each(['editor', 'viewer'] as const)(
    'leaves the owner list alone when a %s opens it',
    async (role) => {
      mocks.rpc.mockResolvedValue({ ownerId: 'owner', role });
      const ticket = await playgroundCollaborationTicket(
        'guest',
        'project',
        'Guest'
      );
      expect(mocks.restore).not.toHaveBeenCalled();
      expect(ticket.project.archivedAt).toBe(archivedAt);
    }
  );

  it('opens an active playground without restoring it', async () => {
    mocks.rpc.mockResolvedValue({ ownerId: 'owner', role: 'owner' });
    mocks.metadata.mockResolvedValue({ id: 'project', archivedAt: null });
    await playgroundCollaborationTicket('owner', 'project', 'Owner');
    expect(mocks.restore).not.toHaveBeenCalled();
  });
});
