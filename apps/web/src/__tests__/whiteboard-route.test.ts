import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const existingMaybeSingle = vi.fn();
  const updatedMaybeSingle = vi.fn();
  const deletedMaybeSingle = vi.fn();
  const list = vi.fn();
  const remove = vi.fn();

  const workspaceWhiteboardsTable = {
    select: vi.fn((query: string) => {
      if (query === 'id, creator_id, snapshot, updated_at') {
        return {
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: existingMaybeSingle,
            }),
          }),
        };
      }

      if (query === 'id, creator_id') {
        return {
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: existingMaybeSingle,
            }),
          }),
        };
      }

      return {
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: updatedMaybeSingle,
          }),
        }),
      };
    }),
    update: vi.fn(() => {
      const query = {
        eq: vi.fn().mockReturnThis(),
        select: vi.fn(() => ({ maybeSingle: updatedMaybeSingle })),
      };
      return query;
    }),
    delete: vi.fn(() => ({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            maybeSingle: deletedMaybeSingle,
          }),
        }),
      }),
    })),
  };

  const sbAdmin = {
    from: vi.fn((table: string) => {
      if (table === 'workspace_whiteboards') {
        return workspaceWhiteboardsTable;
      }

      throw new Error(`Unexpected table: ${table}`);
    }),
    storage: {
      from: vi.fn(() => ({
        list,
        remove,
      })),
    },
  };

  return {
    deletedMaybeSingle,
    existingMaybeSingle,
    list,
    remove,
    requireWhiteboardAccess: vi.fn(),
    sbAdmin,
    updatedMaybeSingle,
    update: workspaceWhiteboardsTable.update,
  };
});

vi.mock('@/legacy-api-routes/v1/workspaces/[wsId]/whiteboards/access', () => ({
  requireWhiteboardAccess: (
    ...args: Parameters<typeof mocks.requireWhiteboardAccess>
  ) => mocks.requireWhiteboardAccess(...args),
}));

