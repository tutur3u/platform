import { inspect } from 'node:util';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
}));

import { assertWorkspaceApiKeysAccess } from './shared';

function loggedText() {
  return vi
    .mocked(console.error)
    .mock.calls.flat()
    .map((arg) => (typeof arg === 'string' ? arg : inspect(arg, { depth: 6 })))
    .join('\n');
}

describe('assertWorkspaceApiKeysAccess when the permission check fails', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it.each([
    ['57014', 'transient'],
    ['XX000', 'other'],
  ])('logs only SQLSTATE %s and the kind %s', async (code, kind) => {
    const supabase = {
      rpc: async () => ({
        data: null,
        error: {
          code,
          message: 'failed for SECRET-MESSAGE',
          details: 'Key (id)=(SECRET-DETAILS)',
          hint: 'SECRET-HINT',
        },
      }),
    };

    const response = await assertWorkspaceApiKeysAccess(
      supabase as never,
      'user-1',
      'ws-1'
    );

    expect(response?.status).toBe(500);
    expect(await response?.json()).toEqual({
      message: 'Error checking permission',
    });
    const logged = loggedText();
    expect(logged).toContain(code);
    expect(logged).toContain(kind);
    expect(logged).not.toContain('SECRET-');
  });
});
