// @vitest-environment node
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ROOT_CREATOR_ID = 'f152b948-2262-4a7d-85d2-9c17009f98c9';
const ROOT_MEMBER_VIEWER_ID = '11111111-1111-4111-8111-000000000001';
const ROOT_GUEST_ID = '11111111-1111-4111-8111-000000000002';
const NON_ADMIN_ID = '11111111-1111-4111-8111-000000000003';

interface FixtureState {
  sessionUser: { id: string; email?: string } | null;
  memberships: Record<string, 'MEMBER' | 'GUEST' | null>;
  rolePermissions: Record<string, string[]>;
  defaultPermissions: Record<string, string[]>;
}

const fixture: FixtureState = {
  sessionUser: null,
  memberships: {},
  rolePermissions: {},
  defaultPermissions: {},
};

function createSyntheticAdminClient() {
  return {
    schema(schemaName: string) {
      return {
        async rpc(
          fnName: string,
          args: { p_ws_id: string; p_user_id: string }
        ) {
          if (
            schemaName === 'private' &&
            fnName === 'workspace_active_role_permissions' &&
            args.p_ws_id === ROOT_WORKSPACE_ID
          ) {
            return {
              data: fixture.rolePermissions[args.p_user_id] ?? [],
              error: null,
            };
          }
          return {
            data: null,
            error: { code: 'PGRST202', message: 'missing' },
          };
        },
      };
    },
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const builder = {
        select() {
          return builder;
        },
        eq(column: string, value: unknown) {
          filters[column] = value;
          return builder;
        },
        async single() {
          if (table === 'workspaces' && filters.id === ROOT_WORKSPACE_ID) {
            return {
              data: { creator_id: ROOT_CREATOR_ID },
              error: null,
            };
          }
          return {
            data: null,
            error: { code: 'PGRST116', message: 'not found' },
          };
        },
        async maybeSingle() {
          if (
            table === 'workspace_members' &&
            filters.ws_id === ROOT_WORKSPACE_ID
          ) {
            const memberType = fixture.memberships[String(filters.user_id)];
            return {
              data: memberType ? { type: memberType } : null,
              error: null,
            };
          }
          return { data: null, error: null };
        },
        then(
          resolve: (value: { data: unknown[]; error: null }) => unknown,
          reject?: (reason: unknown) => unknown
        ) {
          if (
            table === 'workspace_default_permissions' &&
            filters.ws_id === ROOT_WORKSPACE_ID
          ) {
            const perms =
              fixture.defaultPermissions[String(filters.member_type)] ?? [];
            return Promise.resolve({
              data: perms.map((permission) => ({ permission })),
              error: null,
            }).then(resolve, reject);
          }
          return Promise.resolve({ data: [], error: null }).then(
            resolve,
            reject
          );
        },
      };
      return builder;
    },
  };
}

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: async () => fixture.sessionUser,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => createSyntheticAdminClient(),
}));

import { authorizeInfrastructureAdminRequest } from '@/lib/infrastructure-admin-access';

describe('deployments admin gate with real getPermissions evaluation', () => {
  beforeEach(() => {
    fixture.sessionUser = null;
    fixture.memberships = {
      [ROOT_CREATOR_ID]: 'MEMBER',
      [ROOT_MEMBER_VIEWER_ID]: 'MEMBER',
      [ROOT_GUEST_ID]: 'GUEST',
      [NON_ADMIN_ID]: null,
    };
    fixture.rolePermissions = {
      [ROOT_CREATOR_ID]: [],
      [ROOT_MEMBER_VIEWER_ID]: ['view_infrastructure'],
      [ROOT_GUEST_ID]: ['view_infrastructure'],
      [NON_ADMIN_ID]: [],
    };
    fixture.defaultPermissions = {
      GUEST: ['view_infrastructure'],
      MEMBER: [],
    };
  });

  it('allows the root workspace creator even without explicit role rows', async () => {
    fixture.sessionUser = { id: ROOT_CREATOR_ID, email: 'owner@tuturuuu.com' };

    const viewer = await authorizeInfrastructureAdminRequest(
      'view_infrastructure'
    );
    const operator = await authorizeInfrastructureAdminRequest(
      'manage_workspace_roles'
    );

    expect(viewer.ok).toBe(true);
    expect(operator.ok).toBe(true);
    if (viewer.ok) {
      expect(viewer.user.id).toBe(ROOT_CREATOR_ID);
      expect(viewer.permissions?.membershipType).toBe('MEMBER');
      expect(
        viewer.permissions?.containsPermission('view_infrastructure')
      ).toBe(true);
    }
  });

  it('allows a root MEMBER granted view_infrastructure as viewer only', async () => {
    fixture.sessionUser = {
      id: ROOT_MEMBER_VIEWER_ID,
      email: 'staff@tuturuuu.com',
    };

    const viewer = await authorizeInfrastructureAdminRequest(
      'view_infrastructure'
    );
    const operator = await authorizeInfrastructureAdminRequest(
      'manage_workspace_roles'
    );

    expect(viewer.ok).toBe(true);
    expect(operator.ok).toBe(false);
  });

  it('denies a root GUEST even when default guest permissions include view_infrastructure', async () => {
    fixture.sessionUser = { id: ROOT_GUEST_ID, email: 'guest@example.com' };

    const viewer = await authorizeInfrastructureAdminRequest(
      'view_infrastructure'
    );

    expect(viewer.ok).toBe(false);
    if (!viewer.ok) expect(viewer.response.status).toBe(403);
  });

  it('denies a signed-in non-member of the root workspace', async () => {
    fixture.sessionUser = { id: NON_ADMIN_ID, email: 'user@example.com' };

    const viewer = await authorizeInfrastructureAdminRequest(
      'view_infrastructure'
    );

    expect(viewer.ok).toBe(false);
    if (!viewer.ok) expect(viewer.response.status).toBe(403);
  });

  it('denies a signed-out request with 401', async () => {
    fixture.sessionUser = null;

    const viewer = await authorizeInfrastructureAdminRequest(
      'view_infrastructure'
    );

    expect(viewer.ok).toBe(false);
    if (!viewer.ok) expect(viewer.response.status).toBe(401);
  });
});
