import type { PermissionId } from '@tuturuuu/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  extras: true,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('./education-extras', () => ({
  get CONTACTS_EDUCATION_EXTRAS() {
    return mocks.extras;
  },
}));

import {
  canAccessStaffParentPortal,
  canManageParentPortal,
  EASY_PARENT_PORTAL_PARTNER,
  ENABLE_EDUCATION_SECRET,
  isEasyParentPortalEnabledForWorkspace,
  isEducationSecretEnabled,
} from './parent-portal-access';

function makePermissions(granted: PermissionId[]) {
  const allowed = new Set(granted);
  return {
    containsPermission: (permission: PermissionId) => allowed.has(permission),
  };
}

function makePartnerClient(result: {
  data: { enabled?: boolean | null } | null;
  error: { code?: string; message?: string } | null;
}) {
  const maybeSingle = vi.fn().mockResolvedValue(result);
  const eqEnabled = vi.fn(() => ({ maybeSingle }));
  const eqWsId = vi.fn(() => ({ eq: eqEnabled }));
  const eqPartner = vi.fn(() => ({ eq: eqWsId }));
  const select = vi.fn(() => ({ eq: eqPartner }));
  const from = vi.fn(() => ({ select }));
  const schema = vi.fn(() => ({ from }));
  const createAdmin = vi.fn().mockResolvedValue({ schema });

  return {
    createAdmin,
    eqEnabled,
    eqPartner,
    eqWsId,
    from,
    maybeSingle,
    schema,
    select,
  };
}

describe('canAccessStaffParentPortal', () => {
  it('requires manage_users, view_users_private_info and one item kind', () => {
    expect(
      canAccessStaffParentPortal(
        makePermissions([
          'manage_users',
          'view_users_private_info',
          'view_user_groups_reports',
          'view_user_groups_reports',
        ])
      )
    ).toBe(true);
    expect(canAccessStaffParentPortal(makePermissions(['manage_users']))).toBe(
      false
    );
    expect(
      canAccessStaffParentPortal(makePermissions(['view_users_private_info']))
    ).toBe(false);
    expect(canAccessStaffParentPortal(makePermissions([]))).toBe(false);
    expect(
      canAccessStaffParentPortal(
        makePermissions(['manage_users', 'view_users_private_info'])
      )
    ).toBe(false);
    for (const kind of [
      'view_user_groups_reports',
      'view_user_groups_scores',
      'view_invoices',
    ] as const) {
      expect(
        canAccessStaffParentPortal(
          makePermissions(['manage_users', 'view_users_private_info', kind])
        )
      ).toBe(true);
    }
    expect(canAccessStaffParentPortal(undefined)).toBe(false);
    expect(canAccessStaffParentPortal(null)).toBe(false);
  });

  it('admits staff who email reports, for a kind they can see', () => {
    const teacher = makePermissions([
      'send_user_group_report_emails',
      'view_user_groups_reports',
    ]);
    expect(canAccessStaffParentPortal(teacher)).toBe(true);
    expect(canManageParentPortal(teacher)).toBe(false);
    expect(
      canAccessStaffParentPortal(
        makePermissions([
          'send_user_group_post_emails',
          'view_user_groups_posts',
        ])
      )
    ).toBe(true);
    // Emailing one kind gives no way to another, and seeing is not sending.
    expect(
      canAccessStaffParentPortal(
        makePermissions([
          'send_user_group_post_emails',
          'view_user_groups_reports',
        ])
      )
    ).toBe(false);
    expect(
      canAccessStaffParentPortal(makePermissions(['view_user_groups_reports']))
    ).toBe(false);
    mocks.extras = false;
    expect(canAccessStaffParentPortal(teacher)).toBe(false);
    mocks.extras = true;
  });
});

describe('isEducationSecretEnabled', () => {
  it('accepts exactly one ENABLE_EDUCATION row set to true', () => {
    expect(
      isEducationSecretEnabled([
        { name: ENABLE_EDUCATION_SECRET, value: 'true' },
      ])
    ).toBe(true);
    expect(
      isEducationSecretEnabled([
        { name: ENABLE_EDUCATION_SECRET, value: ' TRUE ' },
      ])
    ).toBe(true);
  });

  it('fails closed when missing, disabled, or duplicated', () => {
    expect(isEducationSecretEnabled([])).toBe(false);
    expect(isEducationSecretEnabled(null)).toBe(false);
    expect(
      isEducationSecretEnabled([
        { name: ENABLE_EDUCATION_SECRET, value: 'false' },
      ])
    ).toBe(false);
    expect(
      isEducationSecretEnabled([
        { name: ENABLE_EDUCATION_SECRET, value: 'true' },
        { name: ENABLE_EDUCATION_SECRET, value: 'true' },
      ])
    ).toBe(false);
    expect(
      isEducationSecretEnabled([
        { name: ENABLE_EDUCATION_SECRET, value: 'true' },
        { name: ENABLE_EDUCATION_SECRET, value: 'false' },
      ])
    ).toBe(false);
  });
});

describe('isEasyParentPortalEnabledForWorkspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns true only when the team workspace is education-enabled, staff is permitted, and EASY is enabled', async () => {
    const client = makePartnerClient({ data: { enabled: true }, error: null });
    const enabled = await isEasyParentPortalEnabledForWorkspace(
      {
        isPersonal: false,
        permissions: makePermissions([
          'manage_users',
          'view_users_private_info',
          'view_user_groups_reports',
        ]),
        secrets: [{ name: ENABLE_EDUCATION_SECRET, value: 'true' }],
        wsId: 'ws-easy',
      },
      { createAdminClient: client.createAdmin }
    );

    expect(enabled).toBe(true);
    expect(client.createAdmin).toHaveBeenCalledWith({ noCookie: true });
    expect(client.schema).toHaveBeenCalledWith('private');
    expect(client.from).toHaveBeenCalledWith('parent_portal_partners');
    expect(client.select).toHaveBeenCalledWith('enabled');
    expect(client.eqPartner).toHaveBeenCalledWith(
      'partner',
      EASY_PARENT_PORTAL_PARTNER
    );
    expect(client.eqWsId).toHaveBeenCalledWith('ws_id', 'ws-easy');
    expect(client.eqEnabled).toHaveBeenCalledWith('enabled', true);
  });

  it('hides from unrelated workspaces with no EASY partner row', async () => {
    const client = makePartnerClient({ data: null, error: null });

    await expect(
      isEasyParentPortalEnabledForWorkspace(
        {
          isPersonal: false,
          permissions: makePermissions([
            'manage_users',
            'view_users_private_info',
            'view_user_groups_reports',
          ]),
          secrets: [{ name: ENABLE_EDUCATION_SECRET, value: 'true' }],
          wsId: 'ws-unrelated',
        },
        { createAdminClient: client.createAdmin }
      )
    ).resolves.toBe(false);
  });

  it('hides when the partner row is not enabled', async () => {
    const client = makePartnerClient({ data: { enabled: false }, error: null });

    await expect(
      isEasyParentPortalEnabledForWorkspace(
        {
          isPersonal: false,
          permissions: makePermissions([
            'manage_users',
            'view_users_private_info',
            'view_user_groups_reports',
          ]),
          secrets: [{ name: ENABLE_EDUCATION_SECRET, value: 'true' }],
          wsId: 'ws-easy-disabled',
        },
        { createAdminClient: client.createAdmin }
      )
    ).resolves.toBe(false);
  });

  it.each([
    [
      'personal workspace',
      {
        isPersonal: true,
        permissions: makePermissions([
          'manage_users',
          'view_users_private_info',
          'view_user_groups_reports',
        ]),
        secrets: [{ name: ENABLE_EDUCATION_SECRET, value: 'true' }],
        wsId: 'ws-personal',
      },
    ],
    [
      'missing view_users_private_info',
      {
        isPersonal: false,
        permissions: makePermissions(['manage_users']),
        secrets: [{ name: ENABLE_EDUCATION_SECRET, value: 'true' }],
        wsId: 'ws-easy',
      },
    ],
    [
      'missing manage_users',
      {
        isPersonal: false,
        permissions: makePermissions(['view_users_private_info']),
        secrets: [{ name: ENABLE_EDUCATION_SECRET, value: 'true' }],
        wsId: 'ws-easy',
      },
    ],
    [
      'missing ENABLE_EDUCATION secret',
      {
        isPersonal: false,
        permissions: makePermissions([
          'manage_users',
          'view_users_private_info',
          'view_user_groups_reports',
        ]),
        secrets: [],
        wsId: 'ws-easy',
      },
    ],
    [
      'empty workspace id',
      {
        isPersonal: false,
        permissions: makePermissions([
          'manage_users',
          'view_users_private_info',
          'view_user_groups_reports',
        ]),
        secrets: [{ name: ENABLE_EDUCATION_SECRET, value: 'true' }],
        wsId: '   ',
      },
    ],
  ])('skips the database lookup and hides for %s', async (_label, input) => {
    const client = makePartnerClient({ data: { enabled: true }, error: null });

    await expect(
      isEasyParentPortalEnabledForWorkspace(input, {
        createAdminClient: client.createAdmin,
      })
    ).resolves.toBe(false);
    expect(client.createAdmin).not.toHaveBeenCalled();
  });

  it('fails closed on lookup errors without throwing', async () => {
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const client = makePartnerClient({
      data: null,
      error: { code: '42P01', message: 'relation does not exist' },
    });

    await expect(
      isEasyParentPortalEnabledForWorkspace(
        {
          isPersonal: false,
          permissions: makePermissions([
            'manage_users',
            'view_users_private_info',
            'view_user_groups_reports',
          ]),
          secrets: [{ name: ENABLE_EDUCATION_SECRET, value: 'true' }],
          wsId: 'ws-easy',
        },
        { createAdminClient: client.createAdmin }
      )
    ).resolves.toBe(false);

    errorSpy.mockRestore();
  });

  it('fails closed when the admin client rejects', async () => {
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const createAdmin = vi.fn().mockRejectedValue(new Error('offline'));

    await expect(
      isEasyParentPortalEnabledForWorkspace(
        {
          isPersonal: false,
          permissions: makePermissions([
            'manage_users',
            'view_users_private_info',
            'view_user_groups_reports',
          ]),
          secrets: [{ name: ENABLE_EDUCATION_SECRET, value: 'true' }],
          wsId: 'ws-easy',
        },
        { createAdminClient: createAdmin }
      )
    ).resolves.toBe(false);

    errorSpy.mockRestore();
  });

  it('uses the default no-cookie admin client when no override is supplied', async () => {
    const client = makePartnerClient({ data: { enabled: true }, error: null });
    mocks.createAdminClient.mockImplementation(client.createAdmin);

    await expect(
      isEasyParentPortalEnabledForWorkspace({
        isPersonal: false,
        permissions: makePermissions([
          'manage_users',
          'view_users_private_info',
          'view_user_groups_reports',
        ]),
        secrets: [{ name: ENABLE_EDUCATION_SECRET, value: 'true' }],
        wsId: 'ws-easy',
      })
    ).resolves.toBe(true);
    expect(mocks.createAdminClient).toHaveBeenCalledWith({ noCookie: true });
  });
});
