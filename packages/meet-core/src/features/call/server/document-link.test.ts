import { beforeEach, expect, it, vi } from 'vitest';

const fx = vi.hoisted(() => ({
  permissions: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  row: { data: null as { document_id: string } | null, error: null as unknown },
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  },
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: fx.permissions,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    schema: () => ({
      from: () => ({
        select: (columns: string) => {
          fx.select(columns);
          return {
            eq: (column: string, value: string) => {
              fx.eq(column, value);
              return { maybeSingle: async () => fx.row };
            },
          };
        },
      }),
    }),
  }),
}));

import { readMeetingDocumentLink } from './document-link';

const access = (canReadWorkspace = true) =>
  ({
    canReadWorkspace,
    user: { id: 'member' },
    meeting: { id: 'meeting-id', ws_id: 'workspace-id' },
  }) as never;
const permitted = (allowed: boolean) => ({
  withoutPermission: (name: string) =>
    !(allowed && name === 'manage_documents'),
});

beforeEach(() => {
  vi.resetAllMocks();
  fx.row = { data: { document_id: 'document-id' }, error: null };
});

it('returns the meeting document to workspace members who manage documents', async () => {
  fx.permissions.mockResolvedValue(permitted(true));
  await expect(readMeetingDocumentLink(access())).resolves.toEqual({
    documentId: 'document-id',
  });
  expect(fx.permissions).toHaveBeenCalledWith({
    wsId: 'workspace-id',
    user: { id: 'member' },
  });
  expect(fx.eq).toHaveBeenCalledWith('meeting_id', 'meeting-id');
});

it('hides the document from members without Documents access', async () => {
  fx.permissions.mockResolvedValue(permitted(false));
  await expect(readMeetingDocumentLink(access())).resolves.toEqual({
    documentId: null,
  });
  expect(fx.select).not.toHaveBeenCalled();
});

it('hides the document from people outside the workspace', async () => {
  fx.permissions.mockResolvedValue(permitted(true));
  await expect(readMeetingDocumentLink(access(false))).resolves.toEqual({
    documentId: null,
  });
  expect(fx.permissions).not.toHaveBeenCalled();
  expect(fx.select).not.toHaveBeenCalled();
});

it('returns no link for a meeting that never opened its document', async () => {
  fx.permissions.mockResolvedValue(permitted(true));
  fx.row = { data: null, error: null };
  await expect(readMeetingDocumentLink(access())).resolves.toEqual({
    documentId: null,
  });
});

it('reports unavailable storage instead of hiding the link', async () => {
  fx.permissions.mockResolvedValue(permitted(true));
  fx.row = { data: null, error: { message: 'down' } };
  await expect(readMeetingDocumentLink(access())).rejects.toMatchObject({
    status: 503,
  });
});
