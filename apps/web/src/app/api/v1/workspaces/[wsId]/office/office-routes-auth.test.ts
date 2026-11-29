// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  itemCtx,
  lookups,
  MockWorkspaceAuthError,
  MockWorkspaceNotFoundError,
  mocks,
  otherWs,
  req,
  revCtx,
  roles,
  rows,
  setMember,
  shareToken,
  sheetId,
  slidesId,
  targetUserId,
  wsCtx,
  wsId,
} from './_office-auth-fixtures';
import { POST as assist } from './assist/[id]/route';
import { PUT as saveContent } from './items/[id]/content/route';
import {
  DELETE as deleteMember,
  GET as listMembers,
  PUT as putMember,
} from './items/[id]/members/route';
import { POST as restore } from './items/[id]/restore/route';
import { GET as getRevision } from './items/[id]/revisions/[rev]/route';
import { GET as listRevisions } from './items/[id]/revisions/route';
import {
  DELETE as archiveItem,
  GET as getItem,
  PATCH as updateItem,
} from './items/[id]/route';
import { GET as listItems, POST as createItem } from './items/route';

type RouteCase = {
  name: string;
  history?: boolean;
  shareReadable?: boolean;
  run: (id: string, workspace?: string, token?: string) => Promise<Response>;
};

const sheetAssist = { kind: 'sheets_formula', input: { prompt: 'Sum A1:A5' } };
const slidesAssist = { kind: 'slides_deck', input: { outline: 'Q4 Review' } };
const saveBody = { content: {}, content_schema_version: 1, base_revision: 2 };
const memberBody = { user_id: targetUserId, role: 'editor' };

function allRoutes(kind: 'sheet' | 'slides'): RouteCase[] {
  const assistBody = kind === 'sheet' ? sheetAssist : slidesAssist;
  return [
    {
      name: 'GET /items',
      run: (_id, ws, tok) =>
        listItems(req('GET', `/items?kind=${kind}`, undefined, tok), wsCtx(ws)),
    },
    {
      name: 'POST /items',
      run: (_id, ws, tok) =>
        createItem(
          req('POST', '/items', { kind, title: 'New', content: {} }, tok),
          wsCtx(ws)
        ),
    },
    {
      name: 'GET /items/[id]',
      shareReadable: true,
      run: (id, ws, tok) =>
        getItem(req('GET', `/items/${id}`, undefined, tok), itemCtx(id, ws)),
    },
    {
      name: 'PATCH /items/[id]',
      run: (id, ws, tok) =>
        updateItem(
          req('PATCH', `/items/${id}`, { title: 'Renamed' }, tok),
          itemCtx(id, ws)
        ),
    },
    {
      name: 'DELETE /items/[id]',
      run: (id, ws, tok) =>
        archiveItem(
          req('DELETE', `/items/${id}`, undefined, tok),
          itemCtx(id, ws)
        ),
    },
    {
      name: 'PUT /items/[id]/content',
      run: (id, ws, tok) =>
        saveContent(
          req('PUT', `/items/${id}/content`, saveBody, tok),
          itemCtx(id, ws)
        ),
    },
    {
      name: 'GET /items/[id]/members',
      run: (id, ws, tok) =>
        listMembers(
          req('GET', `/items/${id}/members`, undefined, tok),
          itemCtx(id, ws)
        ),
    },
    {
      name: 'PUT /items/[id]/members',
      run: (id, ws, tok) =>
        putMember(
          req('PUT', `/items/${id}/members`, memberBody, tok),
          itemCtx(id, ws)
        ),
    },
    {
      name: 'DELETE /items/[id]/members',
      run: (id, ws, tok) =>
        deleteMember(
          req('DELETE', `/items/${id}/members`, { user_id: targetUserId }, tok),
          itemCtx(id, ws)
        ),
    },
    {
      name: 'GET /items/[id]/revisions',
      history: true,
      run: (id, ws, tok) =>
        listRevisions(
          req('GET', `/items/${id}/revisions`, undefined, tok),
          itemCtx(id, ws)
        ),
    },
    {
      name: 'GET /items/[id]/revisions/[rev]',
      history: true,
      run: (id, ws, tok) =>
        getRevision(
          req('GET', `/items/${id}/revisions/1`, undefined, tok),
          revCtx(id, '1', ws)
        ),
    },
    {
      name: 'POST /items/[id]/restore',
      history: true,
      run: (id, ws, tok) =>
        restore(
          req(
            'POST',
            `/items/${id}/restore`,
            { revision: 1, base_revision: 2 },
            tok
          ),
          itemCtx(id, ws)
        ),
    },
    {
      name: 'POST /assist/[id]',
      run: (id, ws, tok) =>
        assist(req('POST', `/assist/${id}`, assistBody, tok), itemCtx(id, ws)),
    },
  ];
}

