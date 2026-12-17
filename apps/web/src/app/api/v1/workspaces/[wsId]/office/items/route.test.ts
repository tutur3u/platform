import { describe, expect, it } from 'vitest';
import {
  actor,
  baseSave,
  call,
  context,
  folder,
  from,
  getFlag,
  id,
  item,
  lookups,
  member,
  otherWs,
  roles,
  rows,
  rpc,
  token,
  update,
  user,
  wsId,
} from './_office-route-test-fixtures';
import { PUT as saveContent } from './[id]/content/route';
import { GET as getMembers } from './[id]/members/route';
import { POST as restore } from './[id]/restore/route';
import {
  DELETE as archiveItem,
  GET as getItem,
  PATCH as updateItem,
} from './[id]/route';
import { GET as listItems, POST as createItem } from './route';

describe('workspace Office routes', () => {
  it('returns 401 before data access when authentication and a share token are absent', async () => {
    user.mockResolvedValue({ user: null, authError: null });
    const response = await getItem(call('GET', `/${id}`), context());
    expect(response.status).toBe(401);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(from).not.toHaveBeenCalled();
  });

  it('returns an indistinguishable 404 to a non-member with no title or flag disclosure', async () => {
    const hidden = await getItem(call('GET', `/${id}`), context());
    const missing = await getItem(call('GET'), context(wsId, otherWs));
    expect(hidden.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(await hidden.json()).toEqual(await missing.json());
    expect(getFlag).not.toHaveBeenCalled();
    expect(lookups).toHaveLength(2);
  });

  it('does not serve another workspace item even to a workspace manager', async () => {
    member(true, true);
    const response = await getItem(call('GET', `/${id}`), context(otherWs));
    expect(response.status).toBe(404);
    expect(lookups).toEqual([{ ws_id: otherWs, id, archived_at: null }]);
  });

  it('allows an explicit external viewer to read but forbids writes and member enumeration', async () => {
    roles.set(id, 'viewer');
    const read = await getItem(call('GET', `/${id}`), context());
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({
      item: { title: item.title, content: item.content },
      access: { canRead: true, canEdit: false, canManage: false },
    });
    const write = await saveContent(
      call('PUT', `/${id}/content`, baseSave),
      context()
    );
    expect(write.status).toBe(403);
    expect(
      (await getMembers(call('GET', `/${id}/members`), context())).status
    ).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('serves an invited outsider a sheet in a workspace with no Office flags', async () => {
    rows.set(id, { ...item, kind: 'sheet' });
    roles.set(id, 'admin');
    const response = await getItem(call('GET'), context());
    expect(response.status).toBe(200);
    expect(getFlag).not.toHaveBeenCalled();
  });

  it('keeps an unreadable item refused in a workspace with no Office flags', async () => {
    rows.set(id, { ...item, kind: 'slides', visibility: 'restricted' });
    const response = await getItem(call('GET'), context());
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      code: 'not_found',
      message: 'not_found',
    });
  });

  it('permits a public token to read an item without returning that token', async () => {
    user.mockResolvedValue({ user: null, authError: null });
    rows.set(id, {
      ...item,
      kind: 'slides',
      visibility: 'public',
      share_token: token,
    });
    const read = await getItem(
      call('GET', `/${id}`, undefined, token),
      context()
    );
    expect(read.status).toBe(200);
    const body = await read.json();
    expect(body.item).toMatchObject({ id, has_share_link: true });
    expect(body.item).not.toHaveProperty('share_token');
    expect(body.access.canEdit).toBe(false);
    expect(getFlag).not.toHaveBeenCalled();
    const wrongToken = await getItem(
      call('GET', `/${id}`, undefined, 's'.repeat(43)),
      context()
    );
    expect(wrongToken.status).toBe(404);
  });

  it('denies a formerly valid share link after an admin revokes it', async () => {
    rows.set(id, { ...item, visibility: 'public', share_token: token });
    user.mockResolvedValue({ user: null, authError: null });
    const read = () =>
      getItem(call('GET', `/${id}`, undefined, token), context());
    expect((await read()).status).toBe(200);

    user.mockResolvedValue({ user: { id: actor }, authError: null });
    roles.set(id, 'admin');
    update.mockImplementation(async (values, row) => {
      const data = { ...row, ...values };
      rows.set(row.id, data);
      return { data, error: null };
    });
    const revoked = await updateItem(
      call('PATCH', `/${id}`, { share_link: false }),
      context()
    );
    expect(revoked.status).toBe(200);
    user.mockResolvedValue({ user: null, authError: null });
    const staleLink = await read();
    expect(staleLink.status).toBe(404);
    expect(await revoked.json()).toMatchObject({
      item: { visibility: 'public', has_share_link: false },
      share_token: null,
    });
    expect(staleLink.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await staleLink.json()).toEqual({
      code: 'not_found',
      message: 'not_found',
    });
  });

  it('returns the current revision for a stale save', async () => {
    roles.set(id, 'editor');
    rpc.mockReturnValue({
      single: async () => ({
        data: { status: 'conflict', revision: 5 },
        error: null,
      }),
    });
    const response = await saveContent(
      call('PUT', `/${id}/content`, baseSave),
      context()
    );
    expect(response.status).toBe(409);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ current_revision: 5 });
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      'office_save_item',
      expect.objectContaining({
        p_ws_id: wsId,
        p_item_id: id,
        p_base_revision: 4,
        p_actor: actor,
      })
    );
  });

  it('delegates normal saves and checkpoints to the revision-throttling RPC', async () => {
    roles.set(id, 'editor');
    rpc.mockReturnValue({
      single: async () => ({
        data: { status: 'saved', revision: 5 },
        error: null,
      }),
    });
    const write = (body: object) =>
      saveContent(call('PUT', `/${id}/content`, body), context());
    expect(await (await write(baseSave)).json()).toEqual({ revision: 5 });
    expect(rpc).toHaveBeenLastCalledWith(
      'office_save_item',
      expect.objectContaining({ p_checkpoint: false })
    );
    await write({ ...baseSave, checkpoint: true, message: 'Snapshot' });
    expect(rpc).toHaveBeenLastCalledWith(
      'office_save_item',
      expect.objectContaining({ p_checkpoint: true, p_message: 'Snapshot' })
    );
    await restore(
      call('POST', `/${id}/restore`, { revision: 2, base_revision: 4 }),
      context()
    );
    expect(rpc).toHaveBeenLastCalledWith(
      'office_save_item',
      expect.objectContaining({ p_restore_revision: 2, p_base_revision: 4 })
    );
  });

  it.each(['Invalid Office folder tree', 'Office folder tree is too deep'])(
    'maps the database folder guard %s to 422',
    async (message) => {
      member(true, true);
      rows.set(id, { ...item, kind: 'folder', visibility: 'workspace' });
      rows.set(folder, { ...rows.get(folder)!, visibility: 'workspace' });
      update.mockResolvedValue({
        data: null,
        error: { code: '23514', message },
      });
      const response = await updateItem(
        call('PATCH', `/${id}`, { parent_id: folder }),
        context()
      );
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ code: 'invalid_folder' });
      expect(update).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ parent_id: folder }),
        expect.objectContaining({ id })
      );
    }
  );

  it('hides a foreign workspace folder before attempting a move', async () => {
    member(true, true);
    rows.set(folder, { ...item, id: folder, kind: 'folder', ws_id: otherWs });
    const response = await updateItem(
      call('PATCH', `/${id}`, { parent_id: folder }),
      context()
    );
    expect(response.status).toBe(404);
    expect(update).not.toHaveBeenCalled();
  });

  it('uses the authenticated viewer and requested kind when listing without revealing titles', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    const response = await listItems(
      call('GET', '?kind=doc&parent=root&q=Private'),
      context()
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [], next_cursor: null });
    expect(rpc).toHaveBeenCalledExactlyOnceWith('office_list_items', {
      p_ws_id: wsId,
      p_actor: actor,
      p_workspace_member: false,
      p_can_manage: false,
      p_kinds: ['doc'],
      p_filter_parent: true,
      p_parent_id: null,
      p_query: 'Private',
      p_cursor: null,
    });
  });

  it('keeps a restricted item from a document manager who was not invited', async () => {
    member(true, true);
    rows.set(id, { ...item, visibility: 'restricted' });
    expect((await getItem(call('GET'), context())).status).toBe(404);
    const patch = await updateItem(
      call('PATCH', `/${id}`, { title: 'Renamed' }),
      context()
    );
    expect(patch.status).toBe(404);
    expect(update).not.toHaveBeenCalled();
  });

  it('opens a restricted item for its invited admin', async () => {
    member(true, true);
    roles.set(id, 'admin');
    rows.set(id, { ...item, visibility: 'restricted' });
    const response = await getItem(call('GET'), context());
    expect(response.status).toBe(200);
    expect((await response.json()).access).toMatchObject({
      canRead: true,
      canManage: true,
    });
  });

  it('lists restricted items only through explicit membership, even for managers', async () => {
    member(true, true);
    rpc.mockResolvedValue({ data: [], error: null });
    await listItems(call('GET'), context());
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      'office_list_items',
      expect.objectContaining({ p_workspace_member: true, p_can_manage: false })
    );
  });

  it('lists every Office kind in a workspace with no Office flags', async () => {
    member(true);
    rpc.mockResolvedValue({ data: [], error: null });
    const response = await listItems(call('GET'), context());
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      'office_list_items',
      expect.objectContaining({ p_kinds: ['folder', 'doc', 'slides', 'sheet'] })
    );
    expect(getFlag).not.toHaveBeenCalled();
  });

  it('creates a typed item through the atomic create operation', async () => {
    member(true, true);
    rpc.mockReturnValue({ single: async () => ({ data: item, error: null }) });
    const response = await createItem(
      call('POST', '', {
        kind: 'doc',
        title: item.title,
        content: item.content,
      }),
      context()
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      item: { id, content: item.content },
    });
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      'office_create_item',
      expect.objectContaining({
        p_ws_id: wsId,
        p_kind: 'doc',
        p_actor: actor,
        p_content_schema_version: 1,
        p_visibility: 'workspace',
      })
    );
  });

  it('lets a folder editor create inside the folder but not share beyond the workspace', async () => {
    roles.set(folder, 'editor');
    for (const visibility of ['public', 'authenticated'] as const) {
      const response = await createItem(
        call('POST', '', {
          kind: 'doc',
          title: item.title,
          parent_id: folder,
          visibility,
        }),
        context()
      );
      expect(response.status).toBe(403);
    }
    expect(rpc).not.toHaveBeenCalled();

    rpc.mockReturnValue({ single: async () => ({ data: item, error: null }) });
    const restricted = await createItem(
      call('POST', '', {
        kind: 'doc',
        title: item.title,
        parent_id: folder,
        visibility: 'restricted',
      }),
      context()
    );
    expect(restricted.status).toBe(201);
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      'office_create_item',
      expect.objectContaining({
        p_parent_id: folder,
        p_visibility: 'restricted',
      })
    );
  });

  it('creates in a restricted folder only through the folder role, even for document managers', async () => {
    member(true, true);
    const create = (visibility: 'workspace' | 'public' | 'authenticated') =>
      createItem(
        call('POST', '', {
          kind: 'doc',
          title: item.title,
          parent_id: folder,
          visibility,
        }),
        context()
      );
    expect((await create('workspace')).status).toBe(404);
    roles.set(folder, 'viewer');
    expect((await create('workspace')).status).toBe(403);
    roles.set(folder, 'editor');
    expect((await create('public')).status).toBe(403);
    expect((await create('authenticated')).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();

    rpc.mockReturnValue({ single: async () => ({ data: item, error: null }) });
    expect((await create('workspace')).status).toBe(201);
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      'office_create_item',
      expect.objectContaining({
        p_parent_id: folder,
        p_visibility: 'workspace',
      })
    );
  });

  it('returns 403 when the database refuses the creator after a concurrent change', async () => {
    roles.set(folder, 'admin');
    rpc.mockReturnValue({
      single: async () => ({
        data: null,
        error: {
          code: '42501',
          message: 'Office creator has no access to the destination',
        },
      }),
    });
    const response = await createItem(
      call('POST', '', { kind: 'doc', title: item.title, parent_id: folder }),
      context()
    );
    expect(response.status).toBe(403);
  });

  it('keeps other privilege errors as server failures', async () => {
    roles.set(folder, 'admin');
    rpc.mockReturnValue({
      single: async () => ({
        data: null,
        error: { code: '42501', message: 'permission denied for table x' },
      }),
    });
    const response = await createItem(
      call('POST', '', { kind: 'doc', title: item.title, parent_id: folder }),
      context()
    );
    expect(response.status).toBe(500);
  });

  it('lets a folder admin create a public item inside the folder', async () => {
    roles.set(folder, 'admin');
    rpc.mockReturnValue({ single: async () => ({ data: item, error: null }) });
    const response = await createItem(
      call('POST', '', {
        kind: 'doc',
        title: item.title,
        parent_id: folder,
        visibility: 'public',
      }),
      context()
    );
    expect(response.status).toBe(201);
  });

  it('archives a writable item without a cacheable response', async () => {
    roles.set(id, 'editor');
    update.mockResolvedValue({ data: { id }, error: null });
    const response = await archiveItem(call('DELETE', `/${id}`), context());
    expect(response.status).toBe(204);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(update).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        archived_at: expect.any(String),
        share_token: null,
      }),
      item
    );
  });
});
