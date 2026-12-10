import {
  expectAssetsContract,
  expectPersistenceContract,
} from '@tuturuuu/whiteboard/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  toastError: vi.fn(),
  uploadToStorageUrl: vi.fn(),
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: mocks.toastError },
}));
vi.mock('@/lib/api-fetch', () => ({
  uploadToStorageUrl: mocks.uploadToStorageUrl,
}));
vi.mock('./image-upload', () => ({
  optimizeWhiteboardImageUpload: async (file: File) => file,
}));

const {
  createWorkspaceWhiteboardAssets,
  createWorkspaceWhiteboardPersistence,
} = await import('./workspace-adapters');

const board = { wsId: 'ws-1', boardId: 'board-1' };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

/** A fake of the whiteboards API: one stored row plus the image-url endpoints. */
function createApi() {
  let row: { snapshot: unknown; updated_at: string | null } = {
    snapshot: null,
    updated_at: '2026-01-01T00:00:00Z',
  };
  const files = new Map<string, string>();
  const calls: { url: string; init?: RequestInit }[] = [];

  const fetchImpl = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      const method = init?.method ?? 'GET';

      if (
        url.startsWith('/api/v1/workspaces/ws-1/whiteboards/board-1/image-url')
      ) {
        if (method === 'POST') {
          const { filename } = JSON.parse(String(init?.body));
          const path = `ws-1/board-1/${filename}`;
          files.set(path, `https://signed.test/${path}`);
          return json({ signedUrl: 'https://upload.test', token: 't', path });
        }
        const path = new URL(url, 'http://x').searchParams.get('path') ?? '';
        const signedUrl = files.get(path);
        return signedUrl ? json({ signedUrl }) : json({ error: 'nope' }, 404);
      }

      if (method === 'PATCH') {
        const body = JSON.parse(String(init?.body));
        if (body.expected_updated_at !== row.updated_at)
          return json({ error: 'Conflict' }, 409);
        row = {
          snapshot: body.snapshot,
          updated_at: new Date(Date.parse(row.updated_at!) + 1).toISOString(),
        };
        return json({ whiteboard: row });
      }

      return json({ whiteboard: row });
    }
  ) as unknown as typeof fetch;

  return { fetchImpl, calls };
}

describe('workspace whiteboard adapters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('persistence satisfies the WhiteboardPersistence contract', async () => {
    const { fetchImpl } = createApi();
    await expectPersistenceContract(
      createWorkspaceWhiteboardPersistence(board, fetchImpl)
    );
  });

  it('assets satisfy the WhiteboardAssets contract', async () => {
    const { fetchImpl } = createApi();

    await expectAssetsContract(
      createWorkspaceWhiteboardAssets(board, fetchImpl)
    );
    expect(mocks.uploadToStorageUrl).toHaveBeenCalledWith(
      'https://upload.test',
      expect.any(File),
      't',
      undefined
    );
  });

  it('compares the loaded revision and returns the committed revision', async () => {
    const { fetchImpl, calls } = createApi();
    const persistence = createWorkspaceWhiteboardPersistence(board, fetchImpl);

    const initial = await persistence.load();
    const { revision } = await persistence.save({ elements: [] }, initial);
    const patch = calls.find((c) => c.init?.method === 'PATCH');

    expect(new URL(patch!.url, 'http://localhost').pathname).toBe(
      '/api/v1/workspaces/ws-1/whiteboards/board-1'
    );
    expect(JSON.parse(String(patch?.init?.body)).expected_updated_at).toBe(
      initial.revision
    );
    await expect(
      persistence.save({ elements: [] }, initial)
    ).rejects.toMatchObject({ status: 409 });
    expect((await persistence.load()).revision).toBe(revision);
  });

  it('throws the API error message when a load or save fails', async () => {
    const fetchImpl = vi.fn(async () =>
      json({ error: 'forbidden' }, 403)
    ) as unknown as typeof fetch;
    const persistence = createWorkspaceWhiteboardPersistence(board, fetchImpl);

    await expect(persistence.load()).rejects.toThrow('forbidden');
    await expect(persistence.save({ elements: [] })).rejects.toThrow(
      'forbidden'
    );
  });

  it('reports a failed upload-url request to the user and rethrows', async () => {
    const fetchImpl = vi.fn(async () =>
      json({ error: 'too big' }, 413)
    ) as unknown as typeof fetch;
    const assets = createWorkspaceWhiteboardAssets(board, fetchImpl);

    await expect(assets.upload(new File(['x'], 'a.png'))).rejects.toThrow(
      'too big'
    );
    expect(mocks.toastError).toHaveBeenCalledWith('Failed to upload image');
    expect(mocks.toastError).toHaveBeenCalledWith('Failed to process image');
  });

  it('parses a snapshot the API returns as a JSON string', async () => {
    const fetchImpl = vi.fn(async () =>
      json({
        whiteboard: {
          snapshot: JSON.stringify({ elements: [{ id: 'a' }] }),
          updated_at: 'r1',
        },
      })
    ) as unknown as typeof fetch;

    const loaded = await createWorkspaceWhiteboardPersistence(
      board,
      fetchImpl
    ).load();

    expect(loaded).toEqual({
      snapshot: { elements: [{ id: 'a' }] },
      revision: 'r1',
    });
  });

  it('loads an empty board as a null snapshot', async () => {
    const fetchImpl = vi.fn(async () =>
      json({ whiteboard: { snapshot: null, updated_at: null } })
    ) as unknown as typeof fetch;

    expect(
      await createWorkspaceWhiteboardPersistence(board, fetchImpl).load()
    ).toEqual({ snapshot: null, revision: null });
  });
});

it('advances updated_at when the legacy API ignores the scene precondition', async () => {
  const revision = '2026-01-01T00:00:00.000Z';
  const request = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    expect(body.expected_updated_at).toBe(revision);
    expect(body.updated_at).toEqual(expect.any(String));
    expect(Date.parse(body.updated_at)).toBeGreaterThan(Date.parse(revision));
    return Response.json({ whiteboard: { updated_at: body.updated_at } });
  });
  const adapter = createWorkspaceWhiteboardPersistence(
    { wsId: 'ws-1', boardId: 'board-1' },
    request
  );
  const result = await adapter.save({ elements: [] }, { revision });
  expect(result.revision).toEqual(expect.any(String));
});