const itemOnly = (kind: 'sheet' | 'slides') =>
  allRoutes(kind).filter(
    (r) => r.name !== 'GET /items' && r.name !== 'POST /items'
  );

describe('Office API auth, permissions, scoping, and flags across every route', () => {
  it.each([
    ['no session', { user: null, authError: null }],
    [
      'auth error',
      { user: { id: 'ignored' }, authError: new Error('expired') },
    ],
  ] as const)(
    'returns 401 before data access on all 13 routes when unauthenticated (%s)',
    async (_label, session) => {
      mocks.user.mockResolvedValue(session);
      for (const route of allRoutes('sheet')) {
        const res = await route.run(sheetId);
        expect(res.status, route.name).toBe(401);
        expect(res.headers.get('Cache-Control')).toBe('private, no-store');
      }
      expect(mocks.from).not.toHaveBeenCalled();
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(mocks.generate).not.toHaveBeenCalled();
    }
  );

  it('denies unsigned share-token access on every route except public GET /items/[id]', async () => {
    mocks.user.mockResolvedValue({ user: null, authError: null });
    rows.set(sheetId, {
      ...rows.get(sheetId)!,
      visibility: 'public',
      share_token: shareToken,
    });
    for (const route of allRoutes('sheet')) {
      const res = await route.run(sheetId, wsId, shareToken);
      const expected = route.shareReadable ? 200 : route.history ? 404 : 401;
      expect(res.status, route.name).toBe(expected);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.del).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it.each([
    ['sheet', sheetId],
    ['slides', slidesId],
  ] as const)(
    'returns opaque 404 to non-members on every %s item route and root create',
    async (kind, id) => {
      setMember(false, false);
      for (const route of allRoutes(kind).filter(
        (r) => r.name !== 'GET /items'
      )) {
        expect((await route.run(id)).status, route.name).toBe(404);
      }
      expect(mocks.getFlag).not.toHaveBeenCalled();
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(mocks.update).not.toHaveBeenCalled();
      expect(mocks.generate).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['sheet', sheetId],
    ['slides', slidesId],
  ] as const)(
    'enforces workspace-member read-only vs restricted denial on %s routes',
    async (kind, id) => {
      setMember(true, false);
      for (const route of allRoutes(kind).filter(
        (r) => r.name !== 'GET /items'
      )) {
        expect((await route.run(id)).status, route.name).toBe(
          route.shareReadable ? 200 : 403
        );
      }
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(mocks.update).not.toHaveBeenCalled();
      expect(mocks.generate).not.toHaveBeenCalled();

      rows.set(id, { ...rows.get(id)!, visibility: 'restricted' });
      for (const route of itemOnly(kind)) {
        expect((await route.run(id)).status, `restricted ${route.name}`).toBe(
          404
        );
      }
    }
  );

  it('enforces explicit item roles: viewer, external editor, and admin boundaries', async () => {
    roles.set(sheetId, 'viewer');
    for (const route of itemOnly('sheet')) {
      expect((await route.run(sheetId)).status, `viewer ${route.name}`).toBe(
        route.shareReadable ? 200 : 403
      );
    }

    // External editor can save content, but cannot manage visibility, members, or run assist.
    setMember(false, false);
    roles.set(sheetId, 'editor');
    const c = itemCtx(sheetId);
    expect(
      (await saveContent(req('PUT', `/items/${sheetId}/content`, saveBody), c))
        .status
    ).toBe(200);
    expect(
      (
        await updateItem(
          req('PATCH', `/items/${sheetId}`, { visibility: 'public' }),
          c
        )
      ).status
    ).toBe(403);
    expect(
      (await putMember(req('PUT', `/items/${sheetId}/members`, memberBody), c))
        .status
    ).toBe(403);
    expect(
      (
        await deleteMember(
          req('DELETE', `/items/${sheetId}/members`, { user_id: targetUserId }),
          c
        )
      ).status
    ).toBe(403);
    expect(
      (await assist(req('POST', `/assist/${sheetId}`, sheetAssist), c)).status
    ).toBe(403);

    // Admin manages members and share links; invalid FK and non-public share_link map to 422.
    roles.set(sheetId, 'admin');
    expect(
      (await listMembers(req('GET', `/items/${sheetId}/members`), c)).status
    ).toBe(200);
    expect(
      (await putMember(req('PUT', `/items/${sheetId}/members`, memberBody), c))
        .status
    ).toBe(200);
    mocks.upsert.mockResolvedValueOnce({
      data: null,
      error: { code: '23503' },
    });
    expect(
      (await putMember(req('PUT', `/items/${sheetId}/members`, memberBody), c))
        .status
    ).toBe(422);
    expect(
      (
        await deleteMember(
          req('DELETE', `/items/${sheetId}/members`, { user_id: targetUserId }),
          c
        )
      ).status
    ).toBe(204);
    expect(
      (
        await updateItem(
          req('PATCH', `/items/${sheetId}`, { share_link: true }),
          c
        )
      ).status
    ).toBe(422);
  });

  it.each([
    ['sheet', sheetId],
    ['slides', slidesId],
  ] as const)(
    'isolates cross-workspace requests on every %s route even for a workspace manager',
    async (kind, id) => {
      setMember(true, true);
      for (const route of itemOnly(kind)) {
        expect(
          (await route.run(id, otherWs)).status,
          `cross-ws ${route.name}`
        ).toBe(404);
      }
      expect(lookups.every((filter) => filter.ws_id === otherWs)).toBe(true);
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(mocks.update).not.toHaveBeenCalled();
      expect(mocks.upsert).not.toHaveBeenCalled();
      expect(mocks.del).not.toHaveBeenCalled();
      expect(mocks.generate).not.toHaveBeenCalled();

      mocks.normalizeWs.mockRejectedValueOnce(new MockWorkspaceNotFoundError());
      expect(
        (await getItem(req('GET', `/items/${id}`), itemCtx(id))).status
      ).toBe(404);
      mocks.normalizeWs.mockRejectedValueOnce(new MockWorkspaceAuthError());
      expect(
        (await getItem(req('GET', `/items/${id}`), itemCtx(id))).status
      ).toBe(404);
      expect(
        (await getItem(req('GET', '/items/bad'), itemCtx('bad'))).status
      ).toBe(404);
    }
  );

  it.each([
    ['sheet', sheetId, 'slides', slidesId, 'ENABLE_SLIDES'],
    ['slides', slidesId, 'sheet', sheetId, 'ENABLE_SHEETS'],
  ] as const)(
    'denies disabled %s routes with 403 kind_disabled while keeping %s enabled',
    async (disabledKind, disabledId, enabledKind, enabledId, enabledFlag) => {
      setMember(true, true);
      mocks.getFlag.mockImplementation(
        async (_ws: string, flag: string) => flag === enabledFlag
      );

      const listRes = await listItems(
        req('GET', `/items?kind=${disabledKind}`),
        wsCtx(wsId)
      );
      expect(listRes.status).toBe(200);
      expect(await listRes.json()).toEqual({ items: [], next_cursor: null });
      expect(mocks.rpc).not.toHaveBeenCalled();

      for (const route of allRoutes(disabledKind).filter(
        (r) => r.name !== 'GET /items'
      )) {
        const res = await route.run(disabledId);
        expect(res.status, `disabled ${disabledKind} ${route.name}`).toBe(403);
        expect(await res.json()).toMatchObject({ code: 'kind_disabled' });
      }

      expect(
        (await getItem(req('GET', `/items/${enabledId}`), itemCtx(enabledId)))
          .status,
        `enabled ${enabledKind} GET`
      ).toBe(200);
    }
  );
});
