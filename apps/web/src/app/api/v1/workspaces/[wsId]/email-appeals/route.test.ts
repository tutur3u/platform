import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  requireAppealAdmin: vi.fn(),
  refreshAppealInventory: vi.fn(),
  refreshAppealRecipient: vi.fn(),
  listAppeals: vi.fn(),
  requestAppeal: vi.fn(),
}));

vi.mock('@/lib/email-appeals/http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/email-appeals/http')>()),
  requireAppealAdmin: state.requireAppealAdmin,
}));
vi.mock('@/lib/email-appeals/inventory', () => ({
  refreshAppealInventory: state.refreshAppealInventory,
  refreshAppealRecipient: state.refreshAppealRecipient,
}));
vi.mock('@/lib/email-appeals/store', () => ({
  createAppealStore: vi.fn(),
  listAppeals: state.listAppeals,
}));
vi.mock('@/lib/email-appeals/service', () => ({
  requestAppeal: state.requestAppeal,
}));

import { GET, POST } from './route';

const wsId = '11111111-1111-4111-8111-111111111111';
const read = (headers: Record<string, string> = {}) =>
  GET(
    new Request(
      `https://tuturuuu.com/api/v1/workspaces/${wsId}/email-appeals`,
      {
        headers,
      }
    ),
    { params: Promise.resolve({ wsId }) }
  );

describe('workspace appeal list route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.requireAppealAdmin.mockResolvedValue({
      ok: true,
      wsId,
      actorId: '22222222-2222-4222-8222-222222222222',
    });
    state.refreshAppealInventory.mockResolvedValue({ status: 'ok' });
    state.listAppeals.mockResolvedValue({ items: [] });
  });

  it.each<Record<string, string>>([{}, { 'sec-fetch-site': 'cross-site' }])(
    'does not reserve provider inventory for a cross-site read %o',
    async (headers) => {
      const response = await read(headers);
      expect(response.status).toBe(403);
      expect(state.requireAppealAdmin).not.toHaveBeenCalled();
      expect(state.refreshAppealInventory).not.toHaveBeenCalled();
    }
  );

  it('lists appeals and refreshes inventory for a same-origin read', async () => {
    const response = await read({ 'sec-fetch-site': 'same-origin' });
    expect(response.status).toBe(200);
    expect(state.refreshAppealInventory).toHaveBeenCalledTimes(1);
  });
});

describe('workspace appeal request route', () => {
  const create = () =>
    POST(
      new Request(
        `https://tuturuuu.com/api/v1/workspaces/${wsId}/email-appeals`,
        {
          method: 'POST',
          headers: { origin: 'https://tuturuuu.com' },
          body: JSON.stringify({
            email: 'blocked@example.com',
            reason: 'The mailbox has been repaired.',
          }),
        }
      ),
      { params: Promise.resolve({ wsId }) }
    );

  beforeEach(() => {
    vi.clearAllMocks();
    state.requireAppealAdmin.mockResolvedValue({
      ok: true,
      wsId,
      actorId: '22222222-2222-4222-8222-222222222222',
    });
    state.requestAppeal.mockResolvedValue({ status: 'waiting_recipient' });
  });

  it('creates no appeal when the address was not observed', async () => {
    state.refreshAppealRecipient.mockResolvedValue('unavailable');
    const response = await create();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'transport_unavailable' });
    expect(state.requestAppeal).not.toHaveBeenCalled();
  });

  it('creates the appeal after observing the requested address', async () => {
    state.refreshAppealRecipient.mockResolvedValue('checked');
    expect((await create()).status).toBe(200);
    expect(state.refreshAppealRecipient).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'blocked@example.com' })
    );
    expect(state.refreshAppealInventory).not.toHaveBeenCalled();
    expect(state.requestAppeal).toHaveBeenCalledTimes(1);
  });
});
