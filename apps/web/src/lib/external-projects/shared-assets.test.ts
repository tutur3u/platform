import { expect, it, vi } from 'vitest';
import { cleanupAssetPaths } from './asset-cleanup';
import { deleteWorkspaceExternalProjectEntry } from './store';
const remove = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  deleteWorkspaceStorageObjectByPath: remove,
}));
vi.mock('./cache', () => ({
  invalidateWorkspaceExternalProjectCache: vi.fn(),
}));
const shared = 'external-projects/demo/shared.webp';
const exclusive = 'external-projects/demo/only.webp';
function fixture(fail = false) {
  let assets = [
    { ws_id: 'team', entry_id: 'a', storage_path: shared },
    { ws_id: 'team', entry_id: 'b', storage_path: shared },
    { ws_id: 'team', entry_id: 'a', storage_path: exclusive },
    { ws_id: 'other', entry_id: 'z', storage_path: exclusive },
  ];
  return {
    reuse() {
      assets.push({
        ws_id: 'team',
        entry_id: 'later',
        storage_path: exclusive,
      });
    },
    from(table: string) {
      let deleting = false;
      const filters: Array<(asset: (typeof assets)[number]) => boolean> = [];
      const matches = (asset: (typeof assets)[number]) =>
        filters.every((f) => f(asset));
      const query = {
        delete() {
          deleting = true;
          return query;
        },
        select() {
          return query;
        },
        eq(key: keyof (typeof assets)[number], value: string) {
          filters.push((a) => a[key] === value);
          return query;
        },
        in(key: keyof (typeof assets)[number], values: string[]) {
          filters.push((a) => values.includes(a[key]));
          return query;
        },
        limit() {
          return query;
        },
        then(resolve: (r: unknown) => void) {
          const rows =
            table === 'workspace_external_project_assets'
              ? assets.filter(matches)
              : [];
          if (deleting && fail)
            return resolve({ error: { message: 'write failed' } });
          if (deleting) assets = assets.filter((a) => !rows.includes(a));
          return resolve({ data: rows, error: null });
        },
      };
      return query;
    },
  };
}
it('keeps a shared file until the last entry is deleted', async () => {
  remove.mockClear();
  const db = fixture();
  await deleteWorkspaceExternalProjectEntry(
    'a',
    { workspaceId: 'team' },
    db as never
  );
  expect(remove.mock.calls).toEqual([['team', exclusive]]);
  await deleteWorkspaceExternalProjectEntry(
    'b',
    { workspaceId: 'team' },
    db as never
  );
  expect(remove.mock.calls).toEqual([
    ['team', exclusive],
    ['team', shared],
  ]);
});
it('keeps files when a database deletion fails', async () => {
  remove.mockClear();
  await expect(
    deleteWorkspaceExternalProjectEntry(
      'a',
      { workspaceId: 'team' },
      fixture(true) as never
    )
  ).rejects.toThrow('write failed');
  expect(remove).not.toHaveBeenCalled();
});
it('defers cleanup until later sync entries can reuse a file', async () => {
  remove.mockClear();
  const db = fixture();
  const pending = new Set<string>();
  await deleteWorkspaceExternalProjectEntry(
    'a',
    { workspaceId: 'team' },
    db as never,
    pending
  );
  expect(remove).not.toHaveBeenCalled();
  expect(pending).toEqual(new Set([shared, exclusive]));
  db.reuse();
  await cleanupAssetPaths(db as never, 'team', pending);
  expect(remove).not.toHaveBeenCalled();
});

it('continues cleanup after a storage error without logging paths', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const first = 'external-projects/demo/first.png';
  const second = 'external-projects/demo/second.png';
  remove.mockReset().mockRejectedValueOnce(new Error(first));
  try {
    await cleanupAssetPaths(fixture() as never, 'team', [first, second]);
    expect(remove.mock.calls).toEqual([
      ['team', first],
      ['team', second],
    ]);
    expect(warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(warn.mock.calls)).not.toContain(first);
  } finally {
    warn.mockRestore();
  }
});
it.each([
  { data: [], error: { message: 'failed' } },
  { data: null, error: null },
  { data: [], error: undefined },
])('retains files when a lookup is inconclusive', async (response) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  remove.mockReset();
  const query = {
    select: () => query,
    eq: () => query,
    limit: async () => response,
  };
  try {
    await cleanupAssetPaths({ from: () => query } as never, 'team', [shared]);
    expect(remove).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});
