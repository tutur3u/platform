import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  handleWalletsGET: vi.fn(),
}));

vi.mock('../route', () => ({
  GET: (...args: Parameters<typeof mocks.handleWalletsGET>) =>
    mocks.handleWalletsGET(...args),
}));

describe('wallets infinite route', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.handleWalletsGET.mockResolvedValue(
      NextResponse.json([
        { id: 'cash', name: 'Cash' },
        { id: 'bank-main', name: 'Main Bank' },
        { id: 'bank-backup', name: 'Backup Bank' },
      ])
    );
  });

  it('returns paged wallet data with hasMore and nextOffset', async () => {
    const { GET } = await import('./route.js');
    const response = await GET(
      new Request(
        'http://localhost/api/workspaces/ws-1/wallets/infinite?limit=2&offset=0'
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    await expect(response.json()).resolves.toEqual({
      data: [
        { id: 'cash', name: 'Cash' },
        { id: 'bank-main', name: 'Main Bank' },
      ],
      hasMore: true,
      nextOffset: 2,
      totalCount: 3,
    });
  });

  it('searches wallet names before slicing the current page', async () => {
    const { GET } = await import('./route.js');
    const response = await GET(
      new Request(
        'http://localhost/api/workspaces/ws-1/wallets/infinite?limit=1&offset=1&q=bank'
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    await expect(response.json()).resolves.toEqual({
      data: [{ id: 'bank-backup', name: 'Backup Bank' }],
      hasMore: false,
      nextOffset: null,
      totalCount: 2,
    });
  });

  it('passes through legacy wallet-list failures', async () => {
    mocks.handleWalletsGET.mockResolvedValue(
      NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    );

    const { GET } = await import('./route.js');
    const response = await GET(
      new Request('http://localhost/api/workspaces/ws-1/wallets/infinite'),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: 'Forbidden' });
  });
  it('filters archived wallets only when asked', async () => {
    mocks.handleWalletsGET.mockImplementation(async () =>
      NextResponse.json([
        { id: 'cash', name: 'Cash', archived_at: null },
        {
          id: 'old-card',
          name: 'Old Card',
          archived_at: '2026-12-01T00:00:00.000Z',
        },
        { id: 'bank', name: 'Bank' },
      ])
    );
    const { GET } = await import('./route.js');
    const list = async (query: string) => {
      const response = await GET(
        new Request(
          `http://localhost/api/workspaces/ws-1/wallets/infinite${query}`
        ),
        { params: Promise.resolve({ wsId: 'ws-1' }) }
      );
      const body = (await response.json()) as {
        data: Array<{ id: string }>;
        totalCount: number;
      };
      return body.data.map((wallet) => wallet.id);
    };

    await expect(list('?archived=false')).resolves.toEqual(['cash', 'bank']);
    await expect(list('?archived=true')).resolves.toEqual(['old-card']);
    await expect(list('')).resolves.toEqual(['cash', 'old-card', 'bank']);
    await expect(list('?archived=true&q=bank')).resolves.toEqual([]);
  });
});
