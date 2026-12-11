import { ROOT_LUMEN_SPACE_ID } from '@tuturuuu/wiki-core/source';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  context,
  created,
  defaultPut,
  request,
  rootId,
  setWikiFixture,
  wikiFixtureMocks,
} from './_wiki-route-test-fixtures';
import { POST as importPages } from './spaces/[space]/import/route';
import { PUT as putMember } from './spaces/[space]/members/route';
import { PUT as putPage } from './spaces/[space]/pages/route';
import {
  DELETE as archiveSpace,
  GET as getSpace,
  PATCH as updateSpace,
} from './spaces/[space]/route';
import { GET as getShareLink } from './spaces/[space]/share-link/route';
import { POST as createSpace, GET as listSpaces } from './spaces/route';

const mocks = wikiFixtureMocks();

const space = (id: string, slug: string, visibility: string) => ({
  id,
  slug,
  title: slug,
  visibility,
  ws_id: rootId,
  icon: null,
  description: '',
  share_token: null,
  archived_at: null,
  updated_at: created,
});

let creatorId: string;
let creatorLookupFails: boolean;
/**
 * Permissions from the actor's workspace roles; null fails the lookup and
 * 'missing' means the database does not expose the active-role function.
 */
let rolePermissions: string[] | 'missing' | null;

beforeEach(() => {
  creatorId = 'someone-else';
  creatorLookupFails = false;
  rolePermissions = [];
  setWikiFixture({
    spaces: [
      space('docs', 'public-docs', 'public'),
      space('handbook', 'handbook', 'workspace'),
    ],
    rpcStatus: ['unchanged'],
  });
  // The merged permission set, as getPermissions returns it for a member whose
  // only grant is the workspace default.
  mocks.getPermissions.mockResolvedValue({
    containsPermission: (permission: string) =>
      permission === 'manage_documents',
  });
  const wikiStore = mocks.transport.getMockImplementation();
  if (!wikiStore) throw new Error('Wiki fixture transport is missing');
  mocks.transport.mockImplementation(async (raw, init) => {
    switch (new URL(String(raw)).pathname.split('/').at(-1)) {
      case 'workspaces':
        return creatorLookupFails
          ? Response.json({ code: 'XX000' }, { status: 500 })
          : Response.json({ creator_id: creatorId });
      case 'workspace_active_role_permissions':
        if (rolePermissions === 'missing')
          return Response.json({ code: 'PGRST202' }, { status: 404 });
        return rolePermissions
          ? Response.json(rolePermissions)
          : Response.json({ code: 'XX000' }, { status: 500 });
      // Raw role rows that would qualify if anything fell back to them.
      case 'workspace_role_members':
        return Response.json([
          {
            workspace_roles: {
              workspace_role_permissions: [{ permission: 'manage_documents' }],
            },
          },
        ]);
      default:
        return wikiStore(raw, init);
    }
  });
});

const call = (
  path: string,
  options: { method?: string; body?: unknown } = {}
) => request(path, { ...options, workspace: rootId });
const docs = () => context('public-docs', rootId);

async function accessTo(slug: string) {
  const res = await getSpace(call(`spaces/${slug}`), context(slug, rootId));
  expect(res.status).toBe(200);
  return (await res.json()).space.access;
}

const wikiWrites = () =>
  mocks.transport.mock.calls.filter(
    ([url, init]) =>
      /\/(rpc\/)?wiki_/.test(String(url)) &&
      !['GET', 'HEAD'].includes(init?.method ?? 'GET')
  );

const full = { canRead: true, canEdit: true, canManage: true };
const readOnly = { canRead: true, canEdit: false, canManage: false };

describe('public docs space with only a default manage_documents grant', () => {
  it('stays readable but not editable or manageable', async () => {
    await expect(accessTo('public-docs')).resolves.toEqual(readOnly);
  });

  it.each([
    [
      'edit a page',
      () =>
        putPage(
          call('spaces/public-docs/pages', { method: 'PUT', body: defaultPut }),
          docs()
        ),
    ],
    [
      'import pages',
      () =>
        importPages(
          call('spaces/public-docs/import', { method: 'POST', body: {} }),
          docs()
        ),
    ],
    [
      'change visibility',
      () =>
        updateSpace(
          call('spaces/public-docs', {
            method: 'PATCH',
            body: { visibility: 'workspace' },
          }),
          docs()
        ),
    ],
    [
      'issue a share link',
      () =>
        updateSpace(
          call('spaces/public-docs', {
            method: 'PATCH',
            body: { share_link: true },
          }),
          docs()
        ),
    ],
    [
      'read the share link',
      () => getShareLink(call('spaces/public-docs/share-link'), docs()),
    ],
    [
      'grant themselves a space role',
      () =>
        putMember(
          call('spaces/public-docs/members', {
            method: 'PUT',
            body: {
              user_id: '5e5a060e-0000-4000-8000-000000000000',
              role: 'admin',
            },
          }),
          docs()
        ),
    ],
    [
      'archive the space',
      () =>
        archiveSpace(call('spaces/public-docs', { method: 'DELETE' }), docs()),
    ],
    [
      'create the space',
      () =>
        createSpace(
          call('spaces', {
            method: 'POST',
            body: { slug: 'public-docs', title: 'Docs', visibility: 'public' },
          }),
          docs()
        ),
    ],
  ])('cannot %s', async (_label, attempt) => {
    const res = await attempt();
    expect(res.status).toBe(403);
    expect(wikiWrites()).toEqual([]);
  });

  it('leaves every other space under the default grant', async () => {
    await expect(accessTo('handbook')).resolves.toEqual(full);
  });
});

