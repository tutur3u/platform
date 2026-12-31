// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  insert: vi.fn(),
  permissions: vi.fn(),
  update: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({
    authError: null,
    user: { id: 'user-1' },
  }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: () => ({ insert: mocks.insert, update: mocks.update }),
  }),
  createClient: async () => ({}),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
  normalizeWorkspaceId: async () => 'workspace-a',
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
}));

import { PUT } from './[fieldId]/route';
import { POST } from './route';

const request = (method: string, body: unknown) =>
  new Request('https://example.invalid/api', {
    body: JSON.stringify(body),
    method,
  });
const extra = {
  created_at: '2020-01-01T00:00:00Z',
  id: 'chosen-id',
  ws_id: 'workspace-b',
};
const field = {
  default_value: null,
  description: 'Shirt size',
  name: 'Size',
  notes: null,
  possible_values: ['S', '', 'M'],
  type: 'TEXT',
};

describe('contact field definitions', () => {
  const filters: [string, unknown][] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    filters.length = 0;
    mocks.permissions.mockResolvedValue({ containsPermission: () => true });
    mocks.insert.mockResolvedValue({ error: null });
    mocks.update.mockImplementation(() => {
      const query = {
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return query;
        },
        error: null,
      };
      return query;
    });
  });

  it('creates a definition in the route workspace', async () => {
    const response = await POST(request('POST', { ...field, ...extra }), {
      params: Promise.resolve({ wsId: 'personal' }),
    });

    expect(response.status).toBe(200);
    expect(mocks.insert).toHaveBeenCalledWith({
      ...field,
      possible_values: ['S', 'M'],
      ws_id: 'workspace-a',
    });
  });

  it('updates only the definition and keeps its workspace', async () => {
    const response = await PUT(request('PUT', { ...field, ...extra }), {
      params: Promise.resolve({ fieldId: 'field-1', wsId: 'personal' }),
    });

    expect(response?.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({
      ...field,
      possible_values: ['S', 'M'],
    });
    expect(filters).toEqual([
      ['id', 'field-1'],
      ['ws_id', 'workspace-a'],
    ]);
  });

  it('accepts a partial update and clears an empty value list', async () => {
    const response = await PUT(
      request('PUT', { name: 'Shoe size', possible_values: [''] }),
      { params: Promise.resolve({ fieldId: 'field-1', wsId: 'personal' }) }
    );

    expect(response?.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({
      name: 'Shoe size',
      possible_values: null,
    });
  });
});
