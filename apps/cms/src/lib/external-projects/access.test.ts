import { describe, expect, it, vi } from 'vitest';
import {
  hasCmsCommerceFinanceOverviewPermission,
  hasCmsCommerceInsightsPermission,
  hasCmsCommerceProductReadPermission,
  hasCmsCommerceStorefrontPublishPermission,
  hasCmsCommerceStorefrontReadPermission,
  hasCmsConnectedChatReadPermission,
  hasRootExternalProjectsAdminPermission,
  resolveWorkspaceExternalProjectBinding,
  sanitizeCmsBindingSettings,
} from './access';
import {
  EXTERNAL_PROJECT_CANONICAL_ID_SECRET,
  EXTERNAL_PROJECT_ENABLED_SECRET,
} from './constants';

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
}));

function permissionsWith(values: string[]) {
  return {
    containsPermission: vi.fn((permission: string) =>
      values.includes(permission)
    ),
  } as never;
}

describe('CMS commerce workspace permissions', () => {
  it('requires finance stats access for commerce overview', () => {
    expect(
      hasCmsCommerceFinanceOverviewPermission(
        permissionsWith(['publish_external_projects'])
      )
    ).toBe(false);
    expect(
      hasCmsCommerceFinanceOverviewPermission(
        permissionsWith(['view_finance_stats'])
      )
    ).toBe(true);
  });

  it('requires catalog and stock access for product reads', () => {
    expect(
      hasCmsCommerceProductReadPermission(
        permissionsWith(['view_inventory_catalog'])
      )
    ).toBe(false);
    expect(
      hasCmsCommerceProductReadPermission(
        permissionsWith(['view_inventory_catalog', 'view_inventory_stock'])
      )
    ).toBe(true);
    expect(
      hasCmsCommerceProductReadPermission(permissionsWith(['manage_inventory']))
    ).toBe(true);
  });

  it('separates storefront read and publish permissions', () => {
    expect(
      hasCmsCommerceStorefrontReadPermission(
        permissionsWith(['view_inventory_catalog'])
      )
    ).toBe(true);
    expect(
      hasCmsCommerceStorefrontPublishPermission(
        permissionsWith(['view_inventory_catalog'])
      )
    ).toBe(false);
    expect(
      hasCmsCommerceStorefrontPublishPermission(
        permissionsWith(['manage_inventory_catalog'])
      )
    ).toBe(true);
    expect(
      hasCmsCommerceStorefrontPublishPermission(
        permissionsWith(['manage_inventory'])
      )
    ).toBe(true);
  });

  it('allows insights through analytics or product read permissions', () => {
    expect(
      hasCmsCommerceInsightsPermission(
        permissionsWith(['publish_external_projects'])
      )
    ).toBe(false);
    expect(
      hasCmsCommerceInsightsPermission(
        permissionsWith(['view_inventory_analytics'])
      )
    ).toBe(true);
    expect(
      hasCmsCommerceInsightsPermission(
        permissionsWith(['view_inventory_catalog', 'view_inventory_stock'])
      )
    ).toBe(true);
  });
});

describe('CMS binding reads', () => {
  const secrets = [
    { name: EXTERNAL_PROJECT_ENABLED_SECRET, value: 'true' },
    { name: EXTERNAL_PROJECT_CANONICAL_ID_SECRET, value: 'project-1' },
  ];

  function readBinding(binding: { data: unknown; error: unknown }) {
    const results: Record<string, { data: unknown; error: unknown }> = {
      canonical_external_projects: {
        data: { adapter: 'yoola', id: 'project-1', is_active: true },
        error: null,
      },
      workspace_external_project_bindings: binding,
      workspace_secrets: { data: secrets, error: null },
    };
    const from = (table: string) => {
      const query = {
        eq: () => query,
        in: async () => results[table],
        maybeSingle: async () => results[table],
        select: () => query,
      };
      return query;
    };
    return resolveWorkspaceExternalProjectBinding('ws-1', { from } as never);
  }

  it('fails when the binding cannot be read', async () => {
    await expect(
      readBinding({ data: null, error: { message: 'timeout' } })
    ).rejects.toThrow('timeout');
  });

  it('keeps a disabled binding disabled', async () => {
    const binding = await readBinding({
      data: {
        canonical_project_id: 'project-1',
        is_enabled: false,
        settings: null,
      },
      error: null,
    });

    expect(binding.enabled).toBe(false);
  });

  it('uses the legacy settings only without a binding row', async () => {
    const binding = await readBinding({ data: null, error: null });

    expect(binding).toMatchObject({ canonical_id: 'project-1', enabled: true });
  });
});

describe('CMS binding serialization', () => {
  it('removes connected-chat configuration from general studio payloads', () => {
    expect(
      sanitizeCmsBindingSettings({
        chat: {
          bridgeBaseUrl: 'https://bridge.example.com',
          enabled: true,
        },
        cmsSite: { template: { kind: 'standard-site', version: 1 } },
      })
    ).toEqual({
      cmsSite: { template: { kind: 'standard-site', version: 1 } },
    });
  });
});

describe('CMS connected chat permissions', () => {
  it('allows chat viewers without granting general project editing access', () => {
    expect(
      hasCmsConnectedChatReadPermission(permissionsWith(['view_chat']))
    ).toBe(true);
    expect(
      hasCmsConnectedChatReadPermission(
        permissionsWith(['publish_external_projects'])
      )
    ).toBe(false);
  });
});

describe('CMS root administration', () => {
  it('requires the CMS permission rather than role administration', () => {
    expect(
      hasRootExternalProjectsAdminPermission(
        permissionsWith(['manage_workspace_roles'])
      )
    ).toBe(false);
    expect(
      hasRootExternalProjectsAdminPermission(
        permissionsWith(['manage_external_projects'])
      )
    ).toBe(true);
    expect(hasRootExternalProjectsAdminPermission(null)).toBe(false);
  });
});
