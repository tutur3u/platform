import { describe, expect, it } from 'vitest';
import {
  createResourceGrantInputSchema,
  isResourceGrantExpiringSoon,
  RESOURCE_GRANT_INTERNAL_WORKSPACE_ID,
  resourceGrantExpiryIssue,
  resourceGrantRoleSatisfies,
  resourceGrantStatus,
  updateResourceGrantInputSchema,
} from './resource-grants';
import {
  classifyResourceGrantWriteError,
  hasResourceGrant,
  insertResourceGrant,
  isMissingResourceGrantSchema,
  readOwnedResourceGrants,
} from './resource-grants-server';

const NOW = new Date('2026-12-06T00:00:00Z');
const PARTNER = '6b3a2d8e-1f4c-4a5b-9c7d-2e8f0a1b3c4d';
const day = 86_400_000;
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

describe('resource grant roles', () => {
  it('orders owner > editor > reviewer > viewer', () => {
    expect(resourceGrantRoleSatisfies('owner', 'editor')).toBe(true);
    expect(resourceGrantRoleSatisfies('reviewer', 'viewer')).toBe(true);
    expect(resourceGrantRoleSatisfies('reviewer', 'editor')).toBe(false);
  });

  it('never passes an unknown role or minimum', () => {
    expect(resourceGrantRoleSatisfies('admin', 'viewer')).toBe(false);
    expect(resourceGrantRoleSatisfies('owner', 'superuser')).toBe(false);
  });
});

describe('resource grant expiry', () => {
  it('requires an expiry for partner workspaces only', () => {
    expect(resourceGrantExpiryIssue(PARTNER, null, NOW)).toBe(
      'expiry_required'
    );
    expect(
      resourceGrantExpiryIssue(RESOURCE_GRANT_INTERNAL_WORKSPACE_ID, null, NOW)
    ).toBeNull();
  });

  it('bounds the expiry to the future and 366 days', () => {
    expect(resourceGrantExpiryIssue(PARTNER, at(-1), NOW)).toBe(
      'expiry_in_past'
    );
    expect(resourceGrantExpiryIssue(PARTNER, at(366 * day), NOW)).toBeNull();
    expect(resourceGrantExpiryIssue(PARTNER, at(367 * day), NOW)).toBe(
      'expiry_too_far'
    );
    expect(resourceGrantExpiryIssue(PARTNER, 'soon', NOW)).toBe(
      'expiry_in_past'
    );
  });

  it('derives status from revocation, then expiry', () => {
    expect(
      resourceGrantStatus({ expiresAt: at(day), revokedAt: null }, NOW)
    ).toBe('active');
    expect(
      resourceGrantStatus({ expiresAt: at(0), revokedAt: null }, NOW)
    ).toBe('expired');
    expect(
      resourceGrantStatus({ expiresAt: at(day), revokedAt: at(-1) }, NOW)
    ).toBe('revoked');
  });

  it('warns about active grants ending within 14 days', () => {
    const soon = (expiresAt: string | null, revokedAt: string | null = null) =>
      isResourceGrantExpiringSoon({ expiresAt, revokedAt }, NOW);
    expect(soon(at(14 * day))).toBe(true);
    expect(soon(at(14 * day + 1))).toBe(false);
    expect(soon(null)).toBe(false);
    expect(soon(at(0))).toBe(false);
    expect(soon(at(day), at(-1))).toBe(false);
  });
});

describe('resource grant input schemas', () => {
  const valid = {
    resourceType: 'research_project',
    resourceId: 'lumen',
    granteeWsId: PARTNER,
    role: 'viewer',
    expiresAt: at(day),
  };

  it('accepts a well-formed grant', () => {
    expect(createResourceGrantInputSchema.safeParse(valid).success).toBe(true);
  });

  it.each([
    { ...valid, resourceType: 'drive_file' },
    { ...valid, resourceId: '../etc' },
    { ...valid, resourceId: 'a'.repeat(129) },
    { ...valid, role: 'admin' },
    { ...valid, granteeWsId: 'nope' },
    { ...valid, ownerWsId: PARTNER },
    { ...valid, createdBy: PARTNER },
  ])('rejects %o', (input) => {
    expect(createResourceGrantInputSchema.safeParse(input).success).toBe(false);
  });

  it('lets updates touch only role and expiry', () => {
    expect(
      updateResourceGrantInputSchema.safeParse({ role: 'editor' }).success
    ).toBe(true);
    expect(updateResourceGrantInputSchema.safeParse({}).success).toBe(false);
    expect(
      updateResourceGrantInputSchema.safeParse({ granteeWsId: PARTNER }).success
    ).toBe(false);
    expect(
      updateResourceGrantInputSchema.safeParse({ revokedAt: null }).success
    ).toBe(false);
  });
});

