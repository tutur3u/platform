import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  connection: vi.fn(),
}));

vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  connection: mocks.connection,
}));

import { DELETE, PUT } from './[slideId]/route';
import { GET, HEAD, POST } from './route';

const collectionParams = {
  params: Promise.resolve({ wsId: 'ws-1' }),
};

const itemParams = {
  params: Promise.resolve({ slideId: 'slide-1' }),
};

describe('workspace slides API routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connection.mockResolvedValue(undefined);
  });

  it('returns 501 for collection GET, HEAD, and POST and opts GET into request-time rendering', async () => {
    const getRes = await GET(
      new Request('https://example.test/api/v1/workspaces/ws-1/slides'),
      collectionParams
    );
    expect(mocks.connection).toHaveBeenCalledTimes(1);
    expect(getRes).toBeDefined();
    if (!getRes) throw new Error('expected GET response');
    expect(getRes.status).toBe(501);
    expect(await getRes.json()).toEqual({ message: 'Not implemented' });

    const headRes = await HEAD(
      new Request('https://example.test/api/v1/workspaces/ws-1/slides', {
        method: 'HEAD',
      }),
      collectionParams
    );
    expect(mocks.connection).toHaveBeenCalledTimes(2);
    expect(headRes).toBeDefined();
    if (!headRes) throw new Error('expected HEAD response');
    expect(headRes.status).toBe(501);
    expect(await headRes.text()).toBe('');

    const postRes = await POST(
      new Request('https://example.test/api/v1/workspaces/ws-1/slides', {
        method: 'POST',
        body: JSON.stringify({ name: 'Deck' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      collectionParams
    );
    expect(postRes.status).toBe(501);
    expect(await postRes.json()).toEqual({ message: 'Not implemented' });
  });

  it('returns 501 for item PUT and DELETE', async () => {
    const putRes = await PUT(
      new Request(
        'https://example.test/api/v1/workspaces/ws-1/slides/slide-1',
        {
          method: 'PUT',
          body: JSON.stringify({ name: 'Updated' }),
          headers: { 'Content-Type': 'application/json' },
        }
      ),
      itemParams
    );
    expect(putRes.status).toBe(501);
    expect(await putRes.json()).toEqual({ message: 'Not implemented' });

    const deleteRes = await DELETE(
      new Request(
        'https://example.test/api/v1/workspaces/ws-1/slides/slide-1',
        {
          method: 'DELETE',
        }
      ),
      itemParams
    );
    expect(deleteRes.status).toBe(501);
    expect(await deleteRes.json()).toEqual({ message: 'Not implemented' });
  });
});