describe('whiteboard route', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.requireWhiteboardAccess.mockResolvedValue({
      sbAdmin: mocks.sbAdmin,
      user: { id: 'user-1' },
      wsId: 'ws-1',
    });
    mocks.remove.mockResolvedValue({ data: [], error: null });
  });

  it('refuses a stale conditional snapshot without deleting any assets', async () => {
    mocks.existingMaybeSingle.mockResolvedValue({
      data: {
        id: 'board',
        creator_id: 'user-1',
        snapshot: {
          elements: [
            {
              type: 'image',
              fileId:
                'ws-1/whiteboards/11111111-1111-4111-8111-111111111111/original.png',
            },
          ],
        },
      },
      error: null,
    });
    mocks.updatedMaybeSingle.mockResolvedValue({ data: null, error: null });
    const { PATCH } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/whiteboards/[boardId]/route');
    const response = await PATCH(
      new Request('http://localhost', {
        method: 'PATCH',
        body: JSON.stringify({
          snapshot: { elements: [] },
          expected_updated_at: '2026-01-01T00:00:00.000Z',
        }),
      }),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
          boardId: '11111111-1111-4111-8111-111111111111',
        }),
      }
    );
    expect(response?.status).toBe(409);
    const write = mocks.update.mock.results[0]?.value;
    expect(write?.eq).toHaveBeenCalledWith(
      'updated_at',
      '2026-01-01T00:00:00.000Z'
    );
    expect(write?.eq).toHaveBeenCalledWith('ws_id', 'ws-1');
    expect(write?.eq).toHaveBeenCalledWith(
      'id',
      '11111111-1111-4111-8111-111111111111'
    );
    expect(mocks.remove).not.toHaveBeenCalled();
  });
  it('flags the board for image cleanup when a losing upload never reaches a saved scene', async () => {
    const wsId = 'ws-1';
    const boardId = '11111111-1111-4111-8111-111111111111';
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mocks.existingMaybeSingle.mockResolvedValue({
        data: { id: boardId, creator_id: 'user-1', snapshot: { elements: [] } },
        error: null,
      });
      mocks.updatedMaybeSingle.mockResolvedValue({ data: null, error: null });
      const { PATCH } =
        await import('@/legacy-api-routes/v1/workspaces/[wsId]/whiteboards/[boardId]/route');
      const response = await PATCH(
        new Request('http://localhost', {
          method: 'PATCH',
          body: JSON.stringify({
            expected_updated_at: '2026-01-01T00:00:00Z',
            snapshot: {
              elements: [
                {
                  id: 'upload',
                  type: 'image',
                  fileId: wsId + '/whiteboards/' + boardId + '/local.png',
                },
              ],
            },
          }),
        }),
        { params: Promise.resolve({ wsId, boardId }) }
      );
      expect(response?.status).toBe(409);
      expect(log).toHaveBeenCalledWith('Whiteboard image cleanup candidates', {
        wsId,
        boardId,
      });
      expect(mocks.remove).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
  it('keeps every image referenced by a reconciled winner and removes only the deleted image', async () => {
    const wsId = 'ws-1';
    const boardId = '11111111-1111-4111-8111-111111111111';
    const image = (id: string) => ({
      id,
      type: 'image',
      fileId: wsId + '/whiteboards/' + boardId + '/' + id + '.png',
      version: 1,
      versionNonce: 1,
    });
    const remote = image('remote');
    const local = image('local');
    const deleted = image('deleted');
    const merged = {
      elements: [remote, local, { ...deleted, version: 2, isDeleted: true }],
    };
    mocks.existingMaybeSingle.mockResolvedValue({
      data: {
        id: boardId,
        creator_id: 'user-1',
        snapshot: { elements: [remote, deleted] },
      },
      error: null,
    });
    mocks.updatedMaybeSingle.mockResolvedValue({
      data: { id: boardId, snapshot: merged },
      error: null,
    });
    const { PATCH } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/whiteboards/[boardId]/route');
    const res = await PATCH(
      new Request('http://localhost', {
        method: 'PATCH',
        body: JSON.stringify({
          snapshot: merged,
          expected_updated_at: '2026-01-01T00:00:00Z',
        }),
      }),
      { params: Promise.resolve({ wsId, boardId }) }
    );
    expect(res?.status).toBe(200);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith([deleted.fileId]);
  });
  it('requires an observed revision from older clients before writing a scene', async () => {
    mocks.existingMaybeSingle.mockResolvedValue({
      data: { id: 'board', creator_id: 'user-1', snapshot: null },
      error: null,
    });
    const { PATCH } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/whiteboards/[boardId]/route');
    const response = await PATCH(
      new Request('http://localhost', {
        method: 'PATCH',
        body: JSON.stringify({
          snapshot: { elements: [] },
          updated_at: '2026-01-01T00:00:00Z',
        }),
      }),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
          boardId: '11111111-1111-4111-8111-111111111111',
        }),
      }
    );
    expect(response?.status).toBe(428);
    const message = (await response?.json())?.error;
    expect(message).toMatch(/reload/i);
    expect(message).toMatch(/tải lại/i);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it.each([
    ['2025-12-31T23:59:59.000Z', '2026-01-01T00:00:00.000Z'],
    ['2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.001Z'],
    ['2027-01-01T00:00:00.000Z', '2027-01-01T00:00:00.001Z'],
  ])(
    'sets the revision from server time and the stored revision %s',
    async (base, expected) => {
      const clock = vi
        .spyOn(Date, 'now')
        .mockReturnValue(Date.parse('2026-01-01T00:00:00.000Z'));
      try {
        mocks.existingMaybeSingle.mockResolvedValue({
          data: {
            id: 'board',
            creator_id: 'user-1',
            updated_at: base,
            snapshot: null,
          },
          error: null,
        });
        mocks.updatedMaybeSingle.mockResolvedValue({
          data: { updated_at: expected },
          error: null,
        });
        const { PATCH } =
          await import('@/legacy-api-routes/v1/workspaces/[wsId]/whiteboards/[boardId]/route');
        const res = await PATCH(
          new Request('http://localhost', {
            method: 'PATCH',
            body: JSON.stringify({
              snapshot: { elements: [] },
              expected_updated_at: base,
              updated_at: '2099-12-31T00:00:00.000Z',
            }),
          }),
          {
            params: Promise.resolve({
              wsId: 'ws-1',
              boardId: '11111111-1111-4111-8111-111111111111',
            }),
          }
        );
        expect(res?.status).toBe(200);
        expect(mocks.update).toHaveBeenCalledWith(
          expect.objectContaining({ updated_at: expected })
        );
        expect((await res?.json())?.whiteboard.updated_at).toBe(expected);
      } finally {
        clock.mockRestore();
      }
    }
  );
  it('deletes removed whiteboard image files from storage after a successful save', async () => {
    mocks.existingMaybeSingle.mockResolvedValue({
      data: {
        id: 'board-1',
        creator_id: 'user-1',
        snapshot: {
          elements: [
            {
              id: 'img-1',
              type: 'image',
              fileId:
                'ws-1/whiteboards/11111111-1111-4111-8111-111111111111/old.png',
            },
            {
              id: 'img-2',
              type: 'image',
              fileId:
                'ws-1/whiteboards/11111111-1111-4111-8111-111111111111/keep.png',
            },
          ],
        },
      },
      error: null,
    });
    mocks.updatedMaybeSingle.mockResolvedValue({
      data: {
        id: 'board-1',
        snapshot: {
          elements: [
            {
              id: 'img-2',
              type: 'image',
              fileId:
                'ws-1/whiteboards/11111111-1111-4111-8111-111111111111/keep.png',
            },
          ],
        },
      },
      error: null,
    });

    const { PATCH } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/whiteboards/[boardId]/route');

    const response = await PATCH(
      new Request(
        'http://localhost/api/v1/workspaces/ws-1/whiteboards/11111111-1111-4111-8111-111111111111',
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            expected_updated_at: '2026-01-01T00:00:00.000Z',
            snapshot: {
              elements: [
                {
                  id: 'img-2',
                  type: 'image',
                  fileId:
                    'ws-1/whiteboards/11111111-1111-4111-8111-111111111111/keep.png',
                },
              ],
            },
          }),
        }
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
          boardId: '11111111-1111-4111-8111-111111111111',
        }),
      }
    );

    if (!response) {
      throw new Error('PATCH handler did not return a response');
    }

    expect(response.status).toBe(200);
    expect(mocks.sbAdmin.storage.from).toHaveBeenCalledWith('workspaces');
    expect(mocks.remove).toHaveBeenCalledWith([
      'ws-1/whiteboards/11111111-1111-4111-8111-111111111111/old.png',
    ]);
  });

  it('deletes whiteboard storage files before removing the whiteboard record', async () => {
    mocks.existingMaybeSingle.mockResolvedValue({
      data: { id: 'board-1', creator_id: 'user-1' },
      error: null,
    });
    mocks.list
      .mockResolvedValueOnce({
        data: [
          {
            id: 'file-1',
            name: 'first.png',
          },
          {
            id: 'file-2',
            name: 'second.png',
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [],
        error: null,
      });
    mocks.deletedMaybeSingle.mockResolvedValue({
      data: { id: 'board-1' },
      error: null,
    });

    const { DELETE } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/whiteboards/[boardId]/route');

    const response = await DELETE(
      new Request(
        'http://localhost/api/v1/workspaces/ws-1/whiteboards/11111111-1111-4111-8111-111111111111',
        { method: 'DELETE' }
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
          boardId: '11111111-1111-4111-8111-111111111111',
        }),
      }
    );

    if (!response) {
      throw new Error('DELETE handler did not return a response');
    }

    expect(response.status).toBe(200);
    expect(mocks.list).toHaveBeenCalledWith(
      'ws-1/whiteboards/11111111-1111-4111-8111-111111111111',
      expect.objectContaining({
        limit: 1000,
      })
    );
    expect(mocks.remove).toHaveBeenCalledWith([
      'ws-1/whiteboards/11111111-1111-4111-8111-111111111111/first.png',
      'ws-1/whiteboards/11111111-1111-4111-8111-111111111111/second.png',
    ]);
  });
});
