import { describe, expect, it, vi } from 'vitest';
import { DELETE } from './route';

vi.mock('@tuturuuu/types', () => ({ updateDocumentDataSchema: {} }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({
    from: () => ({
      delete: () => ({
        eq() {
          return this;
        },
        select: async () => ({ error: { code: 'TD001' } }),
      }),
    }),
  }),
}));
vi.mock('@/lib/api-middleware', () => ({
  withApiAuth:
    (callback: (request: Request, args: unknown) => unknown) =>
    (request: Request) =>
      callback(request, {
        params: { documentId: 'document' },
        context: { wsId: 'workspace' },
      }),
  createErrorResponse: (
    _name: string,
    _message: string,
    status: number,
    code: string
  ) => Response.json({ code }, { status }),
  validateRequestBody: vi.fn(),
}));

describe('legacy Docs deletion', () => {
  it('maps realtime ownership to an actionable conflict', async () => {
    const response = await DELETE(
      new Request('https://tuturuuu.com/api/v1/documents/document', {
        method: 'DELETE',
      }) as never,
      {
        params: Promise.resolve({ documentId: 'document' }),
      }
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'DOCS_ROOM_ACTIVE' });
  });
});