describe('public docs space with an explicit grant', () => {
  const managerOnly = { canRead: true, canEdit: false, canManage: true };
  it.each([
    ['a manage_documents role', ['manage_documents']],
    ['an admin role', ['admin']],
  ])(
    'inherits management through %s without direct edit or import',
    async (_label, granted) => {
      rolePermissions = granted;
      await expect(accessTo('public-docs')).resolves.toEqual(managerOnly);
      expect(
        (
          await putPage(
            call('spaces/public-docs/pages', {
              method: 'PUT',
              body: defaultPut,
            }),
            docs()
          )
        ).status
      ).toBe(403);
      expect(
        (
          await importPages(
            call('spaces/public-docs/import', {
              method: 'POST',
              body: { dry_run: false, pages: [defaultPut] },
            }),
            docs()
          )
        ).status
      ).toBe(403);
      expect(wikiWrites()).toEqual([]);
    }
  );

  it('allows the workspace creator to manage the publication without inheriting a page-editor role', async () => {
    creatorId = 'actor';
    await expect(accessTo('public-docs')).resolves.toEqual(managerOnly);
  });

  it('requires a root workspace administrator to grant publication roles', async () => {
    setWikiFixture({ roles: [{ space_id: 'docs', role: 'admin' }] });
    const result = await putMember(
      call('spaces/public-docs/members', {
        method: 'PUT',
        body: {
          user_id: '5e5a060e-0000-4000-8000-000000000000',
          role: 'editor',
        },
      }),
      docs()
    );
    expect(result.status).toBe(403);
    expect(wikiWrites()).toEqual([]);
  });

  it.each([
    ['admin', full],
    ['editor', { canRead: true, canEdit: true, canManage: false }],
    ['viewer', readOnly],
  ] as const)('honors an explicit %s space role', async (role, expected) => {
    setWikiFixture({ roles: [{ space_id: 'docs', role }] });
    await expect(accessTo('public-docs')).resolves.toEqual(expected);
  });
});

describe('resolved root publication space import guard', () => {
  it.each([
    ['public-docs', 'docs'],
    ['lumen', ROOT_LUMEN_SPACE_ID],
  ])(
    'evaluates the server-resolved internal workspace for %s',
    async (slug, id) => {
      setWikiFixture({
        spaces: [space(id, slug, 'workspace')],
        roles: [{ space_id: id, role: 'editor' }],
        rpcStatus: ['unchanged'],
      });
      const response = await importPages(
        request(`spaces/${slug}/import`, {
          workspace: 'internal',
          method: 'POST',
          body: { dry_run: false, pages: [defaultPut] },
        }),
        context(slug, 'internal')
      );
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        message: 'Public Wiki import approval is required',
      });
      expect(wikiWrites()).toEqual([]);
    }
  );
});

describe('public docs space when the grant cannot be verified', () => {
  const editDocs = () =>
    putPage(
      call('spaces/public-docs/pages', { method: 'PUT', body: defaultPut }),
      docs()
    );

  it.each([
    ['the role lookup fails', () => (rolePermissions = null)],
    ['the role function is missing', () => (rolePermissions = 'missing')],
    ['the creator lookup fails', () => (creatorLookupFails = true)],
  ])('denies publishing when %s', async (_label, breakLookup) => {
    breakLookup();
    await expect(accessTo('public-docs')).resolves.toEqual(readOnly);
    expect((await editDocs()).status).toBe(403);
    const create = await createSpace(
      call('spaces', {
        method: 'POST',
        body: { slug: 'public-docs', title: 'Docs', visibility: 'public' },
      }),
      docs()
    );
    expect(create.status).toBe(403);
    expect(wikiWrites()).toEqual([]);
  });

  it('keeps other spaces and the space list working', async () => {
    rolePermissions = null;
    creatorLookupFails = true;
    await expect(accessTo('handbook')).resolves.toEqual(full);
    const write = await putPage(
      call('spaces/handbook/pages', { method: 'PUT', body: defaultPut }),
      context('handbook', rootId)
    );
    expect(write.status).toBe(200);
    const list = await listSpaces(call('spaces'), docs());
    expect(list.status).toBe(200);
    const { spaces } = await list.json();
    expect(
      Object.fromEntries(
        spaces.map((item: { slug: string; access: unknown }) => [
          item.slug,
          item.access,
        ])
      )
    ).toEqual({ 'public-docs': readOnly, handbook: full });
  });

  it('still honors an explicit space role', async () => {
    rolePermissions = null;
    setWikiFixture({ roles: [{ space_id: 'docs', role: 'editor' }] });
    await expect(accessTo('public-docs')).resolves.toEqual({
      canRead: true,
      canEdit: true,
      canManage: false,
    });
    expect((await editDocs()).status).toBe(200);
  });

  it('looks the grant up only for the public docs space', async () => {
    await accessTo('handbook');
    expect(
      mocks.transport.mock.calls.filter(([url]) =>
        String(url).includes('workspace_active_role_permissions')
      )
    ).toEqual([]);
  });
});
