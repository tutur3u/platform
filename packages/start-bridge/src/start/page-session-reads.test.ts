import { beforeEach, describe, expect, it, vi } from 'vitest';

const USER = '46cb11ba-cf10-44db-9f66-d47a4fc9df14';
const WORKSPACE = 'd9c23fb9-4a0d-4708-bc72-264e02f3c75a';
const LOGIN = 'sb-project-auth-token';

let creator = USER;
let classes: unknown[] = [];
let failing = '';
let membership: { type: string } | null = null;
let permissions: string[] = [];
let reads: string[] = [];

/** A query that ignores its filters and answers for its table. */
function query(name: string, data: unknown) {
  reads.push(name);
  const answer = Promise.resolve(
    name === failing
      ? { data: null, error: new Error('Database unavailable') }
      : { data, error: null }
  );
  const chain: unknown = new Proxy(answer, {
    get(target, key) {
      if (key === 'then') return target.then.bind(target);
      return () => chain;
    },
  });
  return chain;
}

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: (table: string) =>
      query(
        table,
        {
          workspace_default_permissions: [{ permission: 'view_users' }],
          workspace_members: membership,
          workspace_user_linked_users: [
            { workspace_users: { workspace_user_groups_users: classes } },
          ],
          workspaces: { creator_id: creator, id: WORKSPACE },
        }[table]
      ),
    rpc: (name: string) => query(name, true),
    schema: () => ({ rpc: (name: string) => query(name, permissions) }),
  }),
  createClient: async () => {
    throw new Error('The page label must not resolve the caller again');
  },
}));

import {
  VERIFIED_PAGE_SESSION,
  type VerifiedPageSession,
} from '@tuturuuu/utils/verified-page-session';
import { withBridgeRequest } from '../server/request-context';
import { resolvePageScope } from './page-scope';

const session: VerifiedPageSession = {
  assurance: ['aal1', null],
  authorization: null,
  login: { name: LOGIN, values: ['one'] },
  sessionId: 'session',
  userId: USER,
};
const label = (workspace: string | undefined) =>
  withBridgeRequest(
    {
      locals: new Map([[VERIFIED_PAGE_SESSION, session]]),
      request: new Request('https://contacts.tuturuuu.com/', {
        headers: { cookie: `${LOGIN}=one` },
      }),
    },
    () => resolvePageScope(workspace)
  );

beforeEach(() => {
  classes = [];
  creator = USER;
  failing = '';
  membership = { type: 'MEMBER' };
  permissions = [];
  reads = [];
});

describe('database reads for the page label', () => {
  it('needs three for the workspace creator', async () => {
    expect((await label(WORKSPACE)).access).toMatch(/^[a-f0-9]{64}$/u);
    expect(reads.sort()).toEqual([
      'workspace_members',
      'workspace_user_linked_users',
      'workspaces',
    ]);
  });

  it('needs five for a member and six for one who manages roles', async () => {
    creator = 'someone-else';
    permissions = ['view_user_groups'];
    const member = await label(WORKSPACE);
    expect(reads.sort()).toEqual([
      'workspace_active_role_permissions',
      'workspace_default_permissions',
      'workspace_members',
      'workspace_user_linked_users',
      'workspaces',
    ]);
    reads = [];
    permissions = ['manage_workspace_roles'];
    expect((await label(WORKSPACE)).access).not.toBe(member.access);
    expect(reads).toHaveLength(6);
  });

  it('follows the classes of a person, in any order', async () => {
    const [one, two] = ['one', 'two'].map((group_id) => ({
      group_id,
      role: 'TEACHER',
    }));
    classes = [one, two];
    const both = await label(WORKSPACE);
    classes = [two, one];
    expect(await label(WORKSPACE)).toEqual(both);
    classes = [one];
    const removed = await label(WORKSPACE);
    expect(removed.session).toBe(both.session);
    expect(removed.access).not.toBe(both.access);
  });

  // A parent with only a parent link, or a learner who is only linked.
  describe('of a person outside the workspace', () => {
    beforeEach(() => {
      creator = 'someone-else';
      membership = null;
    });

    it('stays the same across loads and differs from a member', async () => {
      const first = await label(WORKSPACE);
      expect(first.access).toMatch(/^[a-f0-9]{64}$/u);
      expect(await label(WORKSPACE)).toEqual(first);
      membership = { type: 'GUEST' };
      const guest = await label(WORKSPACE);
      expect(guest.session).toBe(first.session);
      expect(guest.access).not.toBe(first.access);
    });

    it('follows the classes they are linked to', async () => {
      const first = await label(WORKSPACE);
      classes = [{ group_id: 'one', role: 'STUDENT' }];
      const linked = await label(WORKSPACE);
      expect(linked.session).toBe(first.session);
      expect(linked.access).not.toBe(first.access);
      expect(await label(WORKSPACE)).toEqual(linked);
    });

    it.each(['workspace_members', 'workspace_user_linked_users', 'workspaces'])(
      'never matches while %s cannot be read',
      async (table) => {
        const first = await label(WORKSPACE);
        failing = table;
        const labels = [await label(WORKSPACE), await label(WORKSPACE)];
        for (const { session } of labels) expect(session).toBe(first.session);
        expect(
          new Set([first, ...labels].map(({ access }) => access)).size
        ).toBe(3);
      }
    );
  });

  it('never matches for a member whose rights cannot be read', async () => {
    creator = 'someone-else';
    failing = 'workspace_default_permissions';
    const first = await label(WORKSPACE);
    expect((await label(WORKSPACE)).access).not.toBe(first.access);
  });

  it('needs none outside a workspace', async () => {
    expect((await label(undefined)).access).toMatch(/^[a-f0-9]{64}$/u);
    expect(reads).toEqual([]);
  });
});
