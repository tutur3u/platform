import { describe, expect, it, vi } from 'vitest';
import {
  listWorkspaceDocumentsForViewer,
  parseDocumentListQuery,
} from './list';

function fakeAdmin(rows: unknown[]) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    ilike: vi.fn(),
    range: vi.fn(async () => ({ data: rows, error: null, count: 7 })),
  };
  for (const key of ['select', 'eq', 'order', 'ilike'] as const)
    query[key].mockReturnValue(query);
  const meetings = {
    select: vi.fn(),
    in: vi.fn(async () => ({ data: [{ document_id: 'doc-m' }], error: null })),
  };
  meetings.select.mockReturnValue(meetings);
  return {
    query,
    client: {
      from: vi.fn(() => query),
      schema: vi.fn(() => ({ from: () => meetings })),
    },
  };
}

function fakeViewer(owners: { user_id: string; full_name: string }[]) {
  const profiles = {
    select: vi.fn(),
    in: vi.fn(async () => ({ data: owners, error: null })),
  };
  profiles.select.mockReturnValue(profiles);
  return { from: vi.fn(() => profiles) };
}

describe('parseDocumentListQuery', () => {
  it('clamps limit and offset and trims search', () => {
    expect(
      parseDocumentListQuery(
        new URLSearchParams({ search: '  plan ', limit: '500', offset: '-3' })
      )
    ).toEqual({ search: 'plan', limit: 100, offset: 0 });
    expect(
      parseDocumentListQuery(new URLSearchParams({ limit: 'many' }))
    ).toEqual({ search: '', limit: 50, offset: 0 });
  });
});

describe('listWorkspaceDocumentsForViewer', () => {
  it('matches search text literally and attaches owners and sources', async () => {
    const admin = fakeAdmin([
      { id: 'doc-m', name: 'Sync', owner_id: 'user-1', created_at: 'x' },
      { id: 'doc-2', name: 'Plan', owner_id: 'user-2', created_at: 'y' },
    ]);
    const page = await listWorkspaceDocumentsForViewer(
      admin.client as never,
      {
        wsId: 'ws-1',
        userId: 'user-1',
        appSession: false,
        supabase: fakeViewer([
          { user_id: 'user-1', full_name: 'QA Owner' },
          { user_id: 'user-2', full_name: 'QA Member' },
        ]) as never,
      },
      false,
      { search: '100%_raw\\doc', limit: 20, offset: 40 }
    );

    expect(admin.query.ilike).toHaveBeenCalledWith(
      'name',
      '%100\\%\\_raw\\\\doc%'
    );
    expect(admin.query.range).toHaveBeenCalledWith(40, 59);
    expect(page?.pagination).toEqual({
      limit: 20,
      offset: 40,
      filteredTotal: 7,
    });
    expect(
      page?.data.map((doc) => [
        doc.id,
        doc.owner?.full_name,
        doc.owner_is_viewer,
        doc.source,
      ])
    ).toEqual([
      ['doc-m', 'QA Owner', true, 'meeting'],
      ['doc-2', 'QA Member', false, null],
    ]);
  });

  it('returns null instead of rows when the list read fails', async () => {
    const admin = fakeAdmin([]);
    admin.query.range.mockResolvedValueOnce({
      data: null,
      error: { code: 'XX000', message: 'boom' },
      count: null,
    } as never);
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      listWorkspaceDocumentsForViewer(
        admin.client as never,
        {
          wsId: 'ws-1',
          userId: 'user-1',
          appSession: false,
          supabase: fakeViewer([]) as never,
        },
        false,
        { search: '', limit: 50, offset: 0 }
      )
    ).resolves.toBeNull();
    expect(errorLog).toHaveBeenCalled();
    errorLog.mockRestore();
  });
});
