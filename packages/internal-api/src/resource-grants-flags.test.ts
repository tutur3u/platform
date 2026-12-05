import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { describe, expect, it, vi } from 'vitest';
import {
  hasResourceGrant,
  type ResourceGrantRow,
  readReceivedResourceGrants,
  readUserResourceGrantRole,
} from './resource-grants-server';

const GRANTEE = '6b3a2d8e-1f4c-4a5b-9c7d-2e8f0a1b3c4d';
const ON = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const OFF = '9d1c2b3a-4e5f-4a6b-8c7d-0e1f2a3b4c5d';

type Secrets = { data: unknown; error: unknown } | Error;

/** Chain that ignores filters and resolves to the configured result. */
function chain(result: () => Promise<unknown>): unknown {
  const proxy: unknown = new Proxy(
    {},
    {
      get: (_target, prop) =>
        prop === 'then'
          ? (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
              result().then(resolve, reject)
          : () => proxy,
    }
  );
  return proxy;
}

function fakeAdmin(options: {
  grants?: Partial<ResourceGrantRow>[];
  rpc?: unknown;
  secrets?: Secrets;
}) {
  return {
    schema: () => ({
      from: () =>
        chain(async () => ({ data: options.grants ?? [], error: null })),
      rpc: async () => ({ data: options.rpc ?? null, error: null }),
    }),
    from: () =>
      chain(async () => {
        if (options.secrets instanceof Error) throw options.secrets;
        return options.secrets ?? { data: [], error: null };
      }),
  } as unknown as TypedSupabaseClient;
}

const flag = (wsId: string, value: string | null = 'true') => ({
  ws_id: wsId,
  name: 'research_app',
  value,
});
const grant = (id: string, owner: string): Partial<ResourceGrantRow> => ({
  id,
  resource_type: 'research_project',
  resource_id: 'lumen',
  owner_ws_id: owner,
  grantee_ws_id: GRANTEE,
});
const ref = (ownerWsId: string) => ({
  resourceType: 'research_project' as const,
  ownerWsId,
  resourceId: 'lumen',
});

describe('owner workspace flag', () => {
  it('lists received grants only from owners with the flag on', async () => {
    const read = await readReceivedResourceGrants(
      fakeAdmin({
        grants: [grant('a', ON), grant('b', OFF)],
        secrets: { data: [flag(ON), flag(OFF, 'false')], error: null },
      }),
      { granteeWsId: GRANTEE, resourceTypes: ['research_project'] }
    );
    expect(read.data.map((row) => row.id)).toEqual(['a']);
  });

  it('lists nothing when the owner flags cannot be read', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const secrets of [
      { data: null, error: { code: '57014' } },
      new Error('network'),
    ]) {
      const read = await readReceivedResourceGrants(
        fakeAdmin({ grants: [grant('a', ON)], secrets }),
        { granteeWsId: GRANTEE, resourceTypes: ['research_project'] }
      );
      expect(read.data).toEqual([]);
    }
    spy.mockRestore();
  });

  it('treats a duplicated flag that is not all true as off', async () => {
    const read = await readReceivedResourceGrants(
      fakeAdmin({
        grants: [grant('a', ON)],
        secrets: { data: [flag(ON), flag(ON, 'no')], error: null },
      }),
      { granteeWsId: GRANTEE, resourceTypes: ['research_project'] }
    );
    expect(read.data).toEqual([]);
  });

  it('answers no access from the checks while the owner flag is off', async () => {
    const offSecrets = { data: [flag(OFF, null)], error: null };
    const check = await hasResourceGrant(
      fakeAdmin({ rpc: true, secrets: offSecrets }),
      { ...ref(OFF), granteeWsId: GRANTEE, minRole: 'viewer' }
    );
    expect(check.data).toBe(false);
    const role = await readUserResourceGrantRole(
      fakeAdmin({ rpc: 'editor', secrets: offSecrets }),
      { ...ref(OFF), userId: 'u' }
    );
    expect(role.data).toBeNull();
  });

  it('keeps access while the owner flag is on', async () => {
    const onSecrets = { data: [flag(ON)], error: null };
    const check = await hasResourceGrant(
      fakeAdmin({ rpc: true, secrets: onSecrets }),
      { ...ref(ON), granteeWsId: GRANTEE, minRole: 'viewer' }
    );
    expect(check.data).toBe(true);
    const role = await readUserResourceGrantRole(
      fakeAdmin({ rpc: 'editor', secrets: onSecrets }),
      { ...ref(ON), userId: 'u' }
    );
    expect(role.data).toBe('editor');
  });
});
