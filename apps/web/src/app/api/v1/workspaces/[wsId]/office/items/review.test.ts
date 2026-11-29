import { describe, expect, it, vi } from 'vitest';
import {
  actor,
  baseSave,
  call,
  context,
  from,
  id,
  item,
  lookups,
  member,
  roles,
  rows,
  rpc,
  token,
  update,
  user,
  wsId,
} from './_office-route-test-fixtures';
import { PUT as saveContent } from './[id]/content/route';
import { POST as restore } from './[id]/restore/route';
import { GET as getRevision } from './[id]/revisions/[rev]/route';
import { GET as listRevisions } from './[id]/revisions/route';
import { GET as getItem, PATCH as updateItem } from './[id]/route';

const history = (shareToken?: string) =>
  Promise.all([
    listRevisions(call('GET', '/revisions', undefined, shareToken), context()),
    getRevision(call('GET', '/revisions/1', undefined, shareToken), {
      params: Promise.resolve({ wsId, id, rev: '1' }),
    }),
    restore(
      call('POST', '/restore', { revision: 1, base_revision: 4 }, shareToken),
      context()
    ),
  ]);

describe('Office history and write authorization', () => {
  it.each([false, true])(
    'hides history and author UUIDs from a share-token reader (signed in: %s)',
    async (signedIn) => {
      if (!signedIn) user.mockResolvedValue({ user: null, authError: null });
      rows.set(id, { ...item, visibility: 'public', share_token: token });
      const read = await getItem(call('GET', '', undefined, token), context());
      expect(read.status).toBe(200);
      const body = await read.json();
      expect(body.item).toMatchObject({ content: item.content, revision: 4 });
      expect(body.item).not.toHaveProperty('created_by');
      expect(body.item).not.toHaveProperty('updated_by');
      expect(JSON.stringify(body)).not.toContain(actor);
      expect(lookups).toEqual([{ ws_id: wsId, id, archived_at: null }]);
      from.mockClear();
      for (const response of await history(token))
        expect(response.status).toBe(404);
      expect(from).not.toHaveBeenCalled();
      expect(rpc).not.toHaveBeenCalled();
    }
  );

  it('forbids an explicit viewer from reading or restoring history', async () => {
    roles.set(id, 'viewer');
    for (const response of await history()) expect(response.status).toBe(403);
    expect(from).not.toHaveBeenCalledWith('office_item_revisions');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('hides history from an authenticated reader without a membership path', async () => {
    rows.set(id, { ...item, visibility: 'authenticated' });
    for (const response of await history()) expect(response.status).toBe(404);
    expect(from).not.toHaveBeenCalledWith('office_item_revisions');
  });

  it('allows a signed-in item editor to read checkpoint history', async () => {
    roles.set(id, 'editor');
    const existing = from.getMockImplementation();
    const revision = {
      item_id: id,
      revision: 1,
      is_checkpoint: true,
      content: item.content,
    };
    const read = {
      select: vi.fn(),
      eq: vi.fn(),
      order: vi.fn(),
      limit: vi.fn(async () => ({ data: [revision], error: null })),
      maybeSingle: vi.fn(async () => ({ data: revision, error: null })),
    };
    read.select.mockReturnValue(read);
    read.eq.mockReturnValue(read);
    read.order.mockReturnValue(read);
    from.mockImplementation((table: string) =>
      table === 'office_item_revisions' ? read : existing?.(table)
    );
    const list = await listRevisions(call('GET', '/revisions'), context());
    const detail = await getRevision(call('GET', '/revisions/1'), {
      params: Promise.resolve({ wsId, id, rev: '1' }),
    });
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({
      revisions: [{ revision: 1, is_checkpoint: true }],
    });
    expect(detail.status).toBe(200);
    expect(await detail.json()).toEqual({ revision });
  });

  it('returns the same revision number for a coalesced autosave and passes the actor', async () => {
    roles.set(id, 'editor');
    rpc.mockReturnValue({
      single: async () => ({
        data: { status: 'saved', revision: 4 },
        error: null,
      }),
    });
    const response = await saveContent(
      call('PUT', '/content', baseSave),
      context()
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ revision: 4 });
    expect(rpc).toHaveBeenCalledWith(
      'office_save_item',
      expect.objectContaining({
        p_actor: actor,
        p_base_revision: 4,
        p_checkpoint: false,
      })
    );
  });

  it('requires workspace document management before moving to the root', async () => {
    roles.set(id, 'editor');
    const move = () =>
      updateItem(call('PATCH', '', { parent_id: null }), context());
    expect((await move()).status).toBe(404);
    member(true);
    expect((await move()).status).toBe(403);
    expect(update).not.toHaveBeenCalled();
    member(true, true);
    update.mockResolvedValue({
      data: { ...item, parent_id: null },
      error: null,
    });
    expect((await move()).status).toBe(200);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ parent_id: null }),
      item
    );
  });
});
