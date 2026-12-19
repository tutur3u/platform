import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(),
  getSecrets: vi.fn(),
  permissions: vi.fn(),
}));

vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@tuturuuu/icons', () => ({ Info: () => null }));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getSecrets: mocks.getSecrets,
}));
vi.mock('@/lib/workspace', () => ({
  getContactsWorkspacePermissions: mocks.permissions,
}));
vi.mock('@/lib/parent-portal-access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/parent-portal-access')>()),
  isEasyParentPortalEnabledForWorkspace: mocks.enabled,
}));
// The page is called directly, so the wrapper only has to exist.
vi.mock('@/components/workspace-wrapper', () => ({
  default: () => null,
}));
vi.mock('@/components/feature-gate/workspace-feature-gate', () => ({
  WorkspaceFeatureForbiddenGate: function Forbidden() {
    return null;
  },
  WorkspaceFeatureNoticeGate: function Notice() {
    return null;
  },
}));
vi.mock('./parent-portal-client', () => ({
  ParentPortalClient: function Client() {
    return null;
  },
}));

const staff = {
  containsPermission: (permission: string) =>
    [
      'manage_users',
      'view_users_private_info',
      'view_user_groups_reports',
    ].includes(permission),
};

type Rendered = ReactElement<{
  children?: ReactElement | ReactElement[];
  [key: string]: unknown;
}>;

async function render(isPersonal = false) {
  const { default: Page } = await import('./page');
  const gates =
    await import('@/components/feature-gate/workspace-feature-gate');
  const { ParentPortalClient } = await import('./parent-portal-client');
  const wrapper = (await Page({
    params: Promise.resolve({ locale: 'en', wsId: 'ws-easy' }),
  })) as ReactElement<{
    children: (args: {
      isPersonal: boolean;
      wsId: string;
    }) => Promise<Rendered>;
  }>;
  const element = await wrapper.props.children({
    isPersonal,
    wsId: 'ws-easy',
  });
  return { element, gates, ParentPortalClient };
}

describe('parent portal page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.permissions.mockResolvedValue(staff);
    mocks.getSecrets.mockResolvedValue([
      { name: 'ENABLE_EDUCATION', value: 'true' },
    ]);
    mocks.enabled.mockResolvedValue(true);
  });

  it('shows a disabled notice, not an empty family list, when the portal is off', async () => {
    mocks.enabled.mockResolvedValue(false);
    const { element, gates } = await render();

    expect(element.type).toBe(gates.WorkspaceFeatureNoticeGate);
    expect(element.props).toMatchObject({
      description: 'disabled_description',
      title: 'disabled_title',
    });
    expect(mocks.enabled).toHaveBeenCalledWith({
      isPersonal: false,
      permissions: staff,
      secrets: [{ name: 'ENABLE_EDUCATION', value: 'true' }],
      wsId: 'ws-easy',
    });
  });

  it('renders the staff client only for an enabled workspace', async () => {
    const { element, ParentPortalClient } = await render();
    const [, body] = element.props.children as ReactElement<{
      children: ReactElement<{ wsId: string }>;
    }>[];

    expect(body?.props.children.type).toBe(ParentPortalClient);
    expect(body?.props.children.props.wsId).toBe('ws-easy');
  });

  it('tells staff without any item permission they have no access, not that the portal is off', async () => {
    mocks.permissions.mockResolvedValue({
      containsPermission: (permission: string) =>
        ['manage_users', 'view_users_private_info'].includes(permission),
    });
    const { element, gates } = await render();
    expect(element.type).toBe(gates.WorkspaceFeatureForbiddenGate);
    expect(element.props).toMatchObject({
      description: 'no_access_description',
      title: 'no_access_title',
    });
    expect(mocks.enabled).not.toHaveBeenCalled();
  });

  it('keeps the permission and personal-workspace gates ahead of the enablement check', async () => {
    mocks.permissions.mockResolvedValue({ containsPermission: () => false });
    const denied = await render();
    expect(denied.element.type).toBe(
      denied.gates.WorkspaceFeatureForbiddenGate
    );

    const personal = await render(true);
    expect(personal.element.type).toBe(
      personal.gates.WorkspaceFeatureNoticeGate
    );
    expect(personal.element.props).toMatchObject({
      description: 'personal_description',
    });
    expect(mocks.enabled).not.toHaveBeenCalled();
  });
});
