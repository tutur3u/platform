/**
 * Tests for API Key Management Utilities
 *
 * Tests the integration of role-based and default permissions
 * for workspace API keys.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  generateApiKey,
  hasAllPermissions,
  hasAnyPermission,
  hashApiKey,
  hasPermission,
  validateApiKey,
  validateApiKeyHash,
  type WorkspaceContext,
} from './api-keys';

// Mock the Supabase admin client
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));

import { createAdminClient } from '@tuturuuu/supabase/next/server';

describe('API Key Generation', () => {
  it('should generate API key with correct prefix', () => {
    const { key, prefix } = generateApiKey();

    expect(key).toMatch(/^ttr_[a-f0-9]{64}$/);
    expect(prefix).toMatch(/^ttr_[a-f0-9]{8}$/);
    expect(key.startsWith(prefix)).toBe(true);
  });

  it('should generate unique keys', () => {
    const key1 = generateApiKey();
    const key2 = generateApiKey();

    expect(key1.key).not.toBe(key2.key);
    expect(key1.prefix).not.toBe(key2.prefix);
  });
});

describe('API Key Hashing', () => {
  it('should hash and validate API key correctly', async () => {
    const { key } = generateApiKey();
    const hash = await hashApiKey(key);

    expect(hash).toMatch(/^[a-f0-9]{32}:[a-f0-9]{128}$/);

    const isValid = await validateApiKeyHash(key, hash);
    expect(isValid).toBe(true);
  });

  it('should reject invalid API key', async () => {
    const { key } = generateApiKey();
    const hash = await hashApiKey(key);

    const wrongKey = `ttr_${'0'.repeat(64)}`;
    const isValid = await validateApiKeyHash(wrongKey, hash);

    expect(isValid).toBe(false);
  });

  it('should handle malformed hash gracefully', async () => {
    const { key } = generateApiKey();

    const isValid1 = await validateApiKeyHash(key, 'invalid');
    expect(isValid1).toBe(false);

    const isValid2 = await validateApiKeyHash(key, 'salt:invalidhash');
    expect(isValid2).toBe(false);
  });
});

describe('API Key Validation with Permissions', () => {
  const mockSupabase = {
    from: vi.fn(),
    schema: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(createAdminClient).mockResolvedValue(mockSupabase as never);
  });

  it('should return null for invalid key format', async () => {
    const result = await validateApiKey('invalid_key');
    expect(result).toBeNull();
  });

  it('should return null when key not found', async () => {
    const { key } = generateApiKey();

    mockSupabase.from.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          or: vi.fn().mockResolvedValue({
            data: [],
            error: null,
          }),
        }),
      }),
    });

    const result = await validateApiKey(key);
    expect(result).toBeNull();
  });

  function mockSingleKeyLookup(expiresAt: string | null, keyHash: string) {
    const or = vi.fn().mockResolvedValue({
      data: [
        {
          id: 'key-123',
          ws_id: 'ws-123',
          key_hash: keyHash,
          role_id: null,
          expires_at: expiresAt,
        },
      ],
      error: null,
    });
    const defaultPermissions = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn(),
    };
    defaultPermissions.eq.mockImplementation((field: string) =>
      field === 'enabled'
        ? Promise.resolve({ data: [], error: null })
        : defaultPermissions
    );
    mockSupabase.from.mockImplementation((tableName: string) => {
      if (tableName === 'workspace_api_keys') {
        return { select: () => ({ eq: () => ({ or }) }) };
      }
      if (tableName === 'workspace_default_permissions') {
        return defaultPermissions;
      }
      throw new Error(`Unexpected table: ${tableName}`);
    });
    return or;
  }

  it('should return null for expired key', async () => {
    const { key } = generateApiKey();
    const or = mockSingleKeyLookup(
      new Date(Date.now() - 1000).toISOString(),
      await hashApiKey(key)
    );

    const result = await validateApiKey(key);
    expect(result).toBeNull();
    expect(or).toHaveBeenCalledWith('expires_at.is.null,expires_at.gt.now');
  });

  it('should accept the same key before it expires', async () => {
    const { key } = generateApiKey();
    mockSingleKeyLookup(
      new Date(Date.now() + 60_000).toISOString(),
      await hashApiKey(key)
    );

    await expect(validateApiKey(key)).resolves.toEqual({
      wsId: 'ws-123',
      keyId: 'key-123',
      roleId: null,
      permissions: [],
    });
  });

  it.each([
    ['rejects a key expiring exactly at the server clock', 0, null],
    ['accepts a key expiring 1 ms after the server clock', 1, 'key-123'],
  ])('%s', async (_, offsetMs, expectedKeyId) => {
    const { key } = generateApiKey();
    const keyHash = await hashApiKey(key);
    const now = Date.parse('2026-12-06T02:00:00.000Z');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    try {
      mockSingleKeyLookup(new Date(now + offsetMs).toISOString(), keyHash);
      const result = await validateApiKey(key);
      expect(result?.keyId ?? null).toBe(expectedKeyId);
    } finally {
      vi.useRealTimers();
    }
  });

  it('should hash-check colliding prefix candidates until one matches', async () => {
    const keyPrefix = 'ttr_deadbeef';
    const matchingKey = `${keyPrefix}${'a'.repeat(56)}`;
    const collidingKey = `${keyPrefix}${'b'.repeat(56)}`;
    const collidingHash = await hashApiKey(collidingKey);
    const matchingHash = await hashApiKey(matchingKey);

    const or = vi.fn().mockResolvedValue({
      data: [
        {
          id: 'collision-key',
          ws_id: 'collision-workspace',
          key_hash: collidingHash,
          role_id: null,
          expires_at: null,
        },
        {
          id: 'matching-key',
          ws_id: 'matching-workspace',
          key_hash: matchingHash,
          role_id: null,
          expires_at: null,
        },
      ],
      error: null,
    });
    const eq = vi.fn().mockReturnValue({ or });
    const select = vi.fn().mockReturnValue({ eq });
    const mockApiKeyQuery = {
      select,
    };
    const mockDefaultPermissionsQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
    };
    mockDefaultPermissionsQuery.eq = vi.fn().mockImplementation((field) => {
      if (field === 'enabled') {
        return Promise.resolve({ data: [], error: null });
      }
      return mockDefaultPermissionsQuery;
    });

    mockSupabase.from.mockImplementation((tableName: string) => {
      if (tableName === 'workspace_api_keys') return mockApiKeyQuery;
      if (tableName === 'workspace_default_permissions') {
        return mockDefaultPermissionsQuery;
      }
      throw new Error(`Unexpected table: ${tableName}`);
    });

    await expect(validateApiKey(matchingKey)).resolves.toEqual({
      wsId: 'matching-workspace',
      keyId: 'matching-key',
      roleId: null,
      permissions: [],
    });
    expect(select).toHaveBeenCalledWith(
      'id, ws_id, key_hash, role_id, expires_at'
    );
    expect(eq).toHaveBeenCalledWith('key_prefix', keyPrefix);
  });

  it('should return null when no colliding prefix candidate hash matches', async () => {
    const keyPrefix = 'ttr_deadbeef';
    const requestedKey = `${keyPrefix}${'a'.repeat(56)}`;
    const firstHash = await hashApiKey(`${keyPrefix}${'b'.repeat(56)}`);
    const secondHash = await hashApiKey(`${keyPrefix}${'c'.repeat(56)}`);

    const or = vi.fn().mockResolvedValue({
      data: [
        {
          id: 'collision-key-1',
          ws_id: 'workspace-1',
          key_hash: firstHash,
          role_id: null,
          expires_at: null,
        },
        {
          id: 'collision-key-2',
          ws_id: 'workspace-2',
          key_hash: secondHash,
          role_id: null,
          expires_at: null,
        },
      ],
      error: null,
    });
    const eq = vi.fn().mockReturnValue({ or });
    const select = vi.fn().mockReturnValue({ eq });
    mockSupabase.from.mockReturnValue({ select });

    await expect(validateApiKey(requestedKey)).resolves.toBeNull();
    expect(mockSupabase.from).toHaveBeenCalledOnce();
    expect(select).toHaveBeenCalledWith(
      'id, ws_id, key_hash, role_id, expires_at'
    );
    expect(eq).toHaveBeenCalledWith('key_prefix', keyPrefix);
  });

  it.each([
    {
      label: 'ordinary role',
      data: ['manage_workspace_settings', 'ai_chat'],
      error: null,
    },
    { label: 'tracked role', data: [], error: null },
    {
      label: 'unavailable role reader',
      data: null,
      error: { code: 'PGRST202' },
    },
  ])(
    'enforces role permissions for $label while preserving defaults',
    async ({ data, error }) => {
      const { key } = generateApiKey();
      const hash = await hashApiKey(key);

      const keyRecord = {
        id: 'key-123',
        ws_id: 'ws-123',
        key_hash: hash,
        role_id: 'role-123',
        expires_at: null,
      };

      // Mock the API key lookup
      const mockApiKeyQuery = {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            or: vi.fn().mockResolvedValue({
              data: [keyRecord],
              error: null,
            }),
          }),
        }),
      };

      const readRolePermissions = vi.fn().mockResolvedValue({ data, error });
      mockSupabase.schema.mockReturnValue({ rpc: readRolePermissions });

      // Mock default permissions query
      const mockDefaultPermissionsQuery = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
      };
      mockDefaultPermissionsQuery.eq = vi.fn().mockImplementation((field) => {
        if (field === 'enabled') {
          return Promise.resolve({
            data: [
              { permission: 'manage_workspace_members' },
              { permission: 'ai_chat' },
            ], // ai_chat is duplicate
            error: null,
          });
        }
        return mockDefaultPermissionsQuery;
      });

      // Use table-name-based mocking instead of call count
      mockSupabase.from.mockImplementation((tableName: string) => {
        if (tableName === 'workspace_api_keys') return mockApiKeyQuery;
        if (tableName === 'workspace_default_permissions')
          return mockDefaultPermissionsQuery;
        throw new Error(`Unexpected table: ${tableName}`);
      });

      const result = await validateApiKey(key);

      expect(result).not.toBeNull();
      expect(result?.wsId).toBe('ws-123');
      expect(result?.keyId).toBe('key-123');
      expect(result?.roleId).toBe('role-123');
      expect(result?.permissions).toEqual(
        data?.length
          ? ['manage_workspace_settings', 'ai_chat', 'manage_workspace_members']
          : ['manage_workspace_members', 'ai_chat']
      );
      expect(mockSupabase.schema).toHaveBeenCalledWith('private');
      expect(readRolePermissions).toHaveBeenCalledExactlyOnceWith(
        'workspace_api_key_role_permissions',
        { p_ws_id: 'ws-123', p_role_id: 'role-123' }
      );
      expect(mockDefaultPermissionsQuery.eq).toHaveBeenCalledWith(
        'member_type',
        'MEMBER'
      );
    }
  );

  it('should use only default permissions when no role assigned', async () => {
    const { key } = generateApiKey();
    const hash = await hashApiKey(key);

    const keyRecord = {
      id: 'key-456',
      ws_id: 'ws-456',
      key_hash: hash,
      role_id: null, // No role assigned
      expires_at: null,
    };

    // Mock the API key lookup
    const mockApiKeyQuery = {
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          or: vi.fn().mockResolvedValue({
            data: [keyRecord],
            error: null,
          }),
        }),
      }),
    };

    // Mock default permissions query
    const mockDefaultPermissionsQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
    };
    mockDefaultPermissionsQuery.eq = vi.fn().mockImplementation((field) => {
      if (field === 'enabled') {
        return Promise.resolve({
          data: [
            { permission: 'manage_workspace_settings' },
            { permission: 'manage_workspace_members' },
          ],
          error: null,
        });
      }
      return mockDefaultPermissionsQuery;
    });

    // Use table-name-based mocking instead of call count
    mockSupabase.from.mockImplementation((tableName: string) => {
      if (tableName === 'workspace_api_keys') return mockApiKeyQuery;
      if (tableName === 'workspace_default_permissions')
        return mockDefaultPermissionsQuery;
      throw new Error(`Unexpected table: ${tableName}`);
    });

    const result = await validateApiKey(key);

    expect(result).not.toBeNull();
    expect(result?.wsId).toBe('ws-456');
    expect(result?.keyId).toBe('key-456');
    expect(result?.roleId).toBeNull();
    expect(result?.permissions).toHaveLength(2);
    expect(result?.permissions).toContain('manage_workspace_settings');
    expect(result?.permissions).toContain('manage_workspace_members');
    expect(mockDefaultPermissionsQuery.eq).toHaveBeenCalledWith(
      'member_type',
      'MEMBER'
    );
  });

  it('should return empty permissions when no role and no defaults', async () => {
    const { key } = generateApiKey();
    const hash = await hashApiKey(key);

    const keyRecord = {
      id: 'key-789',
      ws_id: 'ws-789',
      key_hash: hash,
      role_id: null,
      expires_at: null,
    };

    // Mock the API key lookup
    const mockApiKeyQuery = {
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          or: vi.fn().mockResolvedValue({
            data: [keyRecord],
            error: null,
          }),
        }),
      }),
    };

    // Mock default permissions query returning empty
    const mockDefaultPermissionsQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
    };
    mockDefaultPermissionsQuery.eq = vi.fn().mockImplementation((field) => {
      if (field === 'enabled') {
        return Promise.resolve({
          data: [],
          error: null,
        });
      }
      return mockDefaultPermissionsQuery;
    });

    // Use table-name-based mocking instead of call count
    mockSupabase.from.mockImplementation((tableName: string) => {
      if (tableName === 'workspace_api_keys') return mockApiKeyQuery;
      if (tableName === 'workspace_default_permissions')
        return mockDefaultPermissionsQuery;
      throw new Error(`Unexpected table: ${tableName}`);
    });

    const result = await validateApiKey(key);

    expect(result).not.toBeNull();
    expect(result?.permissions).toHaveLength(0);
    expect(mockDefaultPermissionsQuery.eq).toHaveBeenCalledWith(
      'member_type',
      'MEMBER'
    );
  });
});

describe('Permission Helpers', () => {
  const mockContext: WorkspaceContext = {
    wsId: 'ws-123',
    keyId: 'key-123',
    roleId: 'role-123',
    permissions: [
      'manage_workspace_settings',
      'ai_chat',
      'manage_workspace_members',
    ],
  };

  describe('hasPermission', () => {
    it('should return true for existing permission', () => {
      expect(hasPermission(mockContext, 'ai_chat')).toBe(true);
    });

    it('should return false for non-existing permission', () => {
      expect(hasPermission(mockContext, 'manage_finance' as never)).toBe(false);
    });

    it('does not let admin imply manage_subscription', () => {
      const adminContext = { ...mockContext, permissions: ['admin' as const] };
      expect(hasPermission(adminContext, 'manage_workspace_roles')).toBe(true);
      expect(hasPermission(adminContext, 'manage_subscription')).toBe(false);
      expect(
        hasPermission(
          { ...mockContext, permissions: ['admin', 'manage_subscription'] },
          'manage_subscription'
        )
      ).toBe(true);
    });

    it('does not let admin imply explicit-grant permissions', () => {
      const adminContext = { ...mockContext, permissions: ['admin' as const] };
      expect(hasPermission(adminContext, 'operate_mira_channels')).toBe(false);
      expect(hasPermission(adminContext, 'manage_mastermind')).toBe(false);
    });
  });

  describe('hasAnyPermission', () => {
    it('should return true if any permission exists', () => {
      expect(
        hasAnyPermission(mockContext, ['manage_finance' as never, 'ai_chat'])
      ).toBe(true);
    });

    it('should return false if no permissions exist', () => {
      expect(
        hasAnyPermission(mockContext, [
          'manage_finance' as never,
          'delete_workspace' as never,
        ])
      ).toBe(false);
    });
  });

  describe('hasAllPermissions', () => {
    it('should return true if all permissions exist', () => {
      expect(
        hasAllPermissions(mockContext, ['manage_workspace_settings', 'ai_chat'])
      ).toBe(true);
    });

    it('should return false if some permissions missing', () => {
      expect(
        hasAllPermissions(mockContext, [
          'manage_workspace_settings',
          'manage_finance' as never,
        ])
      ).toBe(false);
    });
  });
});
