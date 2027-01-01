import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const PATH = 'ws-1/template-backgrounds/image.png';

const mocks = vi.hoisted(() => ({
  filters: [] as [string, unknown][],
  remove: vi.fn(),
  result: { data: null, error: null } as { data: unknown; error: unknown },
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (
      handler: (
        request: NextRequest,
        auth: unknown,
        params: unknown
      ) => Promise<Response>
    ) =>
    async (request: NextRequest, context: { params: Promise<unknown> }) =>
      handler(request, {}, await context.params),
}));

vi.mock('../_lib', () => ({
  BOARD_TEMPLATES_APP_SESSION_AUTH: {},
  createBoardTemplatesRouteContext: async () => ({
    sbAdmin: {
      from: () => {
        const query = {
          eq: (column: string, value: unknown) => {
            mocks.filters.push([column, value]);
            return query;
          },
          limit: () => query,
          maybeSingle: async () => mocks.result,
          select: () => query,
        };
        return query;
      },
    },
    wsId: 'ws-1',
  }),
  createTemplateStorageAdmin: async () => ({
    storage: { from: () => ({ remove: mocks.remove }) },
  }),
  handleTemplateRouteError: () => Response.json({}, { status: 500 }),
}));

import { DELETE } from './route';

describe('DELETE template background', () => {
  beforeEach(() => {
    mocks.filters.length = 0;
    mocks.remove.mockReset().mockResolvedValue({ error: null });
  });

  it.each([
    ['is used by a template', { data: { id: 't-1' }, error: null }, 409],
    ['cannot be checked', { data: null, error: { code: 'x' } }, 500],
    ['is no longer used', { data: null, error: null }, 200],
  ])('answers for an image that %s', async (_name, result, status) => {
    mocks.result = result;

    const response = await DELETE(
      new NextRequest('http://localhost/api', {
        body: JSON.stringify({ path: PATH }),
        method: 'DELETE',
      }),
      { params: Promise.resolve({ wsId: 'ws-1' }) }
    );

    expect(response.status).toBe(status);
    expect(mocks.filters).toEqual([
      ['ws_id', 'ws-1'],
      ['background_path', PATH],
    ]);
    expect(mocks.remove).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });
});
