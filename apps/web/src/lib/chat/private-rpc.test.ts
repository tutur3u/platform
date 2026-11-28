// @vitest-environment node

import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
}));

import { chatRpcErrorResponse, getChatRpcErrorStatus } from './private-rpc';

describe('chat RPC errors for missing database objects', () => {
  it.each(['PGRST202', '42883', '42P01'])(
    'answers %s as temporarily unavailable',
    async (code) => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const rpcError = {
        code,
        details: 'secret detail',
        hint: 'secret hint',
        message: 'function private.chat_block_user(uuid, uuid) does not exist',
      };
      expect(getChatRpcErrorStatus(rpcError)).toBe(503);
      const response = chatRpcErrorResponse(rpcError, 'Failed to block user');
      expect(response.status).toBe(503);
      const body = await response.json();
      expect(body).toEqual({ code, message: 'Temporarily unavailable' });
      expect(JSON.stringify(body)).not.toMatch(/secret|chat_block_user/u);
      expect(error).toHaveBeenCalled();
      error.mockRestore();
    }
  );

  it('keeps other failures on their existing statuses', () => {
    expect(getChatRpcErrorStatus({ code: '42501' })).toBe(403);
    expect(getChatRpcErrorStatus({ code: '22023' })).toBe(400);
    expect(getChatRpcErrorStatus({ code: '57014' })).toBe(500);
  });
});
