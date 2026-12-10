import {
  expectAssetsContract,
  expectPersistenceContract,
} from '@tuturuuu/whiteboard/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  toastError: vi.fn(),
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: mocks.toastError },
}));
vi.mock('./image-upload', () => ({
  optimizeWhiteboardImageUpload: async (file: File) => file,
}));

const {
  createWorkspaceWhiteboardAssets,
  createWorkspaceWhiteboardPersistence,
} = await import('./workspace-adapters');

const board = { wsId: 'ws-1', boardId: 'board-1' };
const messages = {
  uploadFailed: 'upload failed text',
  processFailed: 'process failed text',
};
const clientOptions = (fetchImpl: typeof fetch) => ({
  baseUrl: 'https://app.test',
  fetch: fetchImpl,
});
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
  const uploads: { url: string; init?: RequestInit }[] = [];

  const fetchImpl = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url === 'https://upload.test') {
        uploads.push({ url, init });
        return new Response(null, { status: 200 });
      }

      calls.push({ url, init });

      if (
        url.startsWith(
          'https://app.test/api/v1/workspaces/ws-1/whiteboards/board-1/image-url'
        )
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

  return { fetchImpl, calls, uploads };
}

describe('workspace whiteboard adapters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('persistence satisfies the WhiteboardPersistence contract', async () => {
    const { fetchImpl } = createApi();
    await expectPersistenceContract(
      createWorkspaceWhiteboardPersistence(board, clientOptions(fetchImpl))
    );
  });

  it('assets satisfy the WhiteboardAssets contract', async () => {
    const { fetchImpl, uploads } = createApi();

    await expectAssetsContract(
      createWorkspaceWhiteboardAssets(board, messages, clientOptions(fetchImpl))
    );
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.init?.method).toBe('PUT');
    expect(new Headers(uploads[0]?.init?.headers).get('Authorization')).toBe(
      'Bearer t'
    );
  });

  it('compares the loaded revision and returns the committed revision', async () => {
    const { fetchImpl, calls } = createApi();
    const persistence = createWorkspaceWhiteboardPersistence(
      board,
      clientOptions(fetchImpl)
    );

    const initial = await persistence.load();
    const { revision } = await persistence.save({ elements: [] }, initial);
    const patch = calls.find((c) => c.init?.method === 'PATCH');

    expect(patch?.url).toBe(
      'https://app.test/api/v1/workspaces/ws-1/whiteboards/board-1'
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
    const persistence = createWorkspaceWhiteboardPersistence(
      board,
      clientOptions(fetchImpl)
    );

    await expect(persistence.load()).rejects.toMatchObject({
      status: 403,
      message: 'forbidden',
    });
    await expect(persistence.save({ elements: [] })).rejects.toMatchObject({
      status: 403,
      message: 'forbidden',
    });
  });

  it('reports a failed upload-url request to the user and rethrows', async () => {
    const fetchImpl = vi.fn(async () =>
      json({ error: 'too big' }, 413)
    ) as unknown as typeof fetch;
    const assets = createWorkspaceWhiteboardAssets(
      board,
      messages,
      clientOptions(fetchImpl)
    );

    await expect(assets.upload(new File(['x'], 'a.png'))).rejects.toMatchObject(
      { status: 413, message: 'too big' }
    );
    expect(mocks.toastError).toHaveBeenCalledWith('upload failed text');
    expect(mocks.toastError).toHaveBeenCalledWith('process failed text');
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
      clientOptions(fetchImpl)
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
      await createWorkspaceWhiteboardPersistence(
        board,
        clientOptions(fetchImpl)
      ).load()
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
    { fetch: request }
  );
  const result = await adapter.save({ elements: [] }, { revision });
  expect(result.revision).toEqual(expect.any(String));
});