// A chainable stand-in for the service-role client: every builder call
// returns itself and awaiting it yields `result`.
function fakeAdmin(
  result: { data: unknown; error: unknown },
  calls: unknown[][] = []
) {
  const chain: Record<string, unknown> = {};
  for (const name of [
    'select',
    'eq',
    'in',
    'is',
    'order',
    'limit',
    'insert',
    'update',
  ])
    chain[name] = (...args: unknown[]) => (calls.push([name, ...args]), chain);
  chain.maybeSingle = chain.single = () => Promise.resolve(result);
  chain.then = (resolve: (value: unknown) => unknown) => resolve(result);
  return {
    schema: (name: string) => (
      calls.push(['schema', name]),
      {
        from: (table: string) => (calls.push(['from', table]), chain),
        rpc: (fn: string, args: unknown) => (
          calls.push(['rpc', fn, args]),
          Promise.resolve(result)
        ),
      }
    ),
  } as never;
}

describe('resource grant server access', () => {
  it.each(['42P01', 'PGRST205', 'PGRST106', 'PGRST202', '42883'])(
    'treats %s as the pre-migration schema',
    async (code) => {
      expect(isMissingResourceGrantSchema({ code })).toBe(true);
      const read = await readOwnedResourceGrants(
        fakeAdmin({ data: null, error: { code } }),
        {
          ownerWsId: PARTNER,
          resourceType: 'research_project',
          resourceId: 'x',
        }
      );
      expect(read).toEqual({ available: false, data: [], error: null });
    }
  );

  it('surfaces other read errors', async () => {
    const read = await readOwnedResourceGrants(
      fakeAdmin({ data: null, error: { code: '57014' } }),
      { ownerWsId: PARTNER, resourceType: 'research_project', resourceId: 'x' }
    );
    expect(read.available).toBe(true);
    expect(read.error).toEqual({ code: '57014' });
  });

  it('scopes owner reads to the owner workspace and live rows', async () => {
    const calls: unknown[][] = [];
    await readOwnedResourceGrants(fakeAdmin({ data: [], error: null }, calls), {
      ownerWsId: PARTNER,
      resourceType: 'research_project',
      resourceId: 'lumen',
    });
    expect(calls).toContainEqual(['schema', 'private']);
    expect(calls).toContainEqual(['eq', 'owner_ws_id', PARTNER]);
    expect(calls).toContainEqual(['is', 'revoked_at', null]);
  });

  it('stamps the actor on inserts', async () => {
    const calls: unknown[][] = [];
    const write = await insertResourceGrant(
      fakeAdmin({ data: { id: 'g' }, error: null }, calls),
      {
        actorId: 'actor',
        ownerWsId: PARTNER,
        resourceType: 'research_project',
        resourceId: 'lumen',
        granteeWsId: RESOURCE_GRANT_INTERNAL_WORKSPACE_ID,
        role: 'viewer',
        expiresAt: null,
      }
    );
    expect(write.ok).toBe(true);
    const insert = calls.find((call) => call[0] === 'insert');
    expect(insert?.[1]).toMatchObject({
      created_by: 'actor',
      owner_ws_id: PARTNER,
    });
  });

  it.each([
    ['23505', 'conflict'],
    ['42501', 'forbidden'],
    ['23514', 'invalid'],
    ['22023', 'invalid'],
    ['PGRST205', 'unavailable'],
    ['XX000', 'error'],
  ])('classifies %s as %s', (code, reason) => {
    expect(classifyResourceGrantWriteError({ code })).toBe(reason);
  });

  it('answers false from the check before the migration', async () => {
    const check = await hasResourceGrant(
      fakeAdmin({ data: null, error: { code: 'PGRST202' } }),
      {
        resourceType: 'research_project',
        ownerWsId: PARTNER,
        resourceId: 'lumen',
        granteeWsId: RESOURCE_GRANT_INTERNAL_WORKSPACE_ID,
        minRole: 'viewer',
      }
    );
    expect(check).toMatchObject({ available: false, data: false });
  });
});
