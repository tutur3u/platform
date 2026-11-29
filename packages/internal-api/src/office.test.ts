import { describe, expect, it, vi } from 'vitest';
import { workspaceOffice } from './office';

describe('workspaceOffice', () => {
  it('sends the share token only in a header and prevents redirects and caching', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({
        item: { content: { slide: 'test' } },
        access: { canRead: true, canEdit: false, canManage: false },
      })
    );
    const office = workspaceOffice(
      'workspace 1',
      { baseUrl: 'https://api.example.test', fetch },
      'test-token'
    );
    const result = await office.getItem('item 1');
    expect(result.access.canRead).toBe(true);
    expect(result.item.content).toEqual({ slide: 'test' });
    expect(fetch).toHaveBeenCalledWith(
      'https://api.example.test/api/v1/workspaces/workspace%201/office/items/item%201',
      expect.objectContaining({ cache: 'no-store', redirect: 'error' })
    );
    expect(
      new Headers(fetch.mock.calls[0]?.[1]?.headers).get('X-Office-Share-Token')
    ).toBe('test-token');
  });

  it('returns a structured stale revision and sends the expected save body', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        Response.json({ current_revision: 4 }, { status: 409 })
      );
    const office = workspaceOffice('workspace', {
      baseUrl: 'https://api.example.test',
      fetch,
    });
    const input = {
      content: { cells: [] },
      content_schema_version: 1,
      base_revision: 3,
    };
    await expect(office.saveContent('item', input)).resolves.toEqual({
      current_revision: 4,
    });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      'https://api.example.test/api/v1/workspaces/workspace/office/items/item/content',
      expect.objectContaining({ body: JSON.stringify(input), method: 'PUT' })
    );
  });
});
